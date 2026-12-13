import type { ProviderDevice } from '../provider-device';
import type { CapabilityInstance } from '../capability-instance';
import { ProviderThermostatCapabilityBase, ProviderElectricVehicleCapabilityBase, ProviderTelevisionCapabilityBase, ProviderMediaPlayerCapabilityBase, ProviderHeatPumpCapabilityBase, ProviderMotionSensorSensitivityCapabilityBase } from './capabilities.gen';
import { PriceSlot } from '../../helpers/prices';

export { LightCapability } from './light';
export { LockCapability } from './lock';
export { MotionSensorSensitivityCapability } from './motion-sensor-sensitivity';
export { SpeakerCapability } from './speaker';
export { ThermostatCapability } from './thermostat';
export { ElectricVehicleCapability } from './electric-vehicle';
export { HeatPumpCapability } from './heat-pump';
export { TelevisionCapability } from './television';
export { MediaPlayerCapability } from './media-player';
export { BinCollectionCapability } from './bin-collection';
export { EnergyCostCapability } from './energy-cost';
export { ApplianceCapability } from './appliance';
export { DishwasherCapability } from './dishwasher';
export * from './capabilities.gen';
export { BaseCapability } from './base';

import { LightCapability } from './light';
import { LockCapability } from './lock';
import { MotionSensorSensitivityCapability } from './motion-sensor-sensitivity';
import { SpeakerCapability } from './speaker';
import { ThermostatCapability } from './thermostat';
import { ElectricVehicleCapability } from './electric-vehicle';
import { HeatPumpCapability } from './heat-pump';
import { TelevisionCapability } from './television';
import { MediaPlayerCapability } from './media-player';
import { BinCollectionCapability } from './bin-collection';
import { EnergyCostCapability } from './energy-cost';
import { ApplianceCapability } from './appliance';
import { DishwasherCapability } from './dishwasher';
import {
  CapabilityType,
  BatteryLevelIndicatorCapability,
  BatteryLowIndicatorCapability,
  HumiditySensorCapability,
  LightSensorCapability,
  MotionSensorCapability,
  SwitchCapability,
  TemperatureSensorCapability,
  CameraCapability,
  ButtonCapability,
  DoorbellCapability,
  AlarmSensorCapability,
  ContactSensorCapability,
  ConnectivityCapability,
  EnergyMonitorCapability,
  OvenCapability
} from './capabilities.gen';

const capabilityClasses = {
  BATTERY_LEVEL_INDICATOR: BatteryLevelIndicatorCapability,
  BATTERY_LOW_INDICATOR: BatteryLowIndicatorCapability,
  HEAT_PUMP: HeatPumpCapability,
  HUMIDITY_SENSOR: HumiditySensorCapability,
  LIGHT_SENSOR: LightSensorCapability,
  LIGHT: LightCapability,
  LOCK: LockCapability,
  MOTION_SENSOR: MotionSensorCapability,
  MOTION_SENSOR_SENSITIVITY: MotionSensorSensitivityCapability,
  SWITCH: SwitchCapability,
  TEMPERATURE_SENSOR: TemperatureSensorCapability,
  THERMOSTAT: ThermostatCapability,
  SPEAKER: SpeakerCapability,
  TELEVISION: TelevisionCapability,
  MEDIA_PLAYER: MediaPlayerCapability,
  CAMERA: CameraCapability,
  ELECTRIC_VEHICLE: ElectricVehicleCapability,
  BIN_COLLECTION: BinCollectionCapability,
  BUTTON: ButtonCapability,
  DOORBELL: DoorbellCapability,
  ALARM_SENSOR: AlarmSensorCapability,
  CONTACT_SENSOR: ContactSensorCapability,
  CONNECTIVITY: ConnectivityCapability,
  ENERGY_MONITOR: EnergyMonitorCapability,
  ENERGY_COST: EnergyCostCapability,
  APPLIANCE: ApplianceCapability,
  DISHWASHER: DishwasherCapability,
  OVEN: OvenCapability
} satisfies Record<CapabilityType, unknown>;

export type CapabilityOfType<T extends CapabilityType> = InstanceType<(typeof capabilityClasses)[T]>;

export type AnyCapability = CapabilityOfType<CapabilityType>;

export function createCapability<T extends CapabilityType>(type: T, providerDevice: ProviderDevice | null, providerInstanceId: string | null, record: CapabilityInstance | null): CapabilityOfType<T> {
  return new capabilityClasses[type](providerDevice, providerInstanceId, record) as CapabilityOfType<T>;
}


export type DHWTargetReason = 'STANDARD' | 'PLUNGE' | 'LEGIONELLA';

export interface DHWPlannedWindow {
  start: string;
  end: string;
  targetTemp: number;
  reason: DHWTargetReason;
}

export interface ProviderHeatPumpCapability extends ProviderHeatPumpCapabilityBase {
  getPlannedDHWWindow(device: ProviderDevice): DHWPlannedWindow | null;
  getLegionellaCycles(device: ProviderDevice, since: Date, until: Date, limit?: number): Promise<Date[]>;
}

export type ScheduledChange = {
  timestamp: Date;
  temperature: number;
};

export interface ProviderThermostatCapability extends ProviderThermostatCapabilityBase {
  getNextScheduledChange(device: ProviderDevice): Promise<ScheduledChange | null>;
  getScheduledTemperatureAtTime(device: ProviderDevice, timestamp: Date): Promise<number | null>;
  setTargetTemperatureUntilNextScheduledChange(device: ProviderDevice, value: number): Promise<void>;
  setTargetTemperatureUntil(device: ProviderDevice, value: number, until: Date): Promise<void>;
  getWarmupRate(device: ProviderDevice): Promise<number>;
}

export interface ScheduleChargeRequest {
  targetPercentage: number;
  targetTime: string;
}

export interface ScheduledCharge extends ScheduleChargeRequest {
  // When the deadline starts being planned for: charge_deadline_engage_days before targetTime.
  startsAt: string;
}

// Which pass of the charge planner booked a slot: the opportunistic fill toward
// default_charge_limit, an engaged deadline's top-up, or a negative-price top-up.
export type ChargeType = 'BAU' | 'DEADLINE' | 'PLUNGE';

export interface PlannedChargeBlock {
  start: string;
  end: string;
  type: ChargeType;
}

export interface ProviderElectricVehicleCapability extends ProviderElectricVehicleCapabilityBase {
  getNextChargeSchedule(device: ProviderDevice): ScheduledCharge | null;
  setManualChargeSchedule(device: ProviderDevice, schedule: ScheduleChargeRequest | null): Promise<void>;
  getPlannedChargeBlocks(device: ProviderDevice): PlannedChargeBlock[];
}

export interface ProviderMotionSensorSensitivityCapability extends ProviderMotionSensorSensitivityCapabilityBase {
  // A sensitivity written but not yet confirmed by the device, or null when there
  // isn't one. Where that's tracked (and whether a provider has a pending state at
  // all) is the provider's own business - e.g. Z-Wave nodes sleep, so a write sits
  // unconfirmed until the device next checks in, whereas mains-powered devices
  // confirm synchronously and never report one.
  getPendingSensitivity(device: ProviderDevice): number | null;
}

export interface TelevisionSource {
  label: string;
  kind: 'channel' | 'guide';
}

export interface ProviderTelevisionCapability extends ProviderTelevisionCapabilityBase {
  getAvailableSources(device: ProviderDevice): TelevisionSource[];
}

export type PlaybackAction = 'pause' | 'resume' | 'stop' | 'next';

export type MediaType = 'track' | 'artist' | 'album' | 'playlist';

export interface MediaSearchResult {
  name: string;
  artists: string[];
  uri: string;
}

export interface ProviderMediaPlayerCapability extends ProviderMediaPlayerCapabilityBase {
  playMedia(device: ProviderDevice, uri: string): Promise<void>;
  controlPlayback(device: ProviderDevice, action: PlaybackAction): Promise<void>;
  // The first is used when no account is asked for.
  getAccounts(device: ProviderDevice): string[];
  searchMedia(device: ProviderDevice, query: string, type: MediaType, account: string | null, signal?: AbortSignal): Promise<MediaSearchResult | null>;
}

export type SpeakerSound = 'beeps' | 'siren' | 'doorbell';

// voice is a text-to-speech voice name, e.g. de_DE-kerstin-medium; providers without voices ignore it.
export type Announcement = { text: string; voice?: string } | { sound: SpeakerSound };

export type ProviderSpeakerCapability = {
  emitSound(device: ProviderDevice, announcements: Announcement[]): Promise<void>;
}

export type ProviderEnergyCostCapability = {
  getForecastSlots(device: ProviderDevice, since: Date, until: Date): Promise<PriceSlot[]>;
}

export interface DishwasherScheduledRun {
  start: Date;
  end: Date;
  finishBy: Date;
}

export type ProviderDishwasherCapability = {
  getScheduledRun(device: ProviderDevice): DishwasherScheduledRun | null;
  scheduleToFinishBy(device: ProviderDevice, finishBy: Date): Promise<DishwasherScheduledRun>;
}
