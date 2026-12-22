import type { ProviderDevice } from '../provider-device';
import type { CapabilityInstance } from '../capability-instance';
import { ProviderThermostatCapabilityBase, ProviderElectricVehicleCapabilityBase, ProviderTelevisionCapabilityBase, ProviderMediaPlayerCapabilityBase, ProviderHeatPumpCapabilityBase, ProviderMotionSensorSensitivityCapabilityBase } from './capabilities.gen';
import { PriceSlot } from '../../helpers/prices';
import type { DHWBoostMinutes } from '../../api/types';

export { LightInstance } from './light';
export { LockInstance } from './lock';
export { MotionSensorSensitivityInstance } from './motion-sensor-sensitivity';
export { SpeakerInstance } from './speaker';
export { CameraInstance } from './camera';
export { ThermostatInstance } from './thermostat';
export { ElectricVehicleInstance } from './electric-vehicle';
export { HeatPumpInstance } from './heat-pump';
export { TelevisionInstance } from './television';
export { MediaPlayerInstance } from './media-player';
export { BinCollectionInstance } from './bin-collection';
export { EnergyCostInstance } from './energy-cost';
export { ApplianceInstance } from './appliance';
export { DishwasherInstance } from './dishwasher';
export * from './capabilities.gen';
export { BaseCapabilityInstance } from './base';

import { LightInstance } from './light';
import { LockInstance } from './lock';
import { MotionSensorSensitivityInstance } from './motion-sensor-sensitivity';
import { SpeakerInstance } from './speaker';
import { CameraInstance } from './camera';
import { ThermostatInstance } from './thermostat';
import { ElectricVehicleInstance } from './electric-vehicle';
import { HeatPumpInstance } from './heat-pump';
import { TelevisionInstance } from './television';
import { MediaPlayerInstance } from './media-player';
import { BinCollectionInstance } from './bin-collection';
import { EnergyCostInstance } from './energy-cost';
import { ApplianceInstance } from './appliance';
import { DishwasherInstance } from './dishwasher';
import {
  CapabilityType,
  BatteryLevelIndicatorInstance,
  BatteryLowIndicatorInstance,
  HumiditySensorInstance,
  LightSensorInstance,
  MotionSensorInstance,
  SwitchInstance,
  TemperatureSensorInstance,
  ButtonInstance,
  DoorbellInstance,
  AlarmSensorInstance,
  ContactSensorInstance,
  ConnectivityInstance,
  EnergyMonitorInstance,
  OvenInstance,
  UninterruptiblePowerSupplyInstance
} from './capabilities.gen';

const capabilityInstanceClasses = {
  BATTERY_LEVEL_INDICATOR: BatteryLevelIndicatorInstance,
  BATTERY_LOW_INDICATOR: BatteryLowIndicatorInstance,
  HEAT_PUMP: HeatPumpInstance,
  HUMIDITY_SENSOR: HumiditySensorInstance,
  LIGHT_SENSOR: LightSensorInstance,
  LIGHT: LightInstance,
  LOCK: LockInstance,
  MOTION_SENSOR: MotionSensorInstance,
  MOTION_SENSOR_SENSITIVITY: MotionSensorSensitivityInstance,
  SWITCH: SwitchInstance,
  TEMPERATURE_SENSOR: TemperatureSensorInstance,
  THERMOSTAT: ThermostatInstance,
  SPEAKER: SpeakerInstance,
  TELEVISION: TelevisionInstance,
  MEDIA_PLAYER: MediaPlayerInstance,
  CAMERA: CameraInstance,
  ELECTRIC_VEHICLE: ElectricVehicleInstance,
  BIN_COLLECTION: BinCollectionInstance,
  BUTTON: ButtonInstance,
  DOORBELL: DoorbellInstance,
  ALARM_SENSOR: AlarmSensorInstance,
  CONTACT_SENSOR: ContactSensorInstance,
  CONNECTIVITY: ConnectivityInstance,
  ENERGY_MONITOR: EnergyMonitorInstance,
  ENERGY_COST: EnergyCostInstance,
  APPLIANCE: ApplianceInstance,
  DISHWASHER: DishwasherInstance,
  OVEN: OvenInstance,
  UNINTERRUPTIBLE_POWER_SUPPLY: UninterruptiblePowerSupplyInstance
} satisfies Record<CapabilityType, unknown>;

export type CapabilityInstanceOfType<T extends CapabilityType> = InstanceType<(typeof capabilityInstanceClasses)[T]>;

export type AnyCapabilityInstance = CapabilityInstanceOfType<CapabilityType>;

export function createCapabilityInstance<T extends CapabilityType>(type: T, providerDevice: ProviderDevice | null, providerInstanceId: string | null, record: CapabilityInstance | null): CapabilityInstanceOfType<T> {
  return new capabilityInstanceClasses[type](providerDevice, providerInstanceId, record) as CapabilityInstanceOfType<T>;
}

export type DHWTargetReason = 'STANDARD' | 'PLUNGE' | 'LEGIONELLA';

export interface DHWPlannedWindow {
  start: string;
  end: string;
  targetTemp: number;
  reason: DHWTargetReason;
}

export interface DHWBoostSchedule {
  minutes: Exclude<DHWBoostMinutes, 0>;
  endsAt: Date;
}

export interface ProviderHeatPumpCapability extends ProviderHeatPumpCapabilityBase {
  getPlannedDHWWindow(providerDevice: ProviderDevice): DHWPlannedWindow | null;
  getDHWBoostSchedule(providerDevice: ProviderDevice): DHWBoostSchedule | null;
  setDHWBoostMinutes(providerDevice: ProviderDevice, minutes: DHWBoostMinutes): Promise<void>;
  getLegionellaCycles(providerDevice: ProviderDevice, since: Date, until: Date, limit?: number): Promise<Date[]>;
}

export type ScheduledChange = {
  timestamp: Date;
  temperature: number;
};

export interface ProviderThermostatCapability extends ProviderThermostatCapabilityBase {
  getNextScheduledChange(providerDevice: ProviderDevice): Promise<ScheduledChange | null>;
  getScheduledTemperatureAtTime(providerDevice: ProviderDevice, timestamp: Date): Promise<number | null>;
  setTargetTemperatureUntilNextScheduledChange(providerDevice: ProviderDevice, value: number): Promise<void>;
  setTargetTemperatureUntil(providerDevice: ProviderDevice, value: number, until: Date): Promise<void>;
  getWarmupRate(providerDevice: ProviderDevice): Promise<number>;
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
  getNextChargeSchedule(providerDevice: ProviderDevice): ScheduledCharge | null;
  setManualChargeSchedule(providerDevice: ProviderDevice, schedule: ScheduleChargeRequest | null): Promise<void>;
  getPlannedChargeBlocks(providerDevice: ProviderDevice): PlannedChargeBlock[];
}

export interface ProviderMotionSensorSensitivityCapability extends ProviderMotionSensorSensitivityCapabilityBase {
  // A sensitivity written but not yet confirmed by the device, or null when there
  // isn't one. Where that's tracked (and whether a provider has a pending state at
  // all) is the provider's own business - e.g. Z-Wave nodes sleep, so a write sits
  // unconfirmed until the device next checks in, whereas mains-powered devices
  // confirm synchronously and never report one.
  getPendingSensitivity(providerDevice: ProviderDevice): number | null;
}

export interface TelevisionSource {
  label: string;
  kind: 'channel' | 'guide';
}

export interface ProviderTelevisionCapability extends ProviderTelevisionCapabilityBase {
  getAvailableSources(providerDevice: ProviderDevice): TelevisionSource[];
}

export type PlaybackAction = 'pause' | 'resume' | 'stop' | 'next';

export type MediaType = 'track' | 'artist' | 'album' | 'playlist';

export interface MediaSearchResult {
  name: string;
  artists: string[];
  uri: string;
}

export interface ProviderMediaPlayerCapability extends ProviderMediaPlayerCapabilityBase {
  playMedia(providerDevice: ProviderDevice, uri: string): Promise<void>;
  controlPlayback(providerDevice: ProviderDevice, action: PlaybackAction): Promise<void>;
  // The first is used when no account is asked for.
  getAccounts(providerDevice: ProviderDevice): string[];
  searchMedia(providerDevice: ProviderDevice, query: string, type: MediaType, account: string | null, signal?: AbortSignal): Promise<MediaSearchResult | null>;
}

export type SpeakerSound = 'beeps' | 'siren' | 'doorbell';

// voice is a text-to-speech voice name, e.g. de_DE-kerstin-medium; providers without voices ignore it.
export type Announcement = { text: string; voice?: string } | { sound: SpeakerSound };

export type ProviderSpeakerCapability = {
  emitSound(providerDevice: ProviderDevice, announcements: Announcement[]): Promise<void>;
}

export type ProviderCameraCapability = {
  getSnapshot(providerDevice: ProviderDevice): Promise<Buffer>;
}

export type ProviderEnergyCostCapability = {
  getForecastSlots(providerDevice: ProviderDevice, since: Date, until: Date): Promise<PriceSlot[]>;
}

export interface DishwasherScheduledRun {
  start: Date;
  end: Date;
  finishBy: Date;
}

export type ProviderDishwasherCapability = {
  getScheduledRun(providerDevice: ProviderDevice): DishwasherScheduledRun | null;
  scheduleToFinishBy(providerDevice: ProviderDevice, finishBy: Date): Promise<DishwasherScheduledRun>;
}
