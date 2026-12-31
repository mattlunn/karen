'use strict';

module.exports = {
  up: function(queryInterface) {
    return queryInterface.sequelize.query(`UPDATE provider_devices SET provider = 'kraken', updatedAt = NOW(3) WHERE provider = 'octopus'`);
  },

  down: function(queryInterface) {
    return queryInterface.sequelize.query(`UPDATE provider_devices SET provider = 'octopus', updatedAt = NOW(3) WHERE provider = 'kraken'`);
  }
};
