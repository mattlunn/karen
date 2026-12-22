import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, CreationOptional, NonAttribute } from 'sequelize';
import logger from '../logger';
import { CapabilityInstance } from './capability-instance';
import { Device } from './device';
import {
  CapabilityType,
  CapabilityInstanceOfType,
  createCapabilityInstance,
  ProviderLightCapability,
  ProviderLockCapability,
  ProviderMotionSensorSensitivityCapability,
  ProviderSpeakerCapability,
  ProviderCameraCapability,
  ProviderThermostatCapability,
  ProviderSwitchCapability,
  ProviderTelevisionCapability,
  ProviderMediaPlayerCapability,
  ProviderElectricVehicleCapability,
  ProviderHeatPumpCapability,
  ProviderEnergyCostCapability,
  ProviderApplianceCapability,
  ProviderDishwasherCapability,
  ProviderOvenCapability
} from './capabilities';

export class ProviderDevice extends Model<InferAttributes<ProviderDevice>, InferCreationAttributes<ProviderDevice>> {
  declare id: CreationOptional<number>;
  declare deviceId: CreationOptional<number>;
  declare provider: string;
  declare providerId: string;
  declare manufacturer: CreationOptional<string>;
  declare model: CreationOptional<string>;
  declare metaStringified: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
  declare deletedAt: CreationOptional<Date | null>;

  declare capabilityInstances?: NonAttribute<CapabilityInstance[]>;

  #metaParsed: Record<string, unknown>;

  get meta(): NonAttribute<Record<string, unknown>> {
    if (!this.#metaParsed) {
      try {
        this.#metaParsed = JSON.parse(this.metaStringified ?? '{}');
      } catch (e) {
        this.#metaParsed = {};
      }
    }

    return this.#metaParsed;
  }

  getProvider(): ProviderHandler {
    return ProviderDevice.getProvider(this.provider);
  }

  getCapabilityTypes(): CapabilityType[] {
    return this.getProvider().getCapabilityTypes(this);
  }

  hasCapabilityType(...types: CapabilityType[]): boolean {
    return this.getCapabilityTypes().some((type) => types.includes(type));
  }

  /**
   * Instance ids share one namespace across the provider device, so a provider
   * returning the same id for two capabilities is what links them (e.g. a
   * dual plug's `SWITCH` and `ENERGY_MONITOR` both reporting `plug1`).
   */
  getProviderInstances(type: CapabilityType): ProviderInstance[] {
    return this.getProvider().getProviderInstances?.(this, type) ?? [{ providerInstanceId: null, providerInstanceName: null }];
  }

  getCapabilityInstance<T extends CapabilityType>(type: T, providerInstanceId: string | null = null): CapabilityInstanceOfType<T> {
    const capabilityInstance = this.capabilityInstances?.find((instance) => instance.type === type && instance.providerInstanceId === providerInstanceId);

    if (capabilityInstance === undefined) {
      throw new Error(`${this.provider} device ${this.providerId} has no ${type} capability instance ${providerInstanceId ?? '(singleton)'}`);
    }

    return createCapabilityInstance(type, this, providerInstanceId, capabilityInstance.id);
  }

  getDevice(): Promise<Device> {
    return Device.findByIdOrError(this.deviceId);
  }

  // Creates a device for this provider device, the first time it's saved.
  async saveWithDevice(deviceName: string, roomId: number | null = null): Promise<void> {
    if (this.isNewRecord) {
      this.deviceId = (await Device.create({ name: deviceName, roomId })).id;
    }

    await this.save();
    await this.syncCapabilityInstances();
  }

  async syncCapabilityInstances(): Promise<void> {
    const declared = this.getCapabilityTypes().flatMap((type) => this.getProviderInstances(type).map(({ providerInstanceId }) => ({ type, providerInstanceId })));

    for (const { type, providerInstanceId } of declared) {
      const [capabilityInstance, created] = await CapabilityInstance.findOrCreate({ where: { providerDeviceId: this.id, type, providerInstanceId }, paranoid: false });

      if (!created && capabilityInstance.deletedAt !== null) {
        await capabilityInstance.restore();
      }
    }

    const capabilityInstances = await CapabilityInstance.findAll({ where: { providerDeviceId: this.id } });
    const isDeclared = (capabilityInstance: CapabilityInstance) => declared.some(({ type, providerInstanceId }) => type === capabilityInstance.type && providerInstanceId === capabilityInstance.providerInstanceId);

    for (const capabilityInstance of capabilityInstances.filter((capabilityInstance) => !isDeclared(capabilityInstance))) {
      await capabilityInstance.destroy();
    }

    this.capabilityInstances = capabilityInstances.filter(isDeclared);
  }

  static findByProviderId(provider: string, providerId: string): Promise<ProviderDevice | null> {
    return this.findOne({
      where: { provider, providerId },
      include: [{ model: CapabilityInstance, as: 'capabilityInstances' }]
    });
  }

  static async findOrBuildByProviderId(provider: string, providerId: string): Promise<ProviderDevice> {
    return await this.findByProviderId(provider, providerId) ?? this.build({ provider, providerId });
  }

  static async findByProviderIdOrError(provider: string, providerId: string): Promise<ProviderDevice> {
    const providerDevice = await this.findByProviderId(provider, providerId);

    if (providerDevice === null) {
      throw new Error(`Device ${providerId} from ${provider} not found`);
    }

    return providerDevice;
  }

  static findByProvider(provider: string): Promise<ProviderDevice[]> {
    return this.findAll({
      where: { provider },
      include: [{ model: CapabilityInstance, as: 'capabilityInstances' }]
    });
  }

  static async findByCapabilityType(type: CapabilityType): Promise<ProviderDevice[]> {
    const providerDevices = await this.findAll({ include: [{ model: CapabilityInstance, as: 'capabilityInstances' }] });

    return providerDevices.filter((providerDevice) => providerDevice.capabilityInstances!.some((instance) => instance.type === type));
  }

  static _providers = new Map<string, ProviderHandler>();

  static registerProvider(name: string, handlers: ProviderHandler): Promise<void> {
    this._providers.set(name, handlers);

    return this.#synchronizeProvider(name, handlers).catch(e => logger.error(e));
  }

  static async synchronize() {
    for (const [name, handlers] of this._providers) {
      logger.info(`Synchronizing ${name}`);

      try {
        await this.#synchronizeProvider(name, handlers);
      } catch (e) {
        logger.error(e, `Unable to synchronize devices for provider ${name}`);
      }
    }
  }

  static async #synchronizeProvider(name: string, handlers: ProviderHandler) {
    await handlers.synchronize();

    for (const providerDevice of await this.findByProvider(name)) {
      try {
        await providerDevice.syncCapabilityInstances();
      } catch (e) {
        logger.error(e, `Unable to sync capability instances for ${name} device ${providerDevice.providerId}`);
      }
    }
  }

  static getProvider(provider: string): ProviderHandler {
    const providerHandler = this._providers.get(provider);

    if (providerHandler === undefined) {
      throw new Error(`Provider ${provider} does not exist`);
    }

    return providerHandler;
  }
}

/**
 * One instance of a capability on a provider device. A null providerInstanceId
 * means the singleton instance - the provider device itself - and is what every
 * provider gets by default.
 */
export type ProviderInstance = {
  providerInstanceId: string | null;
  providerInstanceName: string | null;
};

export type ProviderHandler = {
  provideLightCapability?(): ProviderLightCapability;
  provideLockCapability?(): ProviderLockCapability;
  provideMotionSensorSensitivityCapability?(): ProviderMotionSensorSensitivityCapability;
  provideThermostatCapability?(): ProviderThermostatCapability;
  provideSwitchCapability?(): ProviderSwitchCapability;
  provideTelevisionCapability?(): ProviderTelevisionCapability;
  provideMediaPlayerCapability?(): ProviderMediaPlayerCapability;
  provideSpeakerCapability?(): ProviderSpeakerCapability;
  provideCameraCapability?(): ProviderCameraCapability;
  provideElectricVehicleCapability?(): ProviderElectricVehicleCapability;
  provideHeatPumpCapability?(): ProviderHeatPumpCapability;
  provideEnergyCostCapability?(): ProviderEnergyCostCapability;
  provideApplianceCapability?(): ProviderApplianceCapability;
  provideDishwasherCapability?(): ProviderDishwasherCapability;
  provideOvenCapability?(): ProviderOvenCapability;

  getCapabilityTypes(providerDevice: ProviderDevice): CapabilityType[];

  // Optional: only providers with multi-instance hardware implement this.
  // Keyed by capability so a provider device can expose instances for some
  // capabilities while staying singleton for others (e.g. per-zone
  // MOTION_SENSOR, but one device-level CONNECTIVITY).
  getProviderInstances?(providerDevice: ProviderDevice, capability: CapabilityType): ProviderInstance[];

  synchronize(): Promise<void>;
};

export default function (sequelize: Sequelize) {
  ProviderDevice.init({
    id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      primaryKey: true,
      autoIncrement: true
    },

    deviceId: {
      type: DataTypes.INTEGER,
      allowNull: false
    },

    provider: {
      type: DataTypes.STRING,
      allowNull: false
    },

    providerId: {
      type: DataTypes.STRING,
      allowNull: false
    },

    manufacturer: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: 'Unknown'
    },

    model: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: 'Unknown'
    },

    metaStringified: {
      type: DataTypes.TEXT,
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
    modelName: 'providerDevice',
    tableName: 'provider_devices'
  });

  ProviderDevice.addHook('beforeSave', (instance: ProviderDevice) => {
    instance.metaStringified = JSON.stringify(instance.meta);
  });
}
