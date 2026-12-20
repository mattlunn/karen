import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, HasManyGetAssociationsMixin, CreationOptional, NonAttribute } from 'sequelize';
import logger from '../logger';
import { Event } from './event';
import type { DeviceIcon } from '../api/types';
import {
  Capability,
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
  ProviderOvenCapability,

  LightSensorCapability,
  HumiditySensorCapability,
  LightCapability,
  BatteryLevelIndicatorCapability,
  BatteryLowIndicatorCapability,
  LockCapability,
  MotionSensorCapability,
  MotionSensorSensitivityCapability,
  TemperatureSensorCapability,
  ThermostatCapability,
  SwitchCapability,
  TelevisionCapability,
  MediaPlayerCapability,
  HeatPumpCapability,
  SpeakerCapability,
  ElectricVehicleCapability,
  BinCollectionCapability,
  ButtonCapability,
  DoorbellCapability,
  AlarmSensorCapability,
  ContactSensorCapability,
  ConnectivityCapability,
  EnergyMonitorCapability,
  EnergyCostCapability,
  ApplianceCapability,
  DishwasherCapability,
  OvenCapability,
  UninterruptiblePowerSupplyCapability
} from './capabilities';

export class Device extends Model<InferAttributes<Device>, InferCreationAttributes<Device>> {
  declare id: CreationOptional<number>;
  declare provider: string;
  declare providerId: string;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
  declare deletedAt: CreationOptional<Date | null>;
  declare name: CreationOptional<string>;
  declare manufacturer: CreationOptional<string>;
  declare model: CreationOptional<string>;
  declare roomId: CreationOptional<number | null>;
  declare icon: CreationOptional<DeviceIcon | null>;
  declare metaStringified: CreationOptional<string | null>;

  #metaParsed: Record<string, unknown>;

  declare getEvents: HasManyGetAssociationsMixin<{ start: Date; }>;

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

  getUninterruptiblePowerSupplyCapability(instanceId: string | null = null): UninterruptiblePowerSupplyCapability {
    return new UninterruptiblePowerSupplyCapability(this, instanceId);
  }

  getConnectivityCapability(instanceId: string | null = null): ConnectivityCapability {
    return new ConnectivityCapability(this, instanceId);
  }

  getBatteryLowIndicatorCapability(instanceId: string | null = null): BatteryLowIndicatorCapability {
    return new BatteryLowIndicatorCapability(this, instanceId);
  }

  getBatteryLevelIndicatorCapability(instanceId: string | null = null): BatteryLevelIndicatorCapability {
    return new BatteryLevelIndicatorCapability(this, instanceId);
  }

  getLockCapability(instanceId: string | null = null): LockCapability {
    return new LockCapability(this, instanceId);
  }

  getLightCapability(instanceId: string | null = null): LightCapability {
    return new LightCapability(this, instanceId);
  }

  getThermostatCapability(instanceId: string | null = null): ThermostatCapability {
    return new ThermostatCapability(this, instanceId);
  }

  getMotionSensorCapability(instanceId: string | null = null): MotionSensorCapability {
    return new MotionSensorCapability(this, instanceId);
  }

  getMotionSensorSensitivityCapability(instanceId: string | null = null): MotionSensorSensitivityCapability {
    return new MotionSensorSensitivityCapability(this, instanceId);
  }

  getTemperatureSensorCapability(instanceId: string | null = null): TemperatureSensorCapability {
    return new TemperatureSensorCapability(this, instanceId);
  }

  getHeatPumpCapability(instanceId: string | null = null): HeatPumpCapability {
    return new HeatPumpCapability(this, instanceId);
  }

  getLightSensorCapability(instanceId: string | null = null): LightSensorCapability {
    return new LightSensorCapability(this, instanceId);
  }

  getHumiditySensorCapability(instanceId: string | null = null): HumiditySensorCapability {
    return new HumiditySensorCapability(this, instanceId);
  }

  getSpeakerCapability(instanceId: string | null = null): SpeakerCapability {
    return new SpeakerCapability(this, instanceId);
  }

  getSwitchCapability(instanceId: string | null = null): SwitchCapability {
    return new SwitchCapability(this, instanceId);
  }

  getTelevisionCapability(instanceId: string | null = null): TelevisionCapability {
    return new TelevisionCapability(this, instanceId);
  }

  getMediaPlayerCapability(instanceId: string | null = null): MediaPlayerCapability {
    return new MediaPlayerCapability(this, instanceId);
  }

  getElectricVehicleCapability(instanceId: string | null = null): ElectricVehicleCapability {
    return new ElectricVehicleCapability(this, instanceId);
  }

  getBinCollectionCapability(instanceId: string | null = null): BinCollectionCapability {
    return new BinCollectionCapability(this, instanceId);
  }

  getButtonCapability(instanceId: string | null = null): ButtonCapability {
    return new ButtonCapability(this, instanceId);
  }

  getDoorbellCapability(instanceId: string | null = null): DoorbellCapability {
    return new DoorbellCapability(this, instanceId);
  }

  getAlarmSensorCapability(instanceId: string | null = null): AlarmSensorCapability {
    return new AlarmSensorCapability(this, instanceId);
  }

  getContactSensorCapability(instanceId: string | null = null): ContactSensorCapability {
    return new ContactSensorCapability(this, instanceId);
  }

  getEnergyMonitorCapability(instanceId: string | null = null): EnergyMonitorCapability {
    return new EnergyMonitorCapability(this, instanceId);
  }

  getEnergyCostCapability(instanceId: string | null = null): EnergyCostCapability {
    return new EnergyCostCapability(this, instanceId);
  }

  getApplianceCapability(instanceId: string | null = null): ApplianceCapability {
    return new ApplianceCapability(this, instanceId);
  }

  getDishwasherCapability(instanceId: string | null = null): DishwasherCapability {
    return new DishwasherCapability(this, instanceId);
  }

  getOvenCapability(instanceId: string | null = null): OvenCapability {
    return new OvenCapability(this, instanceId);
  }

  getCapabilities(): Capability[] {
    const provider = Device._providers.get(this.provider);

    if (provider === undefined) {
      throw new Error(`Provider ${this.provider} does not exist for device ${this.id} (${this.name})`);
    }

    return provider.getCapabilities(this);
  }

  /**
   * The instances of a capability this device exposes. Providers that don't
   * implement `getCapabilityInstances` describe a device with exactly one,
   * unnamed instance of each capability - which is every provider today.
   *
   * Instance ids share one namespace across the device, so a provider
   * returning the same id for two capabilities is what links them (e.g. a
   * dual plug's `SWITCH` and `ENERGY_MONITOR` both reporting `plug1`).
   */
  getCapabilityInstances(capability: Capability): CapabilityInstance[] {
    const provider = Device._providers.get(this.provider);

    if (provider === undefined) {
      throw new Error(`Provider ${this.provider} does not exist for device ${this.id} (${this.name})`);
    }

    return provider.getCapabilityInstances?.(this, capability) ?? [{ id: null, name: null }];
  }

  async getLatestEvent(type: string, instanceId: string | null = null): Promise<Event | null> {
    return Event.findOne({
      where: { deviceId: this.id, type, instanceId },
      order: [['start', 'DESC']]
    });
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

  static findById(id: string) {
    return this.findOne({
      where: {
        id
      }
    });
  }

  static async findByIdOrError(id: string) {
    const device = await this.findById(id);

    if (device === null) {
      throw new Error(`Device ${id} not found`);
    }

    return device;
  }

  static async findByCapability(capability: Capability) {
    const allDevices = await this.findAll();

    return allDevices.filter(x => x.getCapabilities().includes(capability));
  }

  static findByProviderId(provider: string, id: string) {
    return this.findOne({
      where: {
        provider,
        providerId: id
      }
    });
  }

  static async findByProviderIdOrError(provider: string, id: string) {
    const device = await this.findOne({
      where: {
        provider,
        providerId: id
      }
    });

    if (device === null) {
      throw new Error(`Device ${id} from ${provider} not found`);
    }

    return device;
  }

  static findByProvider(provider: string) {
    return this.findAll({
      where: {
        provider
      }
    });
  }

  static async synchronize() {
    for (const [name, { synchronize }] of Device._providers) {
      logger.info(`Synchronizing ${name}`);

      try {
        await synchronize();
      } catch (e) {
        logger.error(e, `Unable to synchronize devices for provider ${name}`);
      }
    }
  }

  static _providers = new Map<string, ProviderHandler>();

  static registerProvider(name: string, handlers: ProviderHandler) {
    this._providers.set(name, handlers);

    handlers.synchronize().catch(e => logger.error(e));
  }

  static getProviderCapabilities(provider: string): ProviderHandler {
    const providerHandler = this._providers.get(provider);

    if (providerHandler === undefined) {
      throw new Error(`Provider ${provider} does not exist`);
    }

    return providerHandler;
  }
}

/**
 * One instance of a capability on a device. A null id means the singleton
 * instance - the device itself - and is what every provider gets by default.
 */
export type CapabilityInstance = {
  id: string | null;
  name: string | null;
};

type ProviderHandler = {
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

  getCapabilities(device: Device): Capability[];

  // Optional: only providers with multi-instance hardware implement this.
  // Keyed by capability so a device can expose instances for some capabilities
  // while staying singleton for others (e.g. per-zone MOTION_SENSOR, but one
  // device-level CONNECTIVITY).
  getCapabilityInstances?(device: Device, capability: Capability): CapabilityInstance[];

  synchronize(): Promise<void>;
};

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

    roomId: {
      type: DataTypes.NUMBER,
      allowNull: true,
      defaultValue: null
    },

    icon: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null
    },

    metaStringified: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null
    }
  }, {
    sequelize,
    paranoid: true,
    modelName: 'device'
  });

  Device.addHook('beforeSave', (instance: Device) => {
    instance.metaStringified = JSON.stringify(instance.meta);
  });
}