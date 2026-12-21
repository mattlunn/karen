'use strict';

module.exports = {
  up: async function(queryInterface, Sequelize) {
    await queryInterface.createTable('provider_devices', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      provider: { type: Sequelize.STRING, allowNull: false },
      providerId: { type: Sequelize.STRING, allowNull: false },
      manufacturer: { type: Sequelize.STRING, allowNull: false, defaultValue: 'Unknown' },
      model: { type: Sequelize.STRING, allowNull: false, defaultValue: 'Unknown' },
      metaStringified: { type: Sequelize.TEXT, allowNull: true },
      createdAt: { type: Sequelize.DATE(3), allowNull: false },
      updatedAt: { type: Sequelize.DATE(3), allowNull: false },
      deletedAt: { type: Sequelize.DATE(3), allowNull: true }
    });

    await queryInterface.addIndex('provider_devices', ['provider', 'providerId']);

    // Same ids as the devices they're split from, so the event backfill can map one to the other.
    await queryInterface.sequelize.query(`
      INSERT INTO provider_devices (id, provider, providerId, manufacturer, model, metaStringified, createdAt, updatedAt, deletedAt)
      SELECT id, provider, providerId, manufacturer, model, metaStringified, createdAt, updatedAt, deletedAt FROM devices
    `);

    await queryInterface.createTable('capability_instances', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      providerDeviceId: { type: Sequelize.INTEGER, allowNull: false },
      type: { type: Sequelize.STRING(64), allowNull: false },
      providerInstanceId: { type: Sequelize.STRING(64), allowNull: true },
      createdAt: { type: Sequelize.DATE(3), allowNull: false },
      updatedAt: { type: Sequelize.DATE(3), allowNull: false },
      deletedAt: { type: Sequelize.DATE(3), allowNull: true }
    });

    // A unique key treats NULLs as distinct, so a NULL providerInstanceId is compared as ''.
    await queryInterface.sequelize.query(`
      ALTER TABLE capability_instances ADD UNIQUE KEY capability_instances_providerDeviceId_type_providerInstanceId (providerDeviceId, type, (COALESCE(providerInstanceId, '')))
    `);

    await queryInterface.createTable('device_capability_instances', {
      deviceId: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false },
      capabilityInstanceId: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false },
      createdAt: { type: Sequelize.DATE(3), allowNull: false }
    });

    await queryInterface.addIndex('device_capability_instances', ['capabilityInstanceId']);
  },

  down: async function(queryInterface) {
    await queryInterface.dropTable('device_capability_instances');
    await queryInterface.dropTable('capability_instances');
    await queryInterface.dropTable('provider_devices');
  }
};
