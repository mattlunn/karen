import type { IconName } from '@fortawesome/fontawesome-svg-core';

export interface ApiErrorResponse {
  error: string;
}

// The DHW block the cost-aware scheduler will run next. `reason` is why its
// `targetTemp` was chosen: PLUNGE on negative prices, LEGIONELLA when a
// pasteurising run is overdue, else STANDARD.
export interface DhwPlannedRunApiResponse {
  start: string;
  end: string;
  targetTemp: number;
  reason: 'STANDARD' | 'PLUNGE' | 'LEGIONELLA';
}

// Device API response - current status values with timestamps.
// State responses always carry an envelope (anchored to device.createdAt when
// no observation has happened yet) but `value` is null until first observation.
export type CapabilityInstanceApiResponseBase = {
  type: 'LIGHT';
  brightness: NumericStateApiResponse;
  isOn: BooleanStateApiResponse;
} | {
  type: 'THERMOSTAT';
  targetTemperature: NumericStateApiResponse;
  power: NumericStateApiResponse;
  isHeating: BooleanStateApiResponse;
  isPassive: BooleanStateApiResponse;
} | {
  type: 'HUMIDITY_SENSOR';
  humidity: NumericStateApiResponse;
} | {
  type: 'TEMPERATURE_SENSOR';
  currentTemperature: NumericStateApiResponse;
} | {
  type: 'LIGHT_SENSOR';
  illuminance: NumericStateApiResponse;
} | {
  type: 'MOTION_SENSOR';
  hasMotion: BooleanStateApiResponse;
} | {
  type: 'MOTION_SENSOR_SENSITIVITY';
  sensitivity: NumericStateApiResponse;
  pendingSensitivity: number | null;
} | {
  type: 'HEAT_PUMP';
  mode: EnumStateApiResponse;
  compressorModulation: NumericStateApiResponse;
  dhwTemperature: NumericStateApiResponse;
  dhwBoost: BooleanStateApiResponse;
  dhwBoostSchedule: DHWBoostScheduleApiResponse | null;
  dhwMaxChargeTime: NumericStateApiResponse;
  lastLegionellaCycle: string | null;
  plannedDhwRun: DhwPlannedRunApiResponse | null;
  outsideTemperature: NumericStateApiResponse;
  actualFlowTemperature: NumericStateApiResponse;
  returnTemperature: NumericStateApiResponse;
  systemPressure: NumericStateApiResponse;
  dayPower: NumericStateApiResponse;
  dayYield: NumericStateApiResponse;
  dayCoP: NumericStateApiResponse;
} | {
  type: 'CAMERA';
  snapshotUrl: EnumEventApiResponse;
} | {
  type: 'LOCK';
  isLocked: BooleanStateApiResponse;
} | {
  type: 'SPEAKER';
} | {
  type: 'BUTTON';
  lastPressed: BooleanEventApiResponse | null;
  pressesToday: number;
  totalPresses: number;
} | {
  type: 'SWITCH';
  isOn: BooleanStateApiResponse;
} | {
  type: 'TELEVISION';
  volume: NumericStateApiResponse;
  isMuted: BooleanStateApiResponse;
  availableSources: TelevisionSourceApiResponse[];
} | {
  type: 'MEDIA_PLAYER';
  volume: NumericStateApiResponse;
  isPlaying: BooleanStateApiResponse;
} | {
  type: 'BATTERY_LEVEL_INDICATOR';
  batteryPercentage: NumericStateApiResponse;
} | {
  type: 'BATTERY_LOW_INDICATOR';
  isLow: BooleanStateApiResponse;
} | {
  type: 'ELECTRIC_VEHICLE';
  chargePercentage: NumericStateApiResponse;
  isCharging: BooleanStateApiResponse;
  isCableConnected: BooleanStateApiResponse;
  isAtHome: BooleanStateApiResponse;
  isPreheating: BooleanStateApiResponse;
  isPrecooling: BooleanStateApiResponse;
  odometer: NumericStateApiResponse;
  chargeSchedule: { targetPercentage: number; targetTime: string; startsAt: string } | null;
  pencePerMile: number | null;
  pencePerMileSince: string;
} | {
  type: 'ALARM_SENSOR';
  isTriggered: BooleanStateApiResponse;
  lastTriggered: { start: string; end: string | null; durationSeconds: number | null } | null;
} | {
  type: 'CONTACT_SENSOR';
  isOpen: BooleanStateApiResponse;
} | {
  type: 'BIN_COLLECTION';
  color: string;
  rrule: string;
  until: string;
  exdates: string[];
  overrides: Array<{ originalDate: string; newDate: string }>;
  nextCollection: { date: string; isOverride: boolean } | null;
} | {
  type: 'CONNECTIVITY';
  isConnected: BooleanStateApiResponse;
} | {
  type: 'UNINTERRUPTIBLE_POWER_SUPPLY';
  isOnBattery: BooleanStateApiResponse;
  runtimeRemainingMinutes: NumericStateApiResponse;
  needsBatteryReplacement: BooleanStateApiResponse;
} | {
  type: 'ENERGY_MONITOR';
  currentPower: NumericStateApiResponse;
  dayEnergy: NumericStateApiResponse;
  dayCost: NumericStateApiResponse;
  avgUnitPrice: number | null;
  avgUnitPriceSince: string;
} | {
  type: 'ENERGY_COST';
  standingCharge: NumericStateApiResponse;
} | {
  type: 'APPLIANCE';
  isRunning: BooleanStateApiResponse;
  runsPerWeek: number;
  tabletsRemaining: number | null;
} | {
  type: 'DISHWASHER';
  scheduledRun: DishwasherScheduledRunApiResponse | null;
  isRinseAidLow: BooleanStateApiResponse;
  isSaltLow: BooleanStateApiResponse;
} | {
  type: 'OVEN';
  isOn: BooleanStateApiResponse;
  targetTemperature: NumericStateApiResponse;
  currentTemperature: NumericStateApiResponse;
};

export type CapabilityInstanceMeta = {
  capabilityInstanceId: number;
  providerDeviceId: number;
  provider: string;
  providerInstanceName: string | null;
};

// Intersecting distributes over the union, so narrowing on `type` still works.
export type CapabilityInstanceApiResponse = CapabilityInstanceApiResponseBase & CapabilityInstanceMeta;

export type CapabilityInstanceResponse<T extends CapabilityInstanceApiResponse['type']> = Extract<CapabilityInstanceApiResponse, { type: T }>;

// Current-state envelopes (live device data). `value` is null until the
// integration reports an observation; envelope timestamps are still present
// (anchored to device.createdAt when no observation exists).
export type BooleanStateApiResponse = {
  start: string;
  end: string | null;
  lastReported: string;
  value: boolean | null;
  isComputed: boolean;
};

export type NumericStateApiResponse = {
  start: string;
  end: string | null;
  lastReported: string;
  value: number | null;
  isComputed: boolean;
};

export type EnumStateApiResponse = {
  start: string;
  end: string | null;
  lastReported: string;
  value: string | null;
  isComputed: boolean;
};

export type TelevisionSourceApiResponse = {
  label: string;
  kind: 'channel' | 'guide';
};

// History API response types (real DB rows; `value` is never null).
export type BooleanEventApiResponse = {
  start: string;
  end: string | null;
  lastReported: string;
  value: boolean;
};

export type NumericEventApiResponse = {
  start: string;
  end: string | null;
  lastReported: string;
  value: number;
};

export type EnumEventApiResponse = {
  start: string;
  end: string | null;
  lastReported: string;
  value: string;
};

export type HistoryDetailsApiResponse<T> = {
  since: string;
  until: string;
  history: T[];
};

export type DeviceApiResponse = {
  device: RestDeviceResponse;
};

// History API response types
export type HistoryLineApiResponse = {
  data: HistoryDetailsApiResponse<NumericEventApiResponse>;
  label: string;
  yAxisID?: string;
  borderDash?: number[];
  period?: 'day' | 'month';
  filled?: boolean;
  // A computed catch-all (whole-house total minus everything individually
  // metered), drawn with a diagonal hatch so it reads as different in kind.
  role?: 'residual';
};

export type HistoryModeDetailApiResponse = {
  value: string | true;
  label: string;
  fillColor?: string;
};

export type HistoryModesApiResponse = {
  data: HistoryDetailsApiResponse<EnumEventApiResponse | BooleanEventApiResponse>;
  details: HistoryModeDetailApiResponse[];
};

export type HistoryBarApiResponse = {
  data: HistoryDetailsApiResponse<NumericEventApiResponse>;
  label: string;
  yAxisID?: string;
  period: 'day' | 'month';
  role?: 'residual';
};

export type HistoryMarkerApiResponse = {
  at: string;
  label?: string;
  color: string;
};

export type HistoryApiResponse = {
  lines: HistoryLineApiResponse[];
  modes?: HistoryModesApiResponse[];
  bars?: HistoryBarApiResponse[];
  markers?: HistoryMarkerApiResponse[];
};

export type LogSeverity = 'info' | 'notice' | 'warning' | 'critical';
export type LogAudience = 'admins' | 'all' | 'absent' | 'user';

// Device Timeline API response types (/api/device/:id/timeline)
export type TimelineCapability = 'LIGHT' | 'MOTION_SENSOR' | 'BUTTON' | 'CONNECTIVITY' | 'CONTACT_SENSOR' | 'LOCK' | 'DOORBELL' | 'SWITCH' | 'APPLIANCE' | 'ELECTRIC_VEHICLE' | 'HEAT_PUMP';

export type CapabilityTimelineEventPayload = {
  type: 'light-on' | 'light-off' | 'motion-end' | 'button-press' | 'connectivity-online' | 'connectivity-offline' | 'switch-on' | 'appliance-started' | 'preheating-started' | 'precooling-started' | 'lock-locked' | 'lock-unlocked';
  timestamp: string;
} | {
  type: 'heatpump-mode';
  timestamp: string;
  value: string;
} | {
  type: 'motion-start';
  timestamp: string;
  recordingId: number | null;
} | {
  type: 'doorbell-ring';
  timestamp: string;
  eventId: number;
} | {
  type: 'contact-opened';
  timestamp: string;
  durationSeconds: number | null;
} | {
  type: 'switch-off' | 'appliance-finished' | 'preheating-stopped' | 'precooling-stopped';
  timestamp: string;
  durationSeconds: number;
};

export type CapabilityTimelineEventApiResponse = CapabilityTimelineEventPayload & {
  capability: TimelineCapability;
  capabilityInstanceId: number;
};

export type LogTimelineEventApiResponse = {
  type: 'log';
  timestamp: string;
  severity: LogSeverity;
  message: string;
  audience: LogAudience;
  userHandle: string | null;
};

export type DeviceTimelineEventApiResponse = CapabilityTimelineEventApiResponse | LogTimelineEventApiResponse;

export type DeviceTimelineApiResponse = {
  since: string;
  until: string;
  events: DeviceTimelineEventApiResponse[];
};

// /api/timeline endpoint
export type HouseTimelineEventApiResponse = {
  type: 'alarm-armed';
  timestamp: string;
  mode: 'NIGHT' | 'AWAY';
} | {
  type: 'alarm-disarmed' | 'alarm-activated';
  timestamp: string;
} | {
  type: 'arrival' | 'departure';
  timestamp: string;
  userHandle: string;
};

export type TimelineDevice = {
  id: number;
  name: string;
};

export type TimelineEventApiResponse = (DeviceTimelineEventApiResponse | HouseTimelineEventApiResponse) & {
  devices: TimelineDevice[];
};

export type TimelineApiResponse = {
  since: string;
  until: string;
  events: TimelineEventApiResponse[];
};

// Common types
export type AlarmMode = 'OFF' | 'AWAY' | 'NIGHT';
export type UserStatus = 'HOME' | 'AWAY';
export type CentralHeatingMode = 'ON' | 'OFF' | 'SETBACK';
export type DHWHeatingMode = 'OFF' | 'AUTO';
export type DHWBoostMinutes = 0 | 30 | 60 | 90;

export interface DHWBoostScheduleApiResponse {
  minutes: Exclude<DHWBoostMinutes, 0>;
  endsAt: string;
}

export interface DHWStatus {
  mode: DHWHeatingMode;
  isBoosting: boolean;
  boostSchedule: DHWBoostScheduleApiResponse | null;
}

// /api/devices endpoint
export type DeviceIcon = Extract<IconName, 'star' | 'tree' | 'fire'>;

export interface ProviderDeviceApiResponse {
  id: number;
  provider: string;
  providerId: string;
  manufacturer: string;
  model: string;
}

export interface RestDeviceResponse {
  id: number;
  name: string;
  roomId: number | null;
  icon: DeviceIcon | null;
  lastSeen: string;
  providerDevices: ProviderDeviceApiResponse[];
  capabilityInstances: CapabilityInstanceApiResponse[];
}

export interface BrokenDeviceResponse {
  id: number;
  name: string;
  providerDevices: ProviderDeviceApiResponse[];
}

export interface UnplacedCapabilityInstanceApiResponse {
  capabilityInstanceId: number;
  type: string;
  providerInstanceId: string | null;
  providerInstanceName: string | null;
  providerDevice: ProviderDeviceApiResponse;
}

export interface DevicesApiResponse {
  devices: RestDeviceResponse[];
  brokenDevices: BrokenDeviceResponse[];
  unplacedCapabilityInstances: UnplacedCapabilityInstanceApiResponse[];
}

// /api/device/:id/light endpoint
export interface LightUpdateRequest {
  isOn?: boolean;
  brightness?: number;
}

// /api/device/:id/lock endpoint
export interface LockUpdateRequest {
  isLocked: boolean;
}

// /api/device/:id/motion-sensor endpoint
export interface MotionSensorUpdateRequest {
  sensitivity: number;
}

// /api/device/:id/thermostat endpoint
export interface ThermostatUpdateRequest {
  targetTemperature: number;
}

// /api/device/:id/vehicle endpoint
export interface VehicleUpdateRequest {
  manualChargeSchedule?: { targetPercentage: number; targetTime: string } | null;
  isPreheating?: boolean;
  isPrecooling?: boolean;
}

// /api/device/:id/switch endpoint
export interface SwitchUpdateRequest {
  isOn: boolean;
}

// /api/device/:id/television endpoint
export interface TelevisionUpdateRequest {
  volume?: number;
  isMuted?: boolean;
  source?: string;
}

// /api/device/:id/appliance endpoint
export interface ApplianceUpdateRequest {
  tabletsRemaining: number;
}

export interface DishwasherScheduledRunApiResponse {
  start: string;
  end: string;
  finishBy: string;
}

// /api/security endpoint
export interface AlarmStatusResponse {
  alarmMode: AlarmMode;
  start: string | null;
  activations: Array<{
    id: number;
    startedAt: string;
    suppressFurtherAlertsUntil: string;
    triggeringDevice: { id: number; name: string };
  }>;
}

export interface AlarmUpdateRequest {
  alarmMode: AlarmMode;
}

// /api/security/silencing-windows endpoint
export interface SilencingWindowOccurrenceApiResponse {
  name: string;
  status: 'SCHEDULED' | 'RESCHEDULED' | 'CANCELLED';
  scheduledStart: string;
  scheduledEnd: string;
  start: string | null;
  end: string | null;
}

export interface SilencingWindowsApiResponse {
  // In time order, through to the first occurrence that isn't cancelled.
  upcoming: SilencingWindowOccurrenceApiResponse[];
}

// /api/heating endpoint
export interface HeatingUpdateRequest {
  centralHeating?: CentralHeatingMode;
  dhw?: DHWHeatingMode;
  dhwBoostMinutes?: DHWBoostMinutes;
}

export interface HeatingStatusResponse {
  centralHeating: CentralHeatingMode | null;
  dhwStatus: DHWStatus;
  preWarmStartTime: string | null;
}

// /api/users endpoint
export type UsersApiResponse = UserResponse[];

// /api/users/:id endpoint
export interface UserUpdateRequest {
  status?: UserStatus;
  eta?: number;
}

export type UserResponse = {
  id: string;
  avatar: string;
} & ({
  status: 'HOME',
  since: number,
  until: null
} | {
  status: 'AWAY',
  since: null,
  until: number | null
});

// /api/insights/heating endpoint
export interface HeatingInsightsApiResponse {
  lines: (HistoryLineApiResponse & { deviceName: string })[];
  modes: HistoryModesApiResponse[];
  temperatures: (HistoryLineApiResponse & { deviceName: string })[];
  temperatureDeltas: (HistoryLineApiResponse & { deviceName: string })[];
  temperatureDeltaSwitchOnThreshold: number | null;
  heatPump: { id: number; name: string };
}

// /api/insights/energy/power endpoint - one non-stacked instantaneous-power
// line per ENERGY_MONITOR device (the whole-house meter included as-is), plus
// the unit rate as a filled line on its own 'yRate' axis, and the highest rate
// across the whole days the window touches.
export type EnergyPowerInsightsApiResponse = {
  series: HistoryLineApiResponse[];
  wholeDaysMaxUnitRate: number | null;
};

// /api/insights/energy/device-cost-daily and /api/insights/energy/device-energy-daily
// endpoints - per-day cost (£) or energy (kWh) of each sub-metered device (all
// LIGHT-capable devices summed into one "Lights" entry) as a stacked bar
// breakdown, topped by a hatched "Other" residual (role: 'residual') = the
// whole-house meter's daily total minus everything individually metered, so the
// stack sums to the true house total.
export type EnergyDeviceDailyBreakdownApiResponse = {
  series: HistoryLineApiResponse[];
};

// /api/insights/energy/device-unit-rate-daily endpoint - effective p/kWh per
// day (day cost / day energy) as one line per sub-metered entity ("Lights"
// rolled up), plus a dashed "Total" reference line for the whole house. No
// residual line.
export type EnergyDeviceUnitRateDailyApiResponse = {
  lines: HistoryLineApiResponse[];
};

export type EnergyPeriodTotalsApiResponse = {
  energyKwh: number;
  costPence: number;
  unitRate: number | null;
};

// /api/insights/energy/device-summary endpoint - per sub-metered entity
// ("Lights" rolled up) totals since the current tariff started and over the
// last month, followed by the "Other" residual and the whole-house "Total".
export type EnergyDeviceSummaryApiResponse = {
  thisTariffSince: string;
  rows: {
    label: string;
    deviceId: number | null;
    role?: 'residual' | 'total';
    thisTariff: EnergyPeriodTotalsApiResponse;
    lastMonth: EnergyPeriodTotalsApiResponse;
  }[];
};

// /api/insights/security endpoint
export interface SecurityInsightsApiResponse {
  motionByDeviceHour: Array<{
    deviceId: number;
    capabilityInstanceId: number;
    // Always 24 entries, one motion count per hour of day (0-23).
    countByHour: number[];
    // Independent of the selected range - the device's last motion detection full-stop.
    lastMotion: string | null;
  }>;
}

export interface DeviceUpdateEvent {
  type: 'device_update';
  device: RestDeviceResponse;
}

export type SSEEvent = DeviceUpdateEvent | { type: 'connected' };
export interface KioskPhoto {
  id: string;
  takenAtLocal: string;
  people: string[];
  place: string | null;
  description: string | null;
  albumName: string;
}

export interface KioskRandomPhotoApiResponse {
  photo: KioskPhoto;
  imageDataUrl: string;
}

export type KioskEvent =
  | { type: 'connected'; buildVersion: string }
  | { type: 'doorbell_ring'; eventId: number; at: string }
  | { type: 'screen'; isOn: boolean };

export type VoiceWebhookRequest =
  | { event: 'connected' | 'disconnected'; satellite: string }
  | { event: 'wake'; satellite: string; wake_word: string }
  | { event: 'command'; satellite: string; text: string; conversation_id: string; wake_word: string | null };

export interface VoiceCommandResponse {
  speech: string;
  continue_conversation: boolean;
}

// /api/floor-plans endpoint. Coordinates are in the plan's own units (its SVG viewBox).
export type FloorPlanPoint = [number, number];
export type FloorPlanLine = [number, number, number, number];

export interface FloorPlanRoom {
  name: string;
  roomId: number | null;
  climateDeviceId: number | null;
  floor: FloorPlanPoint[];
  header: FloorPlanPoint;
  surface: 'standard' | 'shaded' | 'hatched';
}

export interface FloorPlanDoor {
  deviceId: number;
  wall: 'top' | 'bottom' | 'left' | 'right';
  from: number;
  to: number;
  wallLine: number;
  hinge: 'from' | 'to';
}

export interface FloorPlanDeviceGroup {
  at: FloorPlanPoint;
  direction: 'horizontal' | 'vertical';
  devices: {
    deviceId: number;
    tint?: FloorPlanPoint[];
  }[];
}

export interface FloorPlan {
  name: string;
  viewBox: [number, number, number, number];
  walls: {
    exteriorOutside: FloorPlanPoint[];
    exteriorInside: FloorPlanPoint[];
    interior: FloorPlanLine[];
  };
  windows: FloorPlanLine[];
  fixtures: { kind: 'unit' | 'carBody' | 'carGlass' | 'carRoof'; path: string; fill?: string }[];
  rooms: FloorPlanRoom[];
  doors: FloorPlanDoor[];
  deviceGroups: FloorPlanDeviceGroup[];
}

export interface FloorPlansApiResponse {
  floorPlans: FloorPlan[];
}
