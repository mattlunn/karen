import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, CreationOptional, NonAttribute, Op } from 'sequelize';
import { CapabilityInstance, CapabilityInstancePlacement } from './capability-instance';
import { ProviderDevice } from './provider-device';
import { CapabilityType, CapabilityInstanceOfType, AnyCapabilityInstance, createCapabilityInstance } from './capabilities';
import type { DeviceIcon } from '../api/types';

export class Device extends Model<InferAttributes<Device>, InferCreationAttributes<Device>> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
  declare deletedAt: CreationOptional<Date | null>;
  declare name: string;
  declare roomId: CreationOptional<number | null>;
  declare icon: CreationOptional<DeviceIcon | null>;

  declare capabilityInstances?: NonAttribute<CapabilityInstance[]>;

  // Placed capabilities whose provider device still exists and still declares them.
  #getLiveCapabilityInstances(): CapabilityInstance[] {
    if (this.capabilityInstances === undefined) {
      throw new Error(`Capability instances of device ${this.id} were not loaded`);
    }

    return this.capabilityInstances.filter(({ providerDevice, type, providerInstanceId }) => (
      providerDevice
      && ProviderDevice.isProviderRegistered(providerDevice.provider)
      && providerDevice.declaresCapabilityInstance(type, providerInstanceId)
    ));
  }

  hasCapabilityType(...types: CapabilityType[]): boolean {
    return this.#getLiveCapabilityInstances().some(({ type }) => types.includes(type));
  }

  getCapabilityInstances(): AnyCapabilityInstance[];
  getCapabilityInstances<T extends CapabilityType>(type: T): CapabilityInstanceOfType<T>[];
  getCapabilityInstances(type?: CapabilityType): AnyCapabilityInstance[] {
    return this.#getLiveCapabilityInstances()
      .filter((record) => type === undefined || record.type === type)
      .sort((a, b) => a.id - b.id)
      .map((record) => createCapabilityInstance(record.type, record.providerDevice!, record.providerInstanceId, record));
  }

  getProviderDevices(): ProviderDevice[] {
    return [...new Map(this.#getLiveCapabilityInstances().map(({ providerDevice }) => [providerDevice!.id, providerDevice!])).values()];
  }

  getCapabilityInstance<T extends CapabilityType>(type: T, providerInstanceName?: string): CapabilityInstanceOfType<T> {
    const instances = this.getCapabilityInstances(type).filter((instance) => providerInstanceName === undefined || instance.providerInstanceName === providerInstanceName);
    const description = providerInstanceName === undefined ? type : `${type} called "${providerInstanceName}"`;

    if (instances.length > 1) {
      throw new Error(`Device ${this.id} (${this.name}) has ${instances.length} ${description} capability instances`);
    }

    if (instances.length === 0 && providerInstanceName !== undefined) {
      throw new Error(`Device ${this.id} (${this.name}) has no ${description} capability instance`);
    }

    return instances[0] ?? createCapabilityInstance(type, null, null, null);
  }

  static findByName(name: string): Promise<Device | null> {
    return this.findOne({
      where: {
        name
      }
    });
  }

  static async findByNameOrError(name: string): Promise<Device> {
    const device = await this.findByName(name);

    if (device === null) {
      throw new Error(`Device with name ${name} could not be found`);
    }

    return device;
  }

  static findById(id: number) {
    return this.findOne({
      where: {
        id
      }
    });
  }

  static async findByIdOrError(id: number) {
    const device = await this.findById(id);

    if (device === null) {
      throw new Error(`Device ${id} not found`);
    }

    return device;
  }

  static async findByCapabilityType(type: CapabilityType) {
    const allDevices = await this.findAll();

    return allDevices.filter(x => x.hasCapabilityType(type));
  }

  static async findShowingCapabilityInstance(capabilityInstanceId: number): Promise<Device[]> {
    const placements = await CapabilityInstancePlacement.findAll({ where: { capabilityInstanceId } });

    if (placements.length === 0) {
      return [];
    }

    return this.findAll({ where: { id: { [Op.in]: placements.map(({ deviceId }) => deviceId) } } });
  }
}

export default function (sequelize: Sequelize) {
  Device.init({
    id: {
      type: DataTypes.NUMBER,
      allowNull: false,
      unique: true,
      primaryKey: true,
      autoIncrement: true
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
    },

    name: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true
    },

    roomId: {
      type: DataTypes.NUMBER,
      allowNull: true,
      defaultValue: null
    },

    icon: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null
    }
  }, {
    sequelize,
    paranoid: true,
    modelName: 'device'
  });
}
