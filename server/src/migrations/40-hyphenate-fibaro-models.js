'use strict';

const RENAMES = [
  ['FGMS001', 'FGMS-001'],
  ['FGD212', 'FGD-212'],
];

async function renameModels(queryInterface, renames) {
  for (const [from, to] of renames) {
    await queryInterface.sequelize.query(
      `UPDATE provider_devices SET model = :to, updatedAt = NOW(3) WHERE provider = 'zwave' AND manufacturer = 'Fibargroup' AND model = :from`,
      { replacements: { from, to } }
    );
  }
}

module.exports = {
  up: (queryInterface) => renameModels(queryInterface, RENAMES),
  down: (queryInterface) => renameModels(queryInterface, RENAMES.map(([from, to]) => [to, from])),
};
