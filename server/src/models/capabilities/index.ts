import { Device } from '../';
import { ProviderThermostatCapabilityBase, ProviderElectricVehicleCapabilityBase, ProviderTelevisionCapabilityBase, ProviderMediaPlayerCapabilityBase, ProviderHeatPumpCapabilityBase, ProviderMotionSensorSensitivityCapabilityBase } from './capabilities.gen';
import { PriceSlot } from '../../helpers/prices';
import type { DHWBoostMinutes } from '../../api/types';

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
  getPlannedDHWWindow(device: Device): DHWPlannedWindow | null;
  getDHWBoostSchedule(device: Device): DHWBoostSchedule | null;
  setDHWBoostMinutes(device: Device, minutes: DHWBoostMinutes): Promise<void>;
  getLegionellaCycles(device: Device, since: Date, until: Date, limit?: number): Promise<Date[]>;
}

export type ScheduledChange = {
  timestamp: Date;
  temperature: number;
};

export interface ProviderThermostatCapability extends ProviderThermostatCapabilityBase {
  getNextScheduledChange(device: Device): Promise<ScheduledChange | null>;
  getScheduledTemperatureAtTime(device: Device, timestamp: Date): Promise<number | null>;
  setTargetTemperatureUntilNextScheduledChange(device: Device, value: number): Promise<void>;
  setTargetTemperatureUntil(device: Device, value: number, until: Date): Promise<void>;
  getWarmupRate(device: Device): Promise<number>;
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
  getNextChargeSchedule(device: Device): ScheduledCharge | null;
  setManualChargeSchedule(device: Device, schedule: ScheduleChargeRequest | null): Promise<void>;
  getPlannedChargeBlocks(device: Device): PlannedChargeBlock[];
}

export interface ProviderMotionSensorSensitivityCapability extends ProviderMotionSensorSensitivityCapabilityBase {
  // A sensitivity written but not yet confirmed by the device, or null when there
  // isn't one. Where that's tracked (and whether a provider has a pending state at
  // all) is the provider's own business - e.g. Z-Wave nodes sleep, so a write sits
  // unconfirmed until the device next checks in, whereas mains-powered devices
  // confirm synchronously and never report one.
  getPendingSensitivity(device: Device): number | null;
}

export interface TelevisionSource {
  label: string;
  kind: 'channel' | 'guide';
}

export interface ProviderTelevisionCapability extends ProviderTelevisionCapabilityBase {
  getAvailableSources(device: Device): TelevisionSource[];
}

export type PlaybackAction = 'pause' | 'resume' | 'stop' | 'next';

export type MediaType = 'track' | 'artist' | 'album' | 'playlist';

export interface MediaSearchResult {
  name: string;
  artists: string[];
  uri: string;
}

export interface ProviderMediaPlayerCapability extends ProviderMediaPlayerCapabilityBase {
  playMedia(device: Device, uri: string): Promise<void>;
  controlPlayback(device: Device, action: PlaybackAction): Promise<void>;
  // The first is used when no account is asked for.
  getAccounts(device: Device): string[];
  searchMedia(device: Device, query: string, type: MediaType, account: string | null, signal?: AbortSignal): Promise<MediaSearchResult | null>;
}

export type SpeakerSound = 'beeps' | 'siren' | 'doorbell';

// voice is a text-to-speech voice name, e.g. de_DE-kerstin-medium; providers without voices ignore it.
export type Announcement = { text: string; voice?: string } | { sound: SpeakerSound };

export type ProviderSpeakerCapability = {
  emitSound(device: Device, announcements: Announcement[]): Promise<void>;
}

export type ProviderEnergyCostCapability = {
  getForecastSlots(device: Device, since: Date, until: Date): Promise<PriceSlot[]>;
}

export interface DishwasherScheduledRun {
  start: Date;
  end: Date;
  finishBy: Date;
}

export type ProviderDishwasherCapability = {
  getScheduledRun(device: Device): DishwasherScheduledRun | null;
  scheduleToFinishBy(device: Device, finishBy: Date): Promise<DishwasherScheduledRun>;
}
