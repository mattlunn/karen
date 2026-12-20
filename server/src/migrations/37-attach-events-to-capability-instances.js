'use strict';

const BATCH_SIZE = 20000;

// capabilities.json's event names as of this migration.
const EVENT_NAMES_BY_CAPABILITY = {
  BATTERY_LEVEL_INDICATOR: ['battery_percentage'],
  BATTERY_LOW_INDICATOR: ['battery_low'],
  HEAT_PUMP: [
    'mode', 'dhw_mode', 'dhw_boost', 'dhw_max_charge_time', 'dhw_control_mode', 'current_power', 'current_yield',
    'compressor_modulation', 'system_pressure', 'system_pressure_low', 'hwc_temperature', 'desired_flow_temperature',
    'return_temperature', 'outside_temperature', 'actual_flow_temperature', 'cop_day', 'cop_day_heating', 'cop_day_dhw',
    'power_day', 'yield_day', 'power_day_heating', 'yield_day_heating', 'power_day_dhw', 'yield_day_dhw',
    'detailed_status', 'compressor_block_minutes', 'current_error'
  ],
  HUMIDITY_SENSOR: ['humidity'],
  LIGHT_SENSOR: ['illuminance'],
  LIGHT: ['on', 'brightness'],
  LOCK: ['locked', 'is_jammed'],
  MOTION_SENSOR: ['motion'],
  MOTION_SENSOR_SENSITIVITY: ['sensitivity'],
  SWITCH: ['on'],
  TEMPERATURE_SENSOR: ['temperature'],
  THERMOSTAT: ['heating', 'power', 'setback', 'target', 'passive'],
  TELEVISION: ['tv_volume', 'tv_muted', 'tv_source'],
  MEDIA_PLAYER: ['media_player_volume', 'media_player_playing'],
  ELECTRIC_VEHICLE: [
    'charge_percentage', 'is_charging', 'charge_limit', 'odometer', 'monthly_mileage', 'monthly_efficiency',
    'is_cable_connected', 'is_at_home', 'is_preheating', 'is_precooling'
  ],
  BUTTON: ['pressed'],
  DOORBELL: ['ring'],
  ALARM_SENSOR: ['closed'],
  CONTACT_SENSOR: ['open'],
  CONNECTIVITY: ['is_connected'],
  ENERGY_MONITOR: ['energy_current_power', 'energy_day_energy', 'energy_day_cost'],
  ENERGY_COST: ['energy_unit_rate', 'energy_standing_charge'],
  APPLIANCE: ['appliance_running', 'appliance_tablets_last_counted'],
  DISHWASHER: ['rinse_aid_low', 'salt_low'],
  OVEN: ['oven_on', 'oven_target', 'oven_temperature'],
  UNINTERRUPTIBLE_POWER_SUPPLY: ['ups_on_battery', 'ups_runtime_remaining_minutes', 'ups_needs_battery_replacement']
};

// Event names a provider used to write under a capability it doesn't declare, so they go to events_legacy.
const RETIRED_SERIES = [
  // Watts, before ENERGY_MONITOR's energy_current_power.
  { provider: 'zwave', eventName: 'power' },
  // Z-Wave reuses node ids; these are a dimmer's, from before its node id went to a motion sensor.
  { provider: 'zwave', model: 'FGMS001', eventName: 'on' },
  { provider: 'zwave', model: 'FGMS001', eventName: 'brightness' }
];

// Capabilities with no events to infer them from, as each provider declares them at this migration.
const EVENTLESS_CAPABILITIES = [
  { matches: (device) => device.provider === 'bins', types: ['BIN_COLLECTION'] },
  { matches: (device) => device.provider === 'homeconnect' && device.model === 'Dishwasher', types: ['DISHWASHER'] }
];

function parseMeta(device) {
  try {
    return JSON.parse(device.metaStringified ?? '{}') ?? {};
  } catch (e) {
    return {};
  }
}

// `on` is the only event name two capabilities share; these are the providers' SWITCHes at this migration.
function isSwitch(device) {
  return device.provider === 'tuya'
    || device.provider === 'sony-bravia'
    || device.model === 'S3SW-001X8EU'
    || (device.model === 'SNPL-00112UK' && parseMeta(device).capabilityType === 'switch');
}

function capabilityTypeFor(device, eventName) {
  const isRetired = RETIRED_SERIES.some((series) => series.provider === device.provider
    && (series.model === undefined || series.model === device.model)
    && series.eventName === eventName);

  if (isRetired) {
    return null;
  }

  const types = Object.keys(EVENT_NAMES_BY_CAPABILITY).filter((type) => EVENT_NAMES_BY_CAPABILITY[type].includes(eventName));

  if (types.length === 2) {
    return isSwitch(device) ? 'SWITCH' : 'LIGHT';
  }

  return types[0] ?? null;
}

async function inBatches(queryInterface, table, sql) {
  const [[{ minId, maxId }]] = await queryInterface.sequelize.query(`SELECT MIN(id) AS minId, MAX(id) AS maxId FROM ${table}`);

  for (let from = minId ?? 0; from <= (maxId ?? -1); from += BATCH_SIZE) {
    await queryInterface.sequelize.query(sql, { replacements: { from, to: from + BATCH_SIZE } });
  }
}

async function indexNames(queryInterface) {
  return (await queryInterface.showIndex('events')).map((index) => index.name);
}

module.exports = {
  up: async function(queryInterface) {
    const query = (sql, options) => queryInterface.sequelize.query(sql, options);
    const now = new Date();

    await query('ALTER TABLE events ADD COLUMN capabilityInstanceId INT NULL DEFAULT NULL, ALGORITHM=INSTANT');

    const [liveDevices] = await query('SELECT id, provider, model, metaStringified FROM devices WHERE deletedAt IS NULL');
    const [series] = await query('SELECT DISTINCT deviceId, type, instanceId FROM events');
    const liveDevicesById = new Map(liveDevices.map((device) => [device.id, device]));
    const capabilityInstances = new Map();
    const seriesInstanceKeys = [];

    function addCapabilityInstance(deviceId, type, providerInstanceId) {
      const key = JSON.stringify([deviceId, type, providerInstanceId]);

      capabilityInstances.set(key, { providerDeviceId: deviceId, type, providerInstanceId, createdAt: now, updatedAt: now });

      return key;
    }

    for (const { deviceId, type: eventName, instanceId } of series) {
      const device = liveDevicesById.get(deviceId);
      const type = device === undefined ? null : capabilityTypeFor(device, eventName);

      if (type !== null) {
        seriesInstanceKeys.push({ deviceId, eventName, instanceId, key: addCapabilityInstance(deviceId, type, instanceId) });
      }
    }

    for (const device of liveDevices) {
      for (const type of EVENTLESS_CAPABILITIES.find(({ matches }) => matches(device))?.types ?? []) {
        addCapabilityInstance(device.id, type, null);
      }
    }

    const devicesWithoutCapabilities = liveDevices.filter((device) => ![...capabilityInstances.values()].some((instance) => instance.providerDeviceId === device.id));

    for (const device of devicesWithoutCapabilities) {
      console.log(`Device ${device.id} (${device.provider}) has no capabilities to attach; its provider will create them on its next sync.`);
    }

    if (capabilityInstances.size > 0) {
      await queryInterface.bulkInsert('capability_instances', [...capabilityInstances.values()]);
    }

    const [instanceRows] = await query('SELECT id, providerDeviceId, type, providerInstanceId FROM capability_instances');
    const capabilityInstanceIds = new Map(instanceRows.map((row) => [JSON.stringify([row.providerDeviceId, row.type, row.providerInstanceId]), row.id]));

    if (instanceRows.length > 0) {
      await queryInterface.bulkInsert('device_capability_instances', instanceRows.map((row) => ({ deviceId: row.providerDeviceId, capabilityInstanceId: row.id, createdAt: now })));
    }

    await query('CREATE TABLE event_capability_instance_backfill (deviceId INT NOT NULL, type VARCHAR(255) NOT NULL, instanceId VARCHAR(64) NULL, capabilityInstanceId INT NOT NULL, INDEX (deviceId, type, instanceId)) DEFAULT CHARSET=latin1');

    if (seriesInstanceKeys.length > 0) {
      await queryInterface.bulkInsert('event_capability_instance_backfill', seriesInstanceKeys.map(({ deviceId, eventName, instanceId, key }) => ({
        deviceId,
        type: eventName,
        instanceId,
        capabilityInstanceId: capabilityInstanceIds.get(key)
      })));
    }

    await inBatches(queryInterface, 'events', `
      UPDATE events e
      STRAIGHT_JOIN event_capability_instance_backfill b ON b.deviceId = e.deviceId AND b.type = e.type AND b.instanceId <=> e.instanceId
      SET e.capabilityInstanceId = b.capabilityInstanceId
      WHERE e.id >= :from AND e.id < :to AND e.capabilityInstanceId IS NULL
    `);

    await query('DROP TABLE event_capability_instance_backfill');

    // Soft-deleted devices, devices that no longer exist, and event names no capability declares.
    await query('CREATE TABLE events_legacy LIKE events');
    await query('INSERT INTO events_legacy SELECT * FROM events WHERE capabilityInstanceId IS NULL');
    await inBatches(queryInterface, 'events', 'DELETE FROM events WHERE id >= :from AND id < :to AND capabilityInstanceId IS NULL');

    const existingIndexes = await indexNames(queryInterface);
    const dropIndexes = ['events_deviceId_type_instanceId_start', 'events_start_deviceId_type']
      .filter((name) => existingIndexes.includes(name))
      .map((name) => `DROP INDEX ${name}`);

    await query(`
      ALTER TABLE events
        ${dropIndexes.map((clause) => `${clause},`).join('\n')}
        MODIFY capabilityInstanceId INT NOT NULL,
        DROP COLUMN deviceId,
        DROP COLUMN instanceId,
        ADD INDEX events_capabilityInstanceId_type_start (capabilityInstanceId, type, start DESC),
        ADD INDEX events_start_capabilityInstanceId_type (start DESC, capabilityInstanceId, type, id)
    `);
  },

  down: async function(queryInterface) {
    const query = (sql, options) => queryInterface.sequelize.query(sql, options);

    await query(`
      ALTER TABLE events
        DROP INDEX events_capabilityInstanceId_type_start,
        DROP INDEX events_start_capabilityInstanceId_type,
        MODIFY capabilityInstanceId INT NULL DEFAULT NULL,
        ADD COLUMN deviceId INT NULL DEFAULT NULL,
        ADD COLUMN instanceId VARCHAR(64) NULL DEFAULT NULL
    `);

    await query(`
      CREATE TABLE event_capability_instance_backfill (PRIMARY KEY (capabilityInstanceId)) DEFAULT CHARSET=latin1 AS
      SELECT c.id AS capabilityInstanceId, COALESCE(MIN(dc.deviceId), c.providerDeviceId) AS deviceId, c.providerInstanceId AS instanceId
      FROM capability_instances c LEFT JOIN device_capability_instances dc ON dc.capabilityInstanceId = c.id
      GROUP BY c.id
    `);

    await inBatches(queryInterface, 'events', `
      UPDATE events e
      STRAIGHT_JOIN event_capability_instance_backfill b ON b.capabilityInstanceId = e.capabilityInstanceId
      SET e.deviceId = b.deviceId, e.instanceId = b.instanceId
      WHERE e.id >= :from AND e.id < :to
    `);

    await query('DROP TABLE event_capability_instance_backfill');
    await query(`
      INSERT INTO events (id, deviceId, start, end, type, value, createdAt, updatedAt, lastReported, stringValue, instanceId)
      SELECT id, deviceId, start, end, type, value, createdAt, updatedAt, lastReported, stringValue, instanceId FROM events_legacy
    `);
    await query('DROP TABLE events_legacy');

    await query(`
      ALTER TABLE events
        MODIFY deviceId INT NOT NULL,
        DROP COLUMN capabilityInstanceId,
        ADD INDEX events_deviceId_type_instanceId_start (deviceId, type, instanceId, start DESC),
        ADD INDEX events_start_deviceId_type (start DESC, deviceId, type, id)
    `);

    await query('DELETE FROM device_capability_instances');
    await query('DELETE FROM capability_instances');
  }
};
