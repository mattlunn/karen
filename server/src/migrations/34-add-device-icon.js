'use strict';

module.exports = {
  up: function(queryInterface, Sequelize) {
    return queryInterface.addColumn('devices', 'icon', {
      type: Sequelize.STRING,
      allowNull: true
    });
  },
  down: function(queryInterface) {
    return queryInterface.removeColumn('devices', 'icon');
  }
};
