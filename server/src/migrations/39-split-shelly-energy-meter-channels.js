'use strict';

const { QueryTypes } = require('sequelize');

// Each CT clamp of a Shelly EM Gen3 becomes a provider device of its own (`<mqttId>:<channel>`), with a device of its own,
// rather than an instance of the meter's ENERGY_MONITOR capability. The first channel keeps the meter's provider device and device.
const MODEL = 'S3EM-002CXCEU';
const NAME_SUFFIX = ' Energy Monitor';

module.exports = {
  up: async function(queryInterface) {
    const query = (sql, replacements, type) => queryInterface.sequelize.query(sql, { replacements, type });
    const meters = await query(`
      SELECT p.id, p.deviceId, p.provider, p.providerId, p.manufacturer, p.model, p.metaStringified, d.roomId
      FROM provider_devices p JOIN devices d ON d.id = p.deviceId
      WHERE p.model = :model AND p.deletedAt IS NULL AND p.providerId NOT LIKE '%:%'
    `, { model: MODEL }, QueryTypes.SELECT);

    for (const meter of meters) {
      const channels = JSON.parse(meter.metaStringified ?? '{}').channels ?? [];

      for (const [index, channel] of channels.entries()) {
        const name = `${channel.name}${NAME_SUFFIX}`;
        const providerId = `${meter.providerId}:${channel.id}`;
        let providerDeviceId = meter.id;

        if (index === 0) {
          await query('UPDATE devices SET name = :name, updatedAt = NOW(3) WHERE id = :id', { name, id: meter.deviceId });
          await query(`UPDATE provider_devices SET providerId = :providerId, metaStringified = '{}', updatedAt = NOW(3) WHERE id = :id`, { providerId, id: meter.id });
        } else {
          const [deviceId] = await query('INSERT INTO devices (name, roomId, createdAt, updatedAt) VALUES (:name, :roomId, NOW(3), NOW(3))', { name, roomId: meter.roomId }, QueryTypes.INSERT);

          [providerDeviceId] = await query(`
            INSERT INTO provider_devices (deviceId, provider, providerId, manufacturer, model, metaStringified, createdAt, updatedAt)
            VALUES (:deviceId, :provider, :providerId, :manufacturer, :model, '{}', NOW(3), NOW(3))
          `, { deviceId, provider: meter.provider, providerId, manufacturer: meter.manufacturer, model: meter.model }, QueryTypes.INSERT);
        }

        await query(`
          UPDATE capability_instances SET providerDeviceId = :providerDeviceId, providerInstanceId = NULL, updatedAt = NOW(3)
          WHERE providerDeviceId = :meterId AND type = 'ENERGY_MONITOR' AND providerInstanceId = :channelId
        `, { providerDeviceId, meterId: meter.id, channelId: channel.id });
      }
    }
  },

  down: async function(queryInterface) {
    const query = (sql, replacements, type) => queryInterface.sequelize.query(sql, { replacements, type });
    const channelDevices = await query(`
      SELECT p.id, p.deviceId, p.providerId, d.name
      FROM provider_devices p JOIN devices d ON d.id = p.deviceId
      WHERE p.model = :model AND p.providerId LIKE '%:%'
      ORDER BY p.id
    `, { model: MODEL }, QueryTypes.SELECT);
    const meters = new Map();

    for (const channelDevice of channelDevices) {
      const separator = channelDevice.providerId.lastIndexOf(':');
      const meterProviderId = channelDevice.providerId.slice(0, separator);

      if (!meters.has(meterProviderId)) {
        meters.set(meterProviderId, []);
      }

      meters.get(meterProviderId).push({ ...channelDevice, channelId: channelDevice.providerId.slice(separator + 1) });
    }

    for (const [meterProviderId, [first, ...rest]] of meters) {
      const channels = [first, ...rest].map(({ channelId, name }) => ({ id: channelId, name: name.endsWith(NAME_SUFFIX) ? name.slice(0, -NAME_SUFFIX.length) : name }));

      for (const { id, channelId } of [first, ...rest]) {
        await query(`
          UPDATE capability_instances SET providerDeviceId = :meterId, providerInstanceId = :channelId, updatedAt = NOW(3)
          WHERE providerDeviceId = :id AND type = 'ENERGY_MONITOR'
        `, { meterId: first.id, channelId, id });
      }

      for (const { id, deviceId } of rest) {
        await query('DELETE FROM events WHERE capabilityInstanceId IN (SELECT id FROM capability_instances WHERE providerDeviceId = :id)', { id });
        await query('DELETE FROM capability_instances WHERE providerDeviceId = :id', { id });
        await query('DELETE FROM provider_devices WHERE id = :id', { id });
        await query('DELETE FROM devices WHERE id = :deviceId', { deviceId });
      }

      await query('UPDATE provider_devices SET providerId = :meterProviderId, metaStringified = :meta, updatedAt = NOW(3) WHERE id = :id', {
        meterProviderId,
        meta: JSON.stringify({ channels }),
        id: first.id
      });
    }
  }
};
