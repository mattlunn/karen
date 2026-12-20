'use strict';

module.exports = {
  up: async function(queryInterface) {
    await queryInterface.removeColumn('rooms', 'displayWeight');
    await queryInterface.removeColumn('rooms', 'displayIconName');
  },
  down: async function(queryInterface, Sequelize) {
    await queryInterface.addColumn('rooms', 'displayWeight', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    await queryInterface.addColumn('rooms', 'displayIconName', {
      type: Sequelize.STRING,
      allowNull: true
    });
  }
};
