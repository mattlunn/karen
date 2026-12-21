import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, CreationOptional, NonAttribute, Op } from 'sequelize';
import logger from '../logger';
import { CapabilityInstance, CapabilityInstancePlacement } from './capability-instance';
import { Device } from './device';
import { Log } from './log';
import {
  CapabilityType,
  CapabilityInstanceOfType,
  createCapabilityInstance,
  ProviderLightCapability,
  ProviderLockCapability,
  ProviderMotionSensorSensitivityCapability,
  ProviderSpeakerCapability,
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
    const record = this.capabilityInstances?.find((instance) => instance.type === type && instance.providerInstanceId === providerInstanceId) ?? null;

    return createCapabilityInstance(type, this, providerInstanceId, record);
  }

  findCapabilityInstanceRecord(type: CapabilityType, providerInstanceId: string | null): Promise<CapabilityInstance | null> {
    return CapabilityInstance.findOne({ where: { providerDeviceId: this.id, type, providerInstanceId } });
  }

  async findOrCreateCapabilityInstanceRecord(type: CapabilityType, providerInstanceId: string | null): Promise<CapabilityInstance> {
    const [record, created] = await CapabilityInstance.findOrCreate({ where: { providerDeviceId: this.id, type, providerInstanceId }, paranoid: false });

    if (created) {
      await this.#place(record);
    } else if (record.deletedAt !== null) {
      await record.restore();
    }

    return record;
  }

  // A new capability joins the device already showing this provider device, if there's exactly one; otherwise someone has to decide.
  async #place(record: CapabilityInstance): Promise<void> {
    const devices = await this.#getDevices();

    if (devices.length === 1) {
      await CapabilityInstancePlacement.create({ deviceId: devices[0].id, capabilityInstanceId: record.id });
      return;
    }

    await Log.notify({
      severity: 'notice',
      message: `${this.manufacturer} ${this.model} (${this.provider} ${this.providerId}) has a new ${record.type}${record.providerInstanceId === null ? '' : ` (${record.providerInstanceId})`} capability, which isn't shown on any device yet`,
      devices
    });
  }

  async #getDevices(): Promise<Device[]> {
    const placements = await CapabilityInstancePlacement.findAll({
      include: [{ model: CapabilityInstance, attributes: [], where: { providerDeviceId: this.id } }]
    });

    return Device.findAll({ where: { id: { [Op.in]: [...new Set(placements.map(({ deviceId }) => deviceId))] } } });
  }

  // Creates a device to show this provider device, the first time it's saved.
  async saveWithDevice(deviceName: string, roomId: number | null = null): Promise<void> {
    if (!this.isNewRecord) {
      await this.save();
      return;
    }

    await this.save();

    const device = await Device.create({ name: deviceName, roomId });

    for (const type of this.getCapabilityTypes()) {
      for (const { providerInstanceId } of this.getProviderInstances(type)) {
        const record = await CapabilityInstance.create({ providerDeviceId: this.id, type, providerInstanceId });

        await CapabilityInstancePlacement.create({ deviceId: device.id, capabilityInstanceId: record.id });
      }
    }
  }

  async syncCapabilityInstances(): Promise<void> {
    const declared = this.getCapabilityTypes().flatMap((type) => this.getProviderInstances(type).map(({ providerInstanceId }) => ({ type, providerInstanceId })));

    // A new instance is placed wherever this provider device's existing ones are shown, so add before removing.
    for (const { type, providerInstanceId } of declared) {
      await this.findOrCreateCapabilityInstanceRecord(type, providerInstanceId);
    }

    const records = await CapabilityInstance.findAll({ where: { providerDeviceId: this.id } });

    for (const record of records) {
      if (!declared.some(({ type, providerInstanceId }) => type === record.type && providerInstanceId === record.providerInstanceId)) {
        await record.destroy();
      }
    }
  }

  static findByProviderId(provider: string, providerId: string): Promise<ProviderDevice | null> {
    return this.findOne({
      where: { provider, providerId },
      include: [{ model: CapabilityInstance, as: 'capabilityInstances' }]
    });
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

  static registerProvider(name: string, handlers: ProviderHandler) {
    this._providers.set(name, handlers);

    this.#synchronizeProvider(name, handlers).catch(e => logger.error(e));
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
