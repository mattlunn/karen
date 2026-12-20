'use strict';

module.exports = {
  up: async function(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE devices
        DROP COLUMN provider,
        DROP COLUMN providerId,
        DROP COLUMN manufacturer,
        DROP COLUMN model,
        DROP COLUMN metaStringified
    `);
  },

  down: async function(queryInterface) {
    const query = (sql) => queryInterface.sequelize.query(sql);

    await query(`
      ALTER TABLE devices
        ADD COLUMN provider VARCHAR(255) NULL DEFAULT NULL,
        ADD COLUMN providerId VARCHAR(255) NULL DEFAULT NULL,
        ADD COLUMN metaStringified TEXT NULL,
        ADD COLUMN manufacturer VARCHAR(255) NOT NULL DEFAULT 'Unknown',
        ADD COLUMN model VARCHAR(255) NOT NULL DEFAULT 'Unknown'
    `);

    // A device split from a provider device shares its id; any other takes the provider device of a capability instance it shows.
    await query(`
      UPDATE devices d
      JOIN provider_devices p ON p.id = COALESCE(
        (SELECT p2.id FROM provider_devices p2 WHERE p2.id = d.id),
        (SELECT MIN(c.providerDeviceId) FROM device_capability_instances dc JOIN capability_instances c ON c.id = dc.capabilityInstanceId WHERE dc.deviceId = d.id)
      )
      SET d.provider = p.provider, d.providerId = p.providerId, d.metaStringified = p.metaStringified, d.manufacturer = p.manufacturer, d.model = p.model
    `);

    await query(`UPDATE devices SET provider = 'unknown', providerId = CAST(id AS CHAR) WHERE provider IS NULL`);
    await query('ALTER TABLE devices MODIFY provider VARCHAR(255) NOT NULL, MODIFY providerId VARCHAR(255) NOT NULL');
  }
};
