import React from 'react';
import { NativeSelect, NumberInput } from '@mantine/core';
import {
  faLightbulb,
  faThermometerQuarter,
  faThermometerFull,
  faDroplet,
  faFire,
  faCircleHalfStroke,
  faPersonWalking,
  faVideo,
  faToggleOn,
  faToggleOff,
  faDoorClosed,
  faDoorOpen,
  faVolumeHigh,
  faVolumeXmark,
  faBatteryFull,
  faBatteryHalf,
  faBatteryQuarter,
  faBatteryEmpty,
  faLeaf,
  faBolt,
  faFaucet,
  faFaucetDrip,
  faTree,
  faThermometer2,
  faThermometer4,
  faGauge,
  faRoad,
  faHouse,
  faCalendarCheck,
  faPlug,
  faTrash,
  faHandPointer,
  faSnowflake,
  faCalendarDay,
  faHashtag,
  faBell,
  faSignal,
  faTv,
  faSterlingSign,
  faRotate,
  faSoap,
  faBottleDroplet,
  faJar,
  faMusic,
  faFireBurner,
  faCarBattery,
  faPlugCircleBolt,
  faHourglassHalf,
  faCar,
  faLock,
  faSun,
} from '@fortawesome/free-solid-svg-icons';
import { useQueryClient, QueryClient } from '@tanstack/react-query';
import type { CapabilityApiResponse, RestDeviceResponse, DeviceApiResponse, LightUpdateRequest, LockUpdateRequest, SwitchUpdateRequest, TelevisionUpdateRequest, MotionSensorUpdateRequest, ApplianceUpdateRequest, VehicleUpdateRequest } from '../../api/types';
import ThermostatModal from '../modals/thermostat-modal';
import ChargeScheduleModal from '../modals/charge-schedule-modal';
import { TargetStepper, ToggleControl } from './room-controls';
import dayjs from '../../dayjs';
import { humanDate, formatDuration } from '../../helpers/date';
import { formatValueOrUnknown as v } from '../../helpers/format';
import type {
  MetricDisplayVariant,
  CapabilityUIRegistry,
  CapabilityMetric,
  CapabilityEvent,
  CreateCapabilityConfig,
} from './types';

// ============================================================================
// Mutation Functions
// ============================================================================

async function updateLight(deviceId: number, data: LightUpdateRequest): Promise<DeviceApiResponse> {
  const res = await fetch(`/api/device/${deviceId}/light`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update light');
  return res.json();
}

async function updateMotionSensor(deviceId: number, data: MotionSensorUpdateRequest): Promise<DeviceApiResponse> {
  const res = await fetch(`/api/device/${deviceId}/motion-sensor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update motion sensor');
  return res.json();
}

async function updateAppliance(deviceId: number, data: ApplianceUpdateRequest): Promise<DeviceApiResponse> {
  const res = await fetch(`/api/device/${deviceId}/appliance`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update appliance');
  return res.json();
}

async function updateLock(deviceId: number, data: LockUpdateRequest): Promise<DeviceApiResponse> {
  const res = await fetch(`/api/device/${deviceId}/lock`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update lock');
  return res.json();
}

async function updateSwitch(deviceId: number, data: SwitchUpdateRequest): Promise<DeviceApiResponse> {
  const res = await fetch(`/api/device/${deviceId}/switch`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update switch');
  return res.json();
}

async function updateVehicle(deviceId: number, data: VehicleUpdateRequest): Promise<DeviceApiResponse> {
  const res = await fetch(`/api/device/${deviceId}/vehicle`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update vehicle');
  return res.json();
}

async function updateTelevision(deviceId: number, data: TelevisionUpdateRequest): Promise<DeviceApiResponse> {
  const res = await fetch(`/api/device/${deviceId}/television`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update television');
  return res.json();
}

function updateDeviceCache(queryClient: QueryClient, deviceId: number, data: DeviceApiResponse) {
  queryClient.setQueryData(['device', deviceId], data);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  queryClient.setQueryData(['devices'], (old: any) => {
    if (!old) return old;
    return {
      ...old,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      devices: old.devices.map((device: any) =>
        device.id === deviceId ? data.device : device
      ),
    };
  });
}

// ============================================================================
// Metric Display Context
// ============================================================================

const MetricDisplayContext = React.createContext<MetricDisplayVariant>('compact');

export const MetricDisplayProvider = MetricDisplayContext.Provider;

// ============================================================================
// Interactive Controls
// ============================================================================

type TelevisionCapability = Extract<CapabilityApiResponse, { type: 'TELEVISION' }>;

function NumberInputControl({ deviceId, initialValue, onSubmit }: {
  deviceId: number;
  initialValue: number | null;
  onSubmit: (value: number) => Promise<DeviceApiResponse>;
}) {
  const queryClient = useQueryClient();
  const variant = React.useContext(MetricDisplayContext);
  const [value, setValue] = React.useState<number | string>(initialValue ?? '');

  const submit = async () => {
    if (typeof value !== 'number' || value === initialValue) {
      return;
    }

    const result = await onSubmit(value);
    updateDeviceCache(queryClient, deviceId, result);
  };

  return (
    <NumberInput
      value={value}
      onChange={setValue}
      onBlur={submit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      min={0}
      allowDecimal={false}
      allowNegative={false}
      hideControls
      placeholder="-"
      size={variant === 'compact' ? 'xs' : 'xl'}
      w={variant === 'compact' ? 70 : 120}
      display={variant === 'compact' ? 'inline-block' : 'block'}
    />
  );
}


function NumericControl({ deviceId, selectedValue, min, max, increment, formatLabel = String, onClick }: {
  deviceId: number;
  selectedValue: number;
  min: number;
  max: number;
  increment: number;
  formatLabel?: (value: number) => string;
  onClick: (value: number) => Promise<DeviceApiResponse>;
}) {
  const queryClient = useQueryClient();
  const variant = React.useContext(MetricDisplayContext);
  const data: { value: string; label: string }[] = [];
  let selected: string | undefined;

  for (let i = min; i <= max; i += increment) {
    const shouldSelect = i === selectedValue || (selectedValue < i && selected === undefined);
    if (shouldSelect) {
      selected = String(i);
    }
    data.push({ value: String(i), label: formatLabel(i) });
  }

  return (
    <NativeSelect
      data={data}
      defaultValue={selected}
      onChange={async (e) => {
        const result = await onClick(Number(e.target.value));
        updateDeviceCache(queryClient, deviceId, result);
      }}
      size={variant === 'compact' ? 'xs' : 'xl'}
      w="fit-content"
      display={variant === 'compact' ? 'inline-block' : 'block'}
    />
  );
}

function SourceControl({ device, capability }: { device: RestDeviceResponse; capability: TelevisionCapability }) {
  const queryClient = useQueryClient();
  const variant = React.useContext(MetricDisplayContext);

  const guide = capability.availableSources.filter(s => s.kind === 'guide').map(s => s.label);
  const channels = capability.availableSources.filter(s => s.kind === 'channel').map(s => s.label);

  // CurrentSource is write-only (there's no way to read the TV's actual source
  // back), so this control always starts on a blank placeholder rather than
  // whichever source happens to be listed first. Without it, selecting that
  // first-listed source (e.g. the guide) wouldn't fire onChange at all.
  const data: ({ value: string; label: string } | { group: string; items: string[] })[] = [{ value: '', label: '-' }];
  if (guide.length > 0) data.push({ group: 'Guide', items: guide });
  if (channels.length > 0) data.push({ group: 'Channels', items: channels });

  return (
    <NativeSelect
      data={data}
      defaultValue=""
      onChange={async (e) => {
        const result = await updateTelevision(device.id, { source: e.target.value });
        updateDeviceCache(queryClient, device.id, result);
      }}
      size={variant === 'compact' ? 'xs' : 'xl'}
      w="fit-content"
      display={variant === 'compact' ? 'inline-block' : 'block'}
    />
  );
}

// ============================================================================
// createCapability helper
// ============================================================================

function resolve<E, T>(value: T | ((event: E) => T), event: E): T {
  return typeof value === 'function' ? (value as (event: E) => T)(event) : value;
}

function hasNullValue(event: CapabilityEvent | null): boolean {
  return event !== null && 'value' in event && event.value === null;
}

/**
 * Builds a `CapabilityMetric` from a backing event and a config whose display
 * props may be plain values or functions of that event. `since` / `lastReported`
 * are taken from the event automatically; pass `null` as the event (with an
 * explicit `since` / `lastReported` or `footer`) for metrics with no event.
 *
 * When the backing event exists but its `value` is `null` (no observation yet),
 * we short-circuit to a uniform "no reading" rendering (a `-` value): only the
 * `icon` callback is invoked (each capability picks a sensible neutral icon for
 * the unobserved state); `value`, `iconHighlighted` and `isIssue` fall back to
 * generic defaults so per-capability callbacks don't handle absence.
 */
function createCapability<E extends CapabilityEvent | null>(
  event: E,
  config: CreateCapabilityConfig<E>
): CapabilityMetric {
  if (hasNullValue(event)) {
    return {
      icon: resolve(config.icon, event),
      title: config.title,
      value: '-',
      iconHighlighted: false,
      onIconClick: config.onIconClick,
      since: event!.start,
      lastReported: event!.lastReported,
    };
  }

  // Callbacks past this point can assume `value` is non-null; the type system
  // is told via `WithObservedValue<E>` but the runtime hasn't narrowed `event`,
  // so we cast through `as never` to satisfy `resolve`'s signature.
  const observedEvent = event as never;
  const base = {
    icon: resolve(config.icon, event),
    title: config.title,
    value: resolve(config.value, observedEvent),
    iconColor: config.iconColor === undefined ? undefined : resolve(config.iconColor, observedEvent),
    iconHighlighted: config.iconHighlighted === undefined ? undefined : resolve(config.iconHighlighted, observedEvent),
    isIssue: config.isIssue === undefined ? undefined : resolve(config.isIssue, observedEvent),
    onIconClick: config.onIconClick,
  };

  if (config.since !== undefined && config.lastReported !== undefined) {
    return { ...base, since: config.since, lastReported: config.lastReported };
  }

  if (event !== null) {
    return { ...base, since: event.start, lastReported: event.lastReported };
  }

  return { ...base, footer: config.footer };
}

// ============================================================================
// Registry
// ============================================================================

export const registry: CapabilityUIRegistry = {
  CAMERA: {
    priority: 10,
    icon: faVideo,
    group: 'Media',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.snapshotUrl, {
        icon: faVideo,
        title: 'Camera',
        value: 'Active',
      }),
    ],
  },

  ELECTRIC_VEHICLE: {
    priority: 15,
    icon: faCar,
    group: 'Other',
    getCapabilityMetrics: (cap, device) => [
      createCapability(cap.odometer, {
        icon: faRoad,
        title: 'Mileage',
        value: (e) => `${Math.round(e.value).toLocaleString()} mi`,
      }),
      createCapability(null, {
        icon: faSterlingSign,
        title: 'Cost per Mile',
        value: v(cap.pencePerMile, (pence) => `${pence.toFixed(1)}p/mi`),
        footer: `since ${dayjs(cap.pencePerMileSince).format('D MMM')}`,
      }),
      createCapability(cap.chargePercentage, {
        icon: (e) => {
          if (e.value === null || e.value <= 25) return faBatteryEmpty;
          if (e.value > 75) return faBatteryFull;
          if (e.value > 50) return faBatteryHalf;
          return faBatteryQuarter;
        },
        title: 'Battery',
        value: (e) => `${e.value.toFixed(0)}%`,
        iconColor: (e) => {
          if (e.value > 50) return '#2ecc71';
          if (e.value > 25) return '#f39c12';
          return '#e74c3c';
        },
        iconHighlighted: !!cap.isCharging.value,
      }),
      createCapability(cap.isAtHome, {
        icon: faHouse,
        title: 'Location',
        value: (e) => e.value ? 'Home' : 'Away',
        iconColor: '#2ecc71',
        iconHighlighted: (e) => e.value,
      }),
      createCapability(cap.isCableConnected, {
        icon: faPlug,
        title: 'Cable',
        value: (e) => e.value ? 'Connected' : 'Disconnected',
        iconColor: '#04A7F4',
        iconHighlighted: (e) => e.value,
      }),
      createCapability(cap.isCharging, {
        icon: faBolt,
        title: 'Charging',
        value: (e) => e.value ? 'Yes' : 'No',
        iconColor: '#2ecc71',
        iconHighlighted: (e) => e.value,
      }),
      createCapability(null, {
        icon: faCalendarCheck,
        title: 'Schedule',
        value: cap.chargeSchedule
          ? `${cap.chargeSchedule.targetPercentage}% by ${dayjs(cap.chargeSchedule.targetTime).format('HH:mm')} ${humanDate(dayjs(cap.chargeSchedule.targetTime))}`
          : 'No schedule',
        iconColor: '#3498db',
        iconHighlighted: !!cap.chargeSchedule,
        onIconClick: ({ openModal, closeModal }) => {
          openModal(
            <ChargeScheduleModal device={device} capability={cap} closeModal={closeModal} />
          );
        },
      }),
      createCapability(cap.isPreheating, {
        icon: faFire,
        title: 'Preheating',
        value: (e) => e.value ? 'On' : 'Off',
        iconColor: '#ff6f22',
        iconHighlighted: (e) => e.value,
        onIconClick: async ({ queryClient }) => {
          const data = await updateVehicle(device.id, { isPreheating: !cap.isPreheating.value });
          updateDeviceCache(queryClient, device.id, data);
        },
      }),
      createCapability(cap.isPrecooling, {
        icon: faSnowflake,
        title: 'Precooling',
        value: (e) => e.value ? 'On' : 'Off',
        iconColor: '#04A7F4',
        iconHighlighted: (e) => e.value,
        onIconClick: async ({ queryClient }) => {
          const data = await updateVehicle(device.id, { isPrecooling: !cap.isPrecooling.value });
          updateDeviceCache(queryClient, device.id, data);
        },
      }),
    ],
    getGraphSections: (cap) => [
      {
        title: 'Charge',
        overridePreset: 'custom',
        overrideStart: dayjs().startOf('day').toISOString(),
        overrideEnd: cap.chargeSchedule && dayjs().isAfter(cap.chargeSchedule.startsAt)
          ? cap.chargeSchedule.targetTime
          : dayjs().endOf('day').toISOString(),
        graphs: [{
          id: 'vehicle-charge',
          yAxis: {
            y: { position: 'left', min: 0, max: 100 },
            yRate: { position: 'right' },
          },
        }],
      },
      {
        title: 'Monthly Mileage & Efficiency',
        overridePreset: 'custom',
        overrideStart: dayjs().subtract(1, 'year').startOf('month').toISOString(),
        overrideEnd: dayjs().toISOString(),
        graphs: [{
          id: 'vehicle-monthly-mileage',
          timeUnit: 'month',
          yAxis: {
            y: { position: 'left', min: 0 },
            yEfficiency: { position: 'right', min: 0 },
          },
        }],
      },
    ],
  },

  THERMOSTAT: {
    priority: 20,
    icon: faThermometerFull,
    group: 'Heating',
    RoomControl: TargetStepper,
    getCapabilityMetrics: (cap, device) => [
      createCapability(cap.currentTemperature, {
        icon: faThermometerFull,
        title: 'Current Temperature',
        value: (e) => `${e.value.toFixed(1)}°C`,
        iconColor: '#ff6f22',
        iconHighlighted: !!cap.isHeating.value,
        onIconClick: ({ openModal, closeModal }) => {
          openModal(
            <ThermostatModal device={device} capability={cap} closeModal={closeModal} />
          );
        },
      }),
      createCapability(cap.targetTemperature, {
        icon: faThermometerQuarter,
        title: 'Target Temperature',
        value: (e) => `${e.value.toFixed(1)}°C`,
      }),
      createCapability(cap.power, {
        icon: faFire,
        title: 'Power',
        value: (e) => `${e.value}%`,
        iconColor: '#ff6f22',
        iconHighlighted: (e) => e.value > 0,
      }),
      createCapability(cap.isPassive, {
        icon: faSnowflake,
        title: 'Passive',
        value: (e) => e.value ? 'Yes' : 'No',
      }),
    ],
    getGraphSections: () => [
      {
        title: 'Temperature & Power',
        graphs: [{
          id: 'thermostat',
          yAxis: {
            yTemperature: { position: 'left', min: 0, suggestedMax: 30 },
            yPercentage: { position: 'right', min: 0, max: 100 },
          },
        }],
      },
    ],
  },

  TELEVISION: {
    priority: 32,
    icon: faTv,
    group: 'Media',
    getCapabilityMetrics: (cap, device) => [
      {
        icon: faTv,
        title: 'Source',
        value: cap.availableSources.length > 0 ? <SourceControl device={device} capability={cap} /> : '-',
        iconColor: '#04A7F4',
      },
      createCapability(cap.volume, {
        icon: cap.isMuted.value ? faVolumeXmark : faVolumeHigh,
        title: 'Volume',
        value: <NumericControl deviceId={device.id} selectedValue={cap.volume.value ?? 0} min={0} max={20} increment={1} onClick={(value) => updateTelevision(device.id, { volume: value })} />,
        iconColor: '#04A7F4',
        iconHighlighted: !cap.isMuted.value,
        onIconClick: async ({ queryClient }) => {
          const data = await updateTelevision(device.id, { isMuted: !cap.isMuted.value });
          updateDeviceCache(queryClient, device.id, data);
        },
      }),
    ],
  },

  MEDIA_PLAYER: {
    priority: 33,
    icon: faMusic,
    group: 'Media',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.isPlaying, {
        icon: faMusic,
        title: 'Music',
        value: (e) => e.value ? 'Playing' : 'Not playing',
        iconColor: '#04A7F4',
        iconHighlighted: (e) => e.value,
      }),
      createCapability(cap.volume, {
        icon: faVolumeHigh,
        title: 'Volume',
        value: (e) => `${e.value}%`,
      }),
    ],
  },

  HEAT_PUMP: {
    priority: 25,
    icon: faFire,
    group: 'Heating',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.mode, {
        icon: faFire,
        title: 'Mode',
        value: (e) => `${e.value[0]}${e.value.slice(1).toLowerCase()}`,
        iconColor: '#04A7F4',
        iconHighlighted: (e) => e.value !== 'STANDBY',
      }),
      createCapability(cap.dayCoP, {
        icon: faLeaf,
        title: "Today's CoP",
        value: (e) => e.value.toFixed(1),
      }),
      createCapability(cap.dayPower, {
        icon: faBolt,
        title: "Today's Power",
        value: (e) => `${e.value.toFixed(1)} kWh`,
      }),
      createCapability(cap.dayYield, {
        icon: faFire,
        title: "Today's Yield",
        value: (e) => `${e.value.toFixed(1)} kWh`,
      }),
      createCapability(cap.outsideTemperature, {
        icon: faTree,
        title: 'Outside Temperature',
        value: (e) => `${e.value.toFixed(1)}°C`,
      }),
      createCapability(cap.dhwTemperature, {
        icon: faFaucetDrip,
        title: 'Hot Water Temperature',
        value: (e) => `${e.value.toFixed(1)}°C`,
      }),
      createCapability(cap.dhwBoost, {
        icon: faFaucetDrip,
        title: 'Hot Water Boost',
        value: (e) => e.value ? 'Boosting' : 'Idle',
        iconColor: '#04A7F4',
        iconHighlighted: (e) => e.value,
      }),
      createCapability(cap.dhwMaxChargeTime, {
        icon: faFaucet,
        title: 'Hot Water Charge Time',
        value: (e) => `${e.value} min`,
      }),
      createCapability(null, {
        icon: faCalendarCheck,
        title: 'Last Legionella Cycle',
        value: cap.lastLegionellaCycle
          ? `${humanDate(dayjs(cap.lastLegionellaCycle))} at ${dayjs(cap.lastLegionellaCycle).format('HH:mm')}`
          : 'Never',
        footer: cap.lastLegionellaCycle ? dayjs(cap.lastLegionellaCycle).fromNow() : undefined,
      }),
      createCapability(null, {
        icon: faCalendarDay,
        title: 'Next Hot Water Run',
        value: cap.plannedDhwRun
          ? `${humanDate(dayjs(cap.plannedDhwRun.start))} at ${dayjs(cap.plannedDhwRun.start).format('HH:mm')}`
          : 'None planned',
        footer: cap.plannedDhwRun
          ? `${cap.plannedDhwRun.reason.toLowerCase()} · to ${cap.plannedDhwRun.targetTemp}°C`
          : undefined,
      }),
      createCapability(cap.actualFlowTemperature, {
        icon: faThermometer4,
        title: 'Flow Temperature',
        value: (e) => `${e.value.toFixed(1)}°C`,
      }),
      createCapability(cap.returnTemperature, {
        icon: faThermometer2,
        title: 'Return Temperature',
        value: (e) => `${e.value.toFixed(1)}°C`,
      }),
      createCapability(cap.systemPressure, {
        icon: faGauge,
        title: 'System Pressure',
        value: (e) => `${e.value.toFixed(1)} bar`,
      }),
    ],
    getGraphSections: () => [
      { title: 'Power', graphs: [{ id: 'heatpump-power' }] },
      {
        title: 'Usage vs price',
        overridePreset: 'custom',
        overrideStart: dayjs().startOf('day').toISOString(),
        overrideEnd: dayjs().endOf('day').toISOString(),
        graphs: [{
          id: 'heatpump-usage-price',
          yAxis: {
            y: { position: 'left', min: 0 },
            yRate: { position: 'right' },
          },
        }],
      },
      {
        title: 'Compressor Modulation',
        graphs: [{
          id: 'heatpump-compressor-modulation',
          yMin: 0,
          yMax: 100,
          zones: [{ min: 0, max: 33.5, color: 'rgba(134, 142, 150, 0.15)' }],
        }],
      },
      { title: 'Outside Temperature', graphs: [{ id: 'heatpump-outside-temp', yMin: -10 }] },
      { title: 'DHW Temperature', graphs: [{ id: 'heatpump-dhw-temp' }] },
      { title: 'Flow/ Return Temperatures', graphs: [{ id: 'heatpump-flow-temp' }] },
      {
        title: 'System Pressure',
        graphs: [{
          id: 'heatpump-pressure',
          zones: [
            { min: 0, max: 1, color: 'rgba(255, 0, 55, 0.25)' },
            { min: 1, max: 2, color: 'rgba(31, 135, 0, 0.25)' },
          ],
          yMin: 0,
          yMax: 2,
        }],
      },
      {
        title: 'Daily Overall Metrics',
        overridePreset: 'custom',
        overrideStart: dayjs().subtract(14, 'days').startOf('day').toISOString(),
        overrideEnd: dayjs().toISOString(),
        graphs: [{ id: 'heatpump-daily-metrics', yAxis: { yCoP: { position: 'left' }, yEnergy: { position: 'right' } } }],
      },
      {
        title: 'Daily Heating Metrics',
        overridePreset: 'custom',
        overrideStart: dayjs().subtract(14, 'days').startOf('day').toISOString(),
        overrideEnd: dayjs().toISOString(),
        graphs: [{ id: 'heatpump-daily-heating', yAxis: { yCoP: { position: 'left' }, yEnergy: { position: 'right' } } }],
      },
      {
        title: 'Daily DHW Metrics',
        overridePreset: 'custom',
        overrideStart: dayjs().subtract(14, 'days').startOf('day').toISOString(),
        overrideEnd: dayjs().toISOString(),
        graphs: [{ id: 'heatpump-daily-dhw', yAxis: { yCoP: { position: 'left' }, yEnergy: { position: 'right' } } }],
      },
    ],
  },

  LIGHT: {
    priority: 30,
    icon: faLightbulb,
    group: 'Lights',
    RoomControl: ToggleControl,
    getCapabilityMetrics: (cap, device) => [
      createCapability(cap.isOn, {
        icon: faLightbulb,
        title: 'Status',
        value: (e) => e.value ? 'On' : 'Off',
        iconColor: '#ffa24d',
        iconHighlighted: (e) => e.value,
        onIconClick: async ({ queryClient }) => {
          const data = await updateLight(device.id, { isOn: !cap.isOn.value });
          updateDeviceCache(queryClient, device.id, data);
        },
      }),
      createCapability(cap.brightness, {
        icon: faCircleHalfStroke,
        title: 'Brightness',
        value: <NumericControl deviceId={device.id} selectedValue={cap.brightness.value ?? 100} min={0} max={100} increment={5} formatLabel={(i) => `${i}%`} onClick={(value) => updateLight(device.id, { brightness: value })} />,
      }),
    ],
    getGraphSections: () => [
      { title: 'Activity', graphs: [{ id: 'light' }] },
    ],
  },

  LOCK: {
    priority: 35,
    icon: faLock,
    group: 'Doors',
    getCapabilityMetrics: (cap, device) => [
      createCapability(cap.isLocked, {
        icon: (e) => e.value === false ? faDoorOpen : faDoorClosed,
        title: 'Lock',
        value: (e) => e.value ? 'Locked' : 'Unlocked',
        iconColor: '#04A7F4',
        iconHighlighted: (e) => !e.value,
        onIconClick: async ({ queryClient }) => {
          const data = await updateLock(device.id, { isLocked: !cap.isLocked.value });
          updateDeviceCache(queryClient, device.id, data);
        },
      }),
    ],
  },

  SWITCH: {
    priority: 40,
    icon: faPlug,
    group: 'Switches',
    RoomControl: ToggleControl,
    getCapabilityMetrics: (cap, device) => [
      createCapability(cap.isOn, {
        icon: (e) => e.value === true ? faToggleOn : faToggleOff,
        title: 'Switch',
        value: (e) => e.value ? 'On' : 'Off',
        iconColor: '#04A7F4',
        iconHighlighted: (e) => e.value,
        onIconClick: async ({ queryClient }) => {
          const data = await updateSwitch(device.id, { isOn: !cap.isOn.value });
          updateDeviceCache(queryClient, device.id, data);
        },
      }),
    ],
  },

  APPLIANCE: {
    priority: 105,
    icon: faRotate,
    group: 'Appliances',
    getCapabilityMetrics: (cap, device) => {
      let tabletsFooter: string | undefined;

      if (cap.tabletsRemaining !== null && cap.tabletsRemaining > 0 && cap.runsPerWeek > 0) {
        tabletsFooter = `until ${dayjs().add(cap.tabletsRemaining / cap.runsPerWeek, 'week').format('ddd D MMM')}`;
      }

      return [
        createCapability(null, {
          icon: faRotate,
          title: 'Runs / week',
          value: cap.runsPerWeek.toFixed(1),
          footer: '28-day average',
          iconColor: '#04A7F4',
          iconHighlighted: !!cap.isRunning.value,
        }),
        {
          icon: faSoap,
          title: 'Tablets Left',
          // Keyed on the value so the input picks up server-side decrements.
          value: <NumberInputControl key={cap.tabletsRemaining} deviceId={device.id} initialValue={cap.tabletsRemaining} onSubmit={(value) => updateAppliance(device.id, { tabletsRemaining: value })} />,
          footer: tabletsFooter,
          isIssue: cap.tabletsRemaining !== null && cap.tabletsRemaining < cap.runsPerWeek,
        },
      ];
    },
  },

  DISHWASHER: {
    priority: 104,
    icon: faSoap,
    group: 'Appliances',
    getCapabilityMetrics: (cap) => [
      createCapability(null, {
        icon: faCalendarCheck,
        title: 'Scheduled Start',
        value: cap.scheduledRun
          ? `${humanDate(dayjs(cap.scheduledRun.start))} at ${dayjs(cap.scheduledRun.start).format('HH:mm')}`
          : 'None',
        footer: cap.scheduledRun ? `done at ${dayjs(cap.scheduledRun.end).format('HH:mm')}` : undefined,
        iconColor: '#04A7F4',
        iconHighlighted: cap.scheduledRun !== null,
      }),
      createCapability(cap.isRinseAidLow, {
        icon: faBottleDroplet,
        title: 'Rinse Aid',
        value: (e) => e.value ? 'LOW' : 'OK',
        isIssue: (e) => e.value,
      }),
      createCapability(cap.isSaltLow, {
        icon: faJar,
        title: 'Salt',
        value: (e) => e.value ? 'LOW' : 'OK',
        isIssue: (e) => e.value,
      }),
    ],
  },

  OVEN: {
    priority: 103,
    icon: faFireBurner,
    group: 'Appliances',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.isOn, {
        icon: faFireBurner,
        title: 'Oven',
        value: (e) => e.value ? 'On' : 'Off',
        iconColor: '#ff6f22',
        iconHighlighted: (e) => e.value,
      }),
      createCapability(cap.targetTemperature, {
        icon: faThermometerQuarter,
        title: 'Target Temperature',
        value: (e) => cap.isOn.value ? `${e.value}°C` : 'Off',
      }),
      createCapability(cap.currentTemperature, {
        icon: faThermometerFull,
        title: 'Current Temperature',
        value: (e) => `${e.value}°C`,
      }),
    ],
  },

  BIN_COLLECTION: {
    priority: 45,
    icon: faTrash,
    group: 'Other',
    getCapabilityMetrics: (cap) => {
      let value = 'None scheduled';
      let footer: string | undefined = `schedule ends ${dayjs(cap.until).format('D MMM YYYY')}`;

      if (cap.nextCollection !== null) {
        const next = dayjs(cap.nextCollection.date);

        value = next.format('ddd D MMM');
        footer = undefined;

        if (cap.nextCollection.isOverride) {
          const originalDate = cap.overrides.find(o => o.newDate === cap.nextCollection!.date)!.originalDate;

          footer = `rescheduled from ${dayjs(originalDate).format('ddd D MMM')}`;
        }
      }

      return [
        createCapability(null, {
          icon: faTrash,
          title: 'Next Collection',
          value,
          footer,
          iconColor: cap.color,
        }),
      ];
    },
  },

  MOTION_SENSOR: {
    priority: 50,
    icon: faPersonWalking,
    group: 'Sensors',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.hasMotion, {
        icon: faPersonWalking,
        title: 'Motion',
        value: (e) => e.value ? 'Motion detected' : 'No motion',
        iconHighlighted: (e) => e.value,
        iconColor: '#04A7F4',
      }),
    ],
  },

  MOTION_SENSOR_SENSITIVITY: {
    priority: 51,
    icon: faGauge,
    group: 'Other',
    getCapabilityMetrics: (cap, device) => [
      {
        icon: faGauge,
        title: 'Sensitivity',
        value: <NumericControl deviceId={device.id} selectedValue={cap.sensitivity.value ?? 0} min={0} max={100} increment={5} formatLabel={(i) => `${i}%`} onClick={(value) => updateMotionSensor(device.id, { sensitivity: value })} />,
        ...(cap.pendingSensitivity !== null
          ? { footer: `pending ${cap.pendingSensitivity}% on next sync` }
          : { since: cap.sensitivity.start, lastReported: cap.sensitivity.lastReported }),
      },
    ],
  },

  ALARM_SENSOR: {
    priority: 55,
    icon: faBell,
    group: 'Sensors',
    getCapabilityMetrics: (cap) => {
      const metrics: CapabilityMetric[] = [
        createCapability(cap.isTriggered, {
          icon: faBell,
          title: 'Status',
          value: (e) => e.value ? 'TRIGGERED' : 'OK',
          iconHighlighted: (e) => e.value,
          isIssue: (e) => e.value,
        }),
      ];

      if (cap.lastTriggered) {
        const start = dayjs(cap.lastTriggered.start);
        const footer = cap.lastTriggered.durationSeconds === null
          ? 'still active'
          : `triggered for ${formatDuration(cap.lastTriggered.durationSeconds)}`;

        metrics.push(createCapability(null, {
          icon: faBell,
          title: 'Last Triggered',
          value: `${humanDate(start)} at ${start.format('HH:mm')}`,
          footer,
        }));
      }

      return metrics;
    },
    getGraphSections: () => [
      { title: 'Activity', graphs: [{ id: 'alarm-sensor' }] },
    ],
  },

  CONTACT_SENSOR: {
    priority: 55,
    icon: faDoorClosed,
    group: 'Doors',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.isOpen, {
        icon: (e) => e.value ? faDoorOpen : faDoorClosed,
        title: 'Status',
        value: (e) => e.value ? 'Open' : 'Closed',
        iconHighlighted: (e) => e.value,
        iconColor: '#04A7F4',
      }),
    ],
  },

  HUMIDITY_SENSOR: {
    priority: 60,
    icon: faDroplet,
    group: 'Sensors',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.humidity, {
        icon: faDroplet,
        title: 'Humidity',
        value: (e) => `${e.value}%`,
      }),
    ],
  },

  TEMPERATURE_SENSOR: {
    priority: 65,
    icon: faThermometerQuarter,
    group: 'Sensors',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.currentTemperature, {
        icon: faThermometerQuarter,
        title: 'Current Temperature',
        value: (e) => `${e.value.toFixed(1)}°C`,
      }),
    ],
  },

  LIGHT_SENSOR: {
    priority: 70,
    icon: faSun,
    group: 'Sensors',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.illuminance, {
        icon: faLightbulb,
        title: 'Illuminance',
        value: (e) => `${e.value} lx`,
      }),
    ],
  },

  SPEAKER: {
    priority: 80,
    icon: faVolumeHigh,
    group: 'Media',
    getCapabilityMetrics: () => [
      createCapability(null, {
        icon: faVolumeHigh,
        title: 'Speaker',
        value: 'Connected',
        since: new Date().toISOString(),
        lastReported: new Date().toISOString(),
      }),
    ],
  },

  BUTTON: {
    priority: 85,
    icon: faHandPointer,
    group: 'Other',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.lastPressed, {
        icon: faHandPointer,
        title: 'Last Pressed',
        value: (e) => e
          ? `${humanDate(dayjs(e.start))} at ${dayjs(e.start).format('HH:mm')}`
          : 'Never',
      }),
      createCapability(null, {
        icon: faCalendarDay,
        title: "Today's Presses",
        value: cap.pressesToday.toString(),
        iconColor: '#04A7F4',
        iconHighlighted: cap.pressesToday > 0,
      }),
      createCapability(null, {
        icon: faHashtag,
        title: 'Total Presses',
        value: cap.totalPresses.toString(),
      }),
    ],
  },

  BATTERY_LEVEL_INDICATOR: {
    priority: 90,
    icon: faBatteryFull,
    group: 'Other',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.batteryPercentage, {
        icon: (e) => {
          if (e.value === null || e.value <= 25) return faBatteryEmpty;
          if (e.value > 75) return faBatteryFull;
          if (e.value > 50) return faBatteryHalf;
          return faBatteryQuarter;
        },
        title: 'Battery',
        value: (e) => `${e.value}%`,
        isIssue: (e) => e.value <= 25,
      }),
    ],
  },

  BATTERY_LOW_INDICATOR: {
    priority: 91,
    icon: faBatteryFull,
    group: 'Other',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.isLow, {
        icon: (e) => e.value === false ? faBatteryFull : faBatteryEmpty,
        title: 'Battery',
        value: (e) => e.value ? 'LOW' : 'OK',
        isIssue: (e) => e.value,
      }),
    ],
  },

  ENERGY_MONITOR: {
    priority: 100,
    icon: faBolt,
    group: 'Other',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.currentPower, {
        icon: faBolt,
        title: 'Current Power',
        value: (e) => `${Math.round(e.value).toLocaleString()} W`,
        iconColor: '#f1c40f',
        iconHighlighted: (e) => e.value > 0,
      }),
      createCapability(cap.dayEnergy, {
        icon: faPlug,
        title: "Today's Energy",
        value: (e) => `${e.value.toFixed(2)} kWh`,
      }),
      createCapability(cap.dayCost, {
        icon: faSterlingSign,
        title: "Today's Cost",
        value: (e) => `£${(e.value / 100).toFixed(2)}`,
      }),
      createCapability(null, {
        icon: faSterlingSign,
        title: 'Avg Unit Price',
        value: v(cap.avgUnitPrice, (rate) => `${rate.toFixed(1)}p/kWh`),
        footer: `since ${dayjs(cap.avgUnitPriceSince).format('D MMM YYYY')}`,
      }),
    ],
    getGraphSections: () => [
      { title: 'Power', graphs: [{ id: 'energy-power', yMin: 0 }] },
      {
        title: 'Overall Daily Energy & Cost',
        overridePreset: 'custom',
        overrideStart: dayjs().subtract(1, 'month').startOf('day').toISOString(),
        overrideEnd: dayjs().toISOString(),
        // Cost and rate are suggestedMin rather than min: plunge pricing pays
        // us to import, so both genuinely go negative.
        graphs: [
          {
            id: 'energy-daily',
            name: 'Total cost',
            yAxis: {
              yEnergy: { position: 'left', min: 0, label: 'Energy (kWh)' },
              yCost: { position: 'right', suggestedMin: 0, label: 'Cost (£)' },
            },
          },
          {
            id: 'energy-unit-rate-daily',
            name: 'Avg unit price',
            yAxis: {
              yEnergy: { position: 'left', min: 0, label: 'Energy (kWh)' },
              yRate: { position: 'right', suggestedMin: 0, label: 'Unit rate (p/kWh)' },
            },
          },
        ],
      },
    ],
  },

  ENERGY_COST: {
    priority: 101,
    icon: faSterlingSign,
    group: 'Other',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.standingCharge, {
        icon: faSterlingSign,
        title: 'Standing Charge',
        value: (e) => `${e.value.toFixed(2)}p/day`,
      }),
    ],
    getGraphSections: () => [
      { title: 'Unit Rate (p/kWh)', graphs: [{ id: 'energy-unit-rate', suggestedYMin: 0 }] },
    ],
  },

  UNINTERRUPTIBLE_POWER_SUPPLY: {
    priority: 95,
    icon: faCarBattery,
    group: 'Other',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.isOnBattery, {
        icon: (e) => e.value ? faCarBattery : faPlugCircleBolt,
        title: 'Power Source',
        value: (e) => e.value ? 'Battery' : 'Mains',
        isIssue: (e) => e.value,
      }),
      createCapability(cap.runtimeRemainingMinutes, {
        icon: faHourglassHalf,
        title: 'Runtime',
        value: (e) => `${e.value} min`,
      }),
      createCapability(cap.needsBatteryReplacement, {
        icon: faCarBattery,
        title: 'Battery Health',
        value: (e) => e.value ? 'REPLACE' : 'OK',
        isIssue: (e) => e.value,
      }),
    ],
    getGraphSections: () => [
      { title: 'Runtime Remaining', graphs: [{ id: 'ups-runtime', yMin: 0 }] },
    ],
  },

  CONNECTIVITY: {
    priority: 999,
    icon: faSignal,
    group: 'Other',
    getCapabilityMetrics: (cap) => [
      createCapability(cap.isConnected, {
        icon: faSignal,
        title: 'Connection',
        value: (e) => e.value ? 'Online' : 'Offline',
        iconHighlighted: (e) => !e.value,
        isIssue: (e) => !e.value,
      }),
    ],
  },
};
