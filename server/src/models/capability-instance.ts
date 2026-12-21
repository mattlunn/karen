import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, CreationOptional, NonAttribute } from 'sequelize';
import type { CapabilityType } from './capabilities/capabilities.gen';
import type { ProviderDevice } from './provider-device';

export class CapabilityInstance extends Model<InferAttributes<CapabilityInstance>, InferCreationAttributes<CapabilityInstance>> {
  declare id: CreationOptional<number>;
  declare providerDeviceId: number;
  declare type: CapabilityType;
  declare providerInstanceId: string | null;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
  declare deletedAt: CreationOptional<Date | null>;

  declare providerDevice?: NonAttribute<ProviderDevice | null>;
}

export class CapabilityInstancePlacement extends Model<InferAttributes<CapabilityInstancePlacement>, InferCreationAttributes<CapabilityInstancePlacement>> {
  declare deviceId: number;
  declare capabilityInstanceId: number;
  declare createdAt: CreationOptional<Date>;
}

export default function (sequelize: Sequelize) {
  CapabilityInstance.init({
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false
    },

    providerDeviceId: {
      type: DataTypes.INTEGER,
      allowNull: false
    },

    type: {
      type: DataTypes.STRING(64),
      allowNull: false
    },

    providerInstanceId: {
      type: DataTypes.STRING(64),
      allowNull: true,
      defaultValue: null
    },

    createdAt: {
      type: DataTypes.DATE(3),
      allowNull: false
    },

    updatedAt: {
      type: DataTypes.DATE(3),
      allowNull: false
    },

    deletedAt: {
      type: DataTypes.DATE(3),
      allowNull: true,
      defaultValue: null
    }
  }, {
    sequelize,
    paranoid: true,
    modelName: 'capabilityInstance',
    tableName: 'capability_instances'
  });

  CapabilityInstancePlacement.init({
    deviceId: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      allowNull: false
    },

    capabilityInstanceId: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      allowNull: false
    },

    createdAt: {
      type: DataTypes.DATE(3),
      allowNull: false
    }
  }, {
    sequelize,
    modelName: 'capabilityInstancePlacement',
    tableName: 'device_capability_instances',
    updatedAt: false
  });
}
