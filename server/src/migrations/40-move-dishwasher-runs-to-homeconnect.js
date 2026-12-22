'use strict';

const { QueryTypes } = require('sequelize');

// A Home Connect dishwasher reports its own runs, so the APPLIANCE capability instance of the smart plug on the same
// device (which inferred them from power draw) moves to the dishwasher's provider device, events included.
const SIBLING_APPLIANCES = `
  SELECT plug.id AS plugCapabilityInstanceId, plugDevice.id AS plugProviderDeviceId, plugDevice.metaStringified AS plugMeta, dishwasher.id AS dishwasherProviderDeviceId
  FROM provider_devices dishwasher
  JOIN provider_devices plugDevice ON plugDevice.deviceId = dishwasher.deviceId AND plugDevice.id <> dishwasher.id AND plugDevice.deletedAt IS NULL
  JOIN capability_instances plug ON plug.providerDeviceId = plugDevice.id AND plug.type = 'APPLIANCE'
  WHERE dishwasher.provider = 'homeconnect' AND dishwasher.model = 'Dishwasher' AND dishwasher.deletedAt IS NULL
`;

function withMeta(metaStringified, isAppliance) {
  const meta = JSON.parse(metaStringified ?? '{}') ?? {};

  if (isAppliance) {
    meta.isAppliance = true;
  } else {
    delete meta.isAppliance;
  }

  return JSON.stringify(meta);
}

module.exports = {
  up: async function(queryInterface) {
    const query = (sql, replacements, type) => queryInterface.sequelize.query(sql, { replacements, type });
    const siblings = await query(`${SIBLING_APPLIANCES} AND plug.deletedAt IS NULL`, {}, QueryTypes.SELECT);

    for (const { plugCapabilityInstanceId, plugProviderDeviceId, plugMeta, dishwasherProviderDeviceId } of siblings) {
      const [existing] = await query(`
        SELECT id FROM capability_instances WHERE providerDeviceId = :dishwasherProviderDeviceId AND type = 'APPLIANCE' AND providerInstanceId IS NULL
      `, { dishwasherProviderDeviceId }, QueryTypes.SELECT);
      let dishwasherCapabilityInstanceId = existing?.id;

      if (dishwasherCapabilityInstanceId === undefined) {
        [dishwasherCapabilityInstanceId] = await query(`
          INSERT INTO capability_instances (providerDeviceId, type, providerInstanceId, createdAt, updatedAt) VALUES (:dishwasherProviderDeviceId, 'APPLIANCE', NULL, NOW(3), NOW(3))
        `, { dishwasherProviderDeviceId }, QueryTypes.INSERT);
      } else {
        await query('UPDATE capability_instances SET deletedAt = NULL, updatedAt = NOW(3) WHERE id = :id', { id: dishwasherCapabilityInstanceId });
      }

      await query('UPDATE events SET capabilityInstanceId = :to WHERE capabilityInstanceId = :from', { to: dishwasherCapabilityInstanceId, from: plugCapabilityInstanceId });
      await query('UPDATE capability_instances SET deletedAt = NOW(3), updatedAt = NOW(3) WHERE id = :id', { id: plugCapabilityInstanceId });
      await query('UPDATE provider_devices SET metaStringified = :meta, updatedAt = NOW(3) WHERE id = :id', { meta: withMeta(plugMeta, false), id: plugProviderDeviceId });
    }
  },

  down: async function(queryInterface) {
    const query = (sql, replacements, type) => queryInterface.sequelize.query(sql, { replacements, type });
    const siblings = await query(`${SIBLING_APPLIANCES} AND plug.deletedAt IS NOT NULL`, {}, QueryTypes.SELECT);

    for (const { plugCapabilityInstanceId, plugProviderDeviceId, plugMeta, dishwasherProviderDeviceId } of siblings) {
      const [dishwasher] = await query(`
        SELECT id FROM capability_instances WHERE providerDeviceId = :dishwasherProviderDeviceId AND type = 'APPLIANCE' AND providerInstanceId IS NULL
      `, { dishwasherProviderDeviceId }, QueryTypes.SELECT);

      if (dishwasher !== undefined) {
        await query('UPDATE events SET capabilityInstanceId = :to WHERE capabilityInstanceId = :from', { to: plugCapabilityInstanceId, from: dishwasher.id });
        await query('DELETE FROM capability_instances WHERE id = :id', { id: dishwasher.id });
      }

      await query('UPDATE capability_instances SET deletedAt = NULL, updatedAt = NOW(3) WHERE id = :id', { id: plugCapabilityInstanceId });
      await query('UPDATE provider_devices SET metaStringified = :meta, updatedAt = NOW(3) WHERE id = :id', { meta: withMeta(plugMeta, true), id: plugProviderDeviceId });
    }
  }
};
