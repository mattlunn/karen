import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, CreationOptional, NonAttribute, Op } from 'sequelize';
import { CapabilityInstance, CapabilityInstancePlacement } from './capability-instance';
import { ProviderDevice } from './provider-device';
import {
  CapabilityType,
  CapabilityOfType,
  createCapability,
  AnyCapability,
  ConnectivityCapability,
  BatteryLowIndicatorCapability,
  BatteryLevelIndicatorCapability,
  LockCapability,
  LightCapability,
  ThermostatCapability,
  MotionSensorCapability,
  MotionSensorSensitivityCapability,
  TemperatureSensorCapability,
  HeatPumpCapability,
  LightSensorCapability,
  HumiditySensorCapability,
  SpeakerCapability,
  SwitchCapability,
  TelevisionCapability,
  MediaPlayerCapability,
  ElectricVehicleCapability,
  BinCollectionCapability,
  ButtonCapability,
  DoorbellCapability,
  AlarmSensorCapability,
  ContactSensorCapability,
  EnergyMonitorCapability,
  EnergyCostCapability,
  ApplianceCapability,
  DishwasherCapability,
  OvenCapability
} from './capabilities';

export class Device extends Model<InferAttributes<Device>, InferCreationAttributes<Device>> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
  declare deletedAt: CreationOptional<Date | null>;
  declare name: string;
  declare roomId: CreationOptional<number | null>;

  declare capabilityInstances?: NonAttribute<CapabilityInstance[]>;

  // Placed capabilities whose provider device still exists and still declares them.
  #getLiveCapabilityInstances(): CapabilityInstance[] {
    if (this.capabilityInstances === undefined) {
      throw new Error(`Capability instances of device ${this.id} were not loaded`);
    }

    return this.capabilityInstances.filter(({ providerDevice, type, providerInstanceId }) => (
      providerDevice
      && ProviderDevice.isProviderRegistered(providerDevice.provider)
      && providerDevice.declaresCapability(type, providerInstanceId)
    ));
  }

  getCapabilities(): CapabilityType[] {
    return [...new Set(this.#getLiveCapabilityInstances().map(({ type }) => type))];
  }

  getCapabilitiesOfType<T extends CapabilityType>(type: T): CapabilityOfType<T>[] {
    return this.#getLiveCapabilityInstances()
      .filter((record) => record.type === type)
      .sort((a, b) => a.id - b.id)
      .map((record) => createCapability(type, record.providerDevice!, record.providerInstanceId, record));
  }

  getAllCapabilities(): AnyCapability[] {
    return this.getCapabilities().flatMap((type) => this.getCapabilitiesOfType(type));
  }

  getProviderDevices(): ProviderDevice[] {
    return [...new Map(this.#getLiveCapabilityInstances().map(({ providerDevice }) => [providerDevice!.id, providerDevice!])).values()];
  }

  #getOnlyCapability<T extends CapabilityType>(type: T, name?: string): CapabilityOfType<T> {
    const capabilities = this.getCapabilitiesOfType(type).filter((capability) => name === undefined || capability.name === name);
    const description = name === undefined ? type : `${type} called "${name}"`;

    if (capabilities.length > 1) {
      throw new Error(`Device ${this.id} (${this.name}) has ${capabilities.length} ${description} capabilities`);
    }

    if (capabilities.length === 0 && name !== undefined) {
      throw new Error(`Device ${this.id} (${this.name}) has no ${description} capability`);
    }

    return capabilities[0] ?? createCapability(type, null, null, null);
  }

  getConnectivityCapability(name?: string): ConnectivityCapability {
    return this.#getOnlyCapability('CONNECTIVITY', name);
  }

  getBatteryLowIndicatorCapability(name?: string): BatteryLowIndicatorCapability {
    return this.#getOnlyCapability('BATTERY_LOW_INDICATOR', name);
  }

  getBatteryLevelIndicatorCapability(name?: string): BatteryLevelIndicatorCapability {
    return this.#getOnlyCapability('BATTERY_LEVEL_INDICATOR', name);
  }

  getLockCapability(name?: string): LockCapability {
    return this.#getOnlyCapability('LOCK', name);
  }

  getLightCapability(name?: string): LightCapability {
    return this.#getOnlyCapability('LIGHT', name);
  }

  getThermostatCapability(name?: string): ThermostatCapability {
    return this.#getOnlyCapability('THERMOSTAT', name);
  }

  getMotionSensorCapability(name?: string): MotionSensorCapability {
    return this.#getOnlyCapability('MOTION_SENSOR', name);
  }

  getMotionSensorSensitivityCapability(name?: string): MotionSensorSensitivityCapability {
    return this.#getOnlyCapability('MOTION_SENSOR_SENSITIVITY', name);
  }

  getTemperatureSensorCapability(name?: string): TemperatureSensorCapability {
    return this.#getOnlyCapability('TEMPERATURE_SENSOR', name);
  }

  getHeatPumpCapability(name?: string): HeatPumpCapability {
    return this.#getOnlyCapability('HEAT_PUMP', name);
  }

  getLightSensorCapability(name?: string): LightSensorCapability {
    return this.#getOnlyCapability('LIGHT_SENSOR', name);
  }

  getHumiditySensorCapability(name?: string): HumiditySensorCapability {
    return this.#getOnlyCapability('HUMIDITY_SENSOR', name);
  }

  getSpeakerCapability(name?: string): SpeakerCapability {
    return this.#getOnlyCapability('SPEAKER', name);
  }

  getSwitchCapability(name?: string): SwitchCapability {
    return this.#getOnlyCapability('SWITCH', name);
  }

  getTelevisionCapability(name?: string): TelevisionCapability {
    return this.#getOnlyCapability('TELEVISION', name);
  }

  getMediaPlayerCapability(name?: string): MediaPlayerCapability {
    return this.#getOnlyCapability('MEDIA_PLAYER', name);
  }

  getElectricVehicleCapability(name?: string): ElectricVehicleCapability {
    return this.#getOnlyCapability('ELECTRIC_VEHICLE', name);
  }

  getBinCollectionCapability(name?: string): BinCollectionCapability {
    return this.#getOnlyCapability('BIN_COLLECTION', name);
  }

  getButtonCapability(name?: string): ButtonCapability {
    return this.#getOnlyCapability('BUTTON', name);
  }

  getDoorbellCapability(name?: string): DoorbellCapability {
    return this.#getOnlyCapability('DOORBELL', name);
  }

  getAlarmSensorCapability(name?: string): AlarmSensorCapability {
    return this.#getOnlyCapability('ALARM_SENSOR', name);
  }

  getContactSensorCapability(name?: string): ContactSensorCapability {
    return this.#getOnlyCapability('CONTACT_SENSOR', name);
  }

  getEnergyMonitorCapability(name?: string): EnergyMonitorCapability {
    return this.#getOnlyCapability('ENERGY_MONITOR', name);
  }

  getEnergyCostCapability(name?: string): EnergyCostCapability {
    return this.#getOnlyCapability('ENERGY_COST', name);
  }

  getApplianceCapability(name?: string): ApplianceCapability {
    return this.#getOnlyCapability('APPLIANCE', name);
  }

  getDishwasherCapability(name?: string): DishwasherCapability {
    return this.#getOnlyCapability('DISHWASHER', name);
  }

  getOvenCapability(name?: string): OvenCapability {
    return this.#getOnlyCapability('OVEN', name);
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

  static findById(id: string | number) {
    return this.findOne({
      where: {
        id
      }
    });
  }

  static async findByIdOrError(id: string | number) {
    const device = await this.findById(id);

    if (device === null) {
      throw new Error(`Device ${id} not found`);
    }

    return device;
  }

  static async findByCapability(capability: CapabilityType) {
    const allDevices = await this.findAll();

    return allDevices.filter(x => x.getCapabilities().includes(capability));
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
    }
  }, {
    sequelize,
    paranoid: true,
    modelName: 'device'
  });
}
