import { Device, NumericEvent, BooleanEvent, StringEvent } from '../../models';
import type { ProviderDevice } from '../../models';
import { EnergyMonitorInstance, ElectricVehicleInstance, COMPUTED_EVENT_TYPES, AnyCapabilityInstance } from '../../models/capabilities';
import { NumericStateApiResponse, BooleanStateApiResponse, EnumStateApiResponse, RestDeviceResponse, CapabilityInstanceApiResponse, CapabilityInstanceApiResponseBase, ProviderDeviceApiResponse } from '../../api/types';
import dayjs from '../../dayjs';
import { awaitPromises } from '../../helpers/promises';
import { filterClampAndSortHistory } from '../../helpers/history';

// Averaging across tariffs would blend unrelated rate structures, so per-device
// unit prices and totals only cover the tariff the house is on now.
export const CURRENT_TARIFF_START = dayjs.tz('2026-11-08 00:00', 'Europe/London').toDate();

async function calculateAvgUnitPrice(energyMonitor: EnergyMonitorInstance, since: Date): Promise<number | null> {
  const until = new Date();
  const [energyHistory, costHistory] = await Promise.all([
    energyMonitor.getDayEnergyHistory({ since, until }),
    energyMonitor.getDayCostHistory({ since, until })
  ]);

  const totalEnergyKwh = energyHistory.reduce((sum, event) => sum + event.value, 0);
  const totalCostPence = costHistory.reduce((sum, event) => sum + event.value, 0);

  return totalEnergyKwh > 0 ? totalCostPence / totalEnergyKwh : null;
}

// Priced per % of battery used rather than per kWh bought, so charge still in the battery isn't spread over the miles.
async function calculatePencePerMile(ev: ElectricVehicleInstance, energyMonitor: EnergyMonitorInstance, since: Date): Promise<number | null> {
  const until = new Date();
  const [odometerHistory, chargeHistory, atHomeHistory, costHistory] = await Promise.all([
    ev.getOdometerHistory({ since, until }),
    ev.getChargePercentageHistory({ since, until }),
    ev.getIsAtHomeHistory({ since, until }),
    energyMonitor.getDayCostHistory({ since, until })
  ]);

  const odometer = filterClampAndSortHistory(odometerHistory, since, until, false);
  const charge = filterClampAndSortHistory(chargeHistory, since, until, false);
  const miles = odometer.length > 0 ? odometer.at(-1)!.value - odometer[0].value : 0;
  const totalCostPence = costHistory.reduce((sum, event) => sum + event.value, 0);
  const isAtHomeAt = (time: Date) => atHomeHistory.some((event) => event.value && event.start <= time && (event.end === null || event.end > time));

  let percentAddedAtHome = 0;
  let percentUsed = 0;

  for (let i = 1; i < charge.length; i++) {
    const delta = charge[i].value - charge[i - 1].value;

    if (delta < 0) {
      percentUsed -= delta;
    } else if (isAtHomeAt(charge[i].start)) {
      percentAddedAtHome += delta;
    }
  }

  if (miles <= 0 || percentAddedAtHome === 0) {
    return null;
  }

  return (totalCostPence / percentAddedAtHome) * percentUsed / miles;
}

export function mapNumericState(eventPromise: Promise<NumericEvent | null>, device: Device): Promise<NumericStateApiResponse> {
  return eventPromise.then(event => {
    if (!event) {
      const createdAt = device.createdAt.toISOString();
      return { start: createdAt, end: null, lastReported: createdAt, value: null, isComputed: false };
    }

    return {
      start: event.start.toISOString(),
      end: event.end?.toISOString() ?? null,
      lastReported: event.lastReported.toISOString(),
      value: event.value,
      isComputed: COMPUTED_EVENT_TYPES.includes(event.type)
    };
  });
}

export function mapBooleanState(eventPromise: Promise<BooleanEvent | null>, device: Device): Promise<BooleanStateApiResponse> {
  return eventPromise.then(event => {
    if (!event) {
      const createdAt = device.createdAt.toISOString();
      return { start: createdAt, end: null, lastReported: createdAt, value: null, isComputed: false };
    }

    if (event.end) {
      return {
        start: event.end.toISOString(),
        end: null,
        lastReported: event.lastReported.toISOString(),
        value: false,
        isComputed: COMPUTED_EVENT_TYPES.includes(event.type)
      };
    }

    return {
      start: event.start.toISOString(),
      end: null,
      lastReported: event.lastReported.toISOString(),
      value: true,
      isComputed: COMPUTED_EVENT_TYPES.includes(event.type)
    };
  });
}

export function mapStringState(eventPromise: Promise<StringEvent | null>, device: Device): Promise<EnumStateApiResponse> {
  return eventPromise.then(event => {
    if (!event) {
      const createdAt = device.createdAt.toISOString();
      return { start: createdAt, end: null, lastReported: createdAt, value: null, isComputed: false };
    }

    return {
      start: event.start.toISOString(),
      end: event.end?.toISOString() ?? null,
      lastReported: event.lastReported.toISOString(),
      value: event.value,
      isComputed: COMPUTED_EVENT_TYPES.includes(event.type)
    };
  });
}

export async function getCapabilityData(device: Device, capability: AnyCapabilityInstance): Promise<CapabilityInstanceApiResponseBase | null> {
  switch (capability.type) {
    case 'CAMERA': {
      const now = new Date().toISOString();
      return {
        type: 'CAMERA',
        snapshotUrl: {
          start: now,
          end: null,
          lastReported: now,
          value: `/api/device/${device.id}/camera/${capability.id}/snapshot`
        }
      };
    }

    case 'LIGHT_SENSOR': {
      return awaitPromises({
        type: 'LIGHT_SENSOR' as const,
        illuminance: mapNumericState(capability.getIlluminanceEvent(), device)
      });
    }

    case 'HUMIDITY_SENSOR': {
      return awaitPromises({
        type: 'HUMIDITY_SENSOR' as const,
        humidity: mapNumericState(capability.getHumidityEvent(), device)
      });
    }

    case 'LIGHT': {
      return awaitPromises({
        type: 'LIGHT' as const,
        isOn: mapBooleanState(capability.getIsOnEvent(), device),
        brightness: mapNumericState(capability.getBrightnessEvent(), device)
      });
    }

    case 'HEAT_PUMP': {
      const [lastLegionellaCycle] = await capability.getLegionellaCycles(device.createdAt, new Date(), 1);
      const boostSchedule = capability.getDHWBoostSchedule();

      return awaitPromises({
        type: 'HEAT_PUMP' as const,
        mode: mapStringState(capability.getModeEvent(), device),
        compressorModulation: mapNumericState(capability.getCompressorModulationEvent(), device),
        dhwTemperature: mapNumericState(capability.getDHWTemperatureEvent(), device),
        dhwBoost: mapBooleanState(capability.getDHWBoostEvent(), device),
        dhwBoostSchedule: boostSchedule && { minutes: boostSchedule.minutes, endsAt: boostSchedule.endsAt.toISOString() },
        dhwMaxChargeTime: mapNumericState(capability.getDHWMaxChargeTimeEvent(), device),
        lastLegionellaCycle: lastLegionellaCycle?.toISOString() ?? null,
        plannedDhwRun: capability.getPlannedDHWWindow(),
        outsideTemperature: mapNumericState(capability.getOutsideTemperatureEvent(), device),
        actualFlowTemperature: mapNumericState(capability.getActualFlowTemperatureEvent(), device),
        returnTemperature: mapNumericState(capability.getReturnTemperatureEvent(), device),
        systemPressure: mapNumericState(capability.getSystemPressureEvent(), device),
        dayPower: mapNumericState(capability.getDayPowerEvent(), device),
        dayYield: mapNumericState(capability.getDayYieldEvent(), device),
        dayCoP: mapNumericState(capability.getDayCoPEvent(), device)
      });
    }

    case 'LOCK': {
      return awaitPromises({
        type: 'LOCK' as const,
        isLocked: mapBooleanState(capability.getIsLockedEvent(), device)
      });
    }

    case 'MOTION_SENSOR': {
      return awaitPromises({
        type: 'MOTION_SENSOR' as const,
        hasMotion: mapBooleanState(capability.getHasMotionEvent(), device)
      });
    }

    case 'MOTION_SENSOR_SENSITIVITY': {
      return awaitPromises({
        type: 'MOTION_SENSOR_SENSITIVITY' as const,
        sensitivity: mapNumericState(capability.getSensitivityEvent(), device),
        pendingSensitivity: capability.getPendingSensitivity()
      });
    }

    case 'TEMPERATURE_SENSOR': {
      return awaitPromises({
        type: 'TEMPERATURE_SENSOR' as const,
        currentTemperature: mapNumericState(capability.getCurrentTemperatureEvent(), device)
      });
    }

    case 'THERMOSTAT': {
      return awaitPromises({
        type: 'THERMOSTAT' as const,
        targetTemperature: mapNumericState(capability.getTargetTemperatureEvent(), device),
        isHeating: mapBooleanState(capability.getIsOnEvent(), device),
        power: mapNumericState(capability.getPowerEvent(), device),
        isPassive: mapBooleanState(capability.getIsPassiveEvent(), device)
      });
    }

    case 'BUTTON': {
      const now = new Date();
      const startOfToday = dayjs().startOf('day').toDate();

      const [pressedEvent, pressedHistory] = await Promise.all([
        capability.getPressedEvent(),
        capability.getPressedHistory({ since: device.createdAt, until: now }),
      ]);

      const totalPresses = pressedHistory.length;
      const pressesToday = pressedHistory.filter(event => event.start >= startOfToday).length;

      return {
        type: 'BUTTON',
        lastPressed: pressedEvent ? {
          start: pressedEvent.start.toISOString(),
          end: pressedEvent.end!.toISOString(),
          lastReported: pressedEvent.lastReported.toISOString(),
          value: Boolean(pressedEvent.value),
        } : null,
        pressesToday,
        totalPresses,
      };
    }

    case 'SPEAKER':
      return { type: 'SPEAKER' };

    case 'SWITCH': {
      return awaitPromises({
        type: 'SWITCH' as const,
        isOn: mapBooleanState(capability.getIsOnEvent(), device)
      });
    }

    case 'TELEVISION': {
      return awaitPromises({
        type: 'TELEVISION' as const,
        volume: mapNumericState(capability.getVolumeEvent(), device),
        isMuted: mapBooleanState(capability.getIsMutedEvent(), device),
        availableSources: capability.getAvailableSources(),
      });
    }

    case 'MEDIA_PLAYER': {
      return awaitPromises({
        type: 'MEDIA_PLAYER' as const,
        volume: mapNumericState(capability.getVolumeEvent(), device),
        isPlaying: mapBooleanState(capability.getIsPlayingEvent(), device),
      });
    }

    case 'BATTERY_LEVEL_INDICATOR': {
      return awaitPromises({
        type: 'BATTERY_LEVEL_INDICATOR' as const,
        batteryPercentage: mapNumericState(capability.getBatteryPercentageEvent(), device)
      });
    }

    case 'BATTERY_LOW_INDICATOR': {
      return awaitPromises({
        type: 'BATTERY_LOW_INDICATOR' as const,
        isLow: mapBooleanState(capability.getIsBatteryLowEvent(), device)
      });
    }

    case 'ALARM_SENSOR': {
      const event = await capability.getIsTriggeredEvent();

      return {
        type: 'ALARM_SENSOR' as const,
        isTriggered: await mapBooleanState(Promise.resolve(event), device),
        lastTriggered: event ? {
          start: event.start.toISOString(),
          end: event.end?.toISOString() ?? null,
          durationSeconds: event.end
            ? Math.round((event.end.getTime() - event.start.getTime()) / 1000)
            : null
        } : null
      };
    }

    case 'CONTACT_SENSOR': {
      return awaitPromises({
        type: 'CONTACT_SENSOR' as const,
        isOpen: mapBooleanState(capability.getIsOpenEvent(), device)
      });
    }

    case 'BIN_COLLECTION': {
      const schedule = capability.getScheduleData();
      const next = capability.getNextCollectionDate();

      return {
        type: 'BIN_COLLECTION' as const,
        color: capability.getColor(),
        ...schedule,
        nextCollection: next && { date: dayjs(next.date).format('YYYY-MM-DD'), isOverride: next.isOverride },
      };
    }

    case 'ELECTRIC_VEHICLE': {
      const pencePerMileSince = new Date(Math.max(
        dayjs().subtract(28, 'day').startOf('day').valueOf(),
        CURRENT_TARIFF_START.getTime(),
        device.createdAt.getTime()
      ));

      return awaitPromises({
        type: 'ELECTRIC_VEHICLE' as const,
        chargePercentage: mapNumericState(capability.getChargePercentageEvent(), device),
        isCharging: mapBooleanState(capability.getIsChargingEvent(), device),
        isCableConnected: mapBooleanState(capability.getIsCableConnectedEvent(), device),
        isAtHome: mapBooleanState(capability.getIsAtHomeEvent(), device),
        isPreheating: mapBooleanState(capability.getIsPreheatingEvent(), device),
        isPrecooling: mapBooleanState(capability.getIsPrecoolingEvent(), device),
        odometer: mapNumericState(capability.getOdometerEvent(), device),
        chargeSchedule: capability.getNextChargeSchedule(),
        pencePerMile: calculatePencePerMile(capability, capability.providerDevice.getCapabilityInstance('ENERGY_MONITOR'), pencePerMileSince),
        pencePerMileSince: pencePerMileSince.toISOString(),
      });
    }

    case 'CONNECTIVITY': {
      return awaitPromises({
        type: 'CONNECTIVITY' as const,
        isConnected: mapBooleanState(capability.getIsConnectedEvent(), device)
      });
    }

    case 'UNINTERRUPTIBLE_POWER_SUPPLY': {
      return awaitPromises({
        type: 'UNINTERRUPTIBLE_POWER_SUPPLY' as const,
        isOnBattery: mapBooleanState(capability.getIsOnBatteryEvent(), device),
        runtimeRemainingMinutes: mapNumericState(capability.getRuntimeRemainingMinutesEvent(), device),
        needsBatteryReplacement: mapBooleanState(capability.getNeedsBatteryReplacementEvent(), device),
      });
    }

    case 'ENERGY_MONITOR': {
      const avgUnitPriceSince = device.createdAt > CURRENT_TARIFF_START ? device.createdAt : CURRENT_TARIFF_START;

      return awaitPromises({
        type: 'ENERGY_MONITOR' as const,
        currentPower: mapNumericState(capability.getCurrentPowerEvent(), device),
        dayEnergy: mapNumericState(capability.getDayEnergyEvent(), device),
        dayCost: mapNumericState(capability.getDayCostEvent(), device),
        avgUnitPrice: calculateAvgUnitPrice(capability, avgUnitPriceSince),
        avgUnitPriceSince: avgUnitPriceSince.toISOString()
      });
    }

    case 'ENERGY_COST': {
      return awaitPromises({
        type: 'ENERGY_COST' as const,
        standingCharge: mapNumericState(capability.getStandingChargeEvent(), device)
      });
    }

    case 'APPLIANCE': {
      const [isRunning, runsPerWeek, tabletsRemaining] = await Promise.all([
        mapBooleanState(capability.getIsRunningEvent(), device),
        capability.getRunsPerWeek(),
        capability.getTabletsRemaining()
      ]);

      return {
        type: 'APPLIANCE' as const,
        isRunning,
        runsPerWeek,
        tabletsRemaining
      };
    }

    case 'DISHWASHER': {
      const run = capability.getScheduledRun();

      return awaitPromises({
        type: 'DISHWASHER' as const,
        scheduledRun: run && {
          start: run.start.toISOString(),
          end: run.end.toISOString(),
          finishBy: run.finishBy.toISOString(),
        },
        isRinseAidLow: mapBooleanState(capability.getIsRinseAidLowEvent(), device),
        isSaltLow: mapBooleanState(capability.getIsSaltLowEvent(), device)
      });
    }

    case 'OVEN': {
      return awaitPromises({
        type: 'OVEN' as const,
        isOn: mapBooleanState(capability.getIsOnEvent(), device),
        targetTemperature: mapNumericState(capability.getTargetTemperatureEvent(), device),
        currentTemperature: mapNumericState(capability.getCurrentTemperatureEvent(), device)
      });
    }

    default:
      return null;
  }
}

export function getLastSeenFromCapabilities(capabilities: CapabilityInstanceApiResponse[], fallback: Date): string {
  let latestDate: string = fallback.toISOString();

  for (const capability of capabilities) {
    // A disconnected state is re-confirmed by the broker or provider, not by the device itself.
    if (capability.type === 'CONNECTIVITY' && !capability.isConnected.value) {
      continue;
    }

    for (const value of Object.values(capability)) {
      if (typeof value === 'object' && value !== null && 'lastReported' in value && !value.isComputed && latestDate < value.lastReported) {
        latestDate = value.lastReported;
      }
    }
  }

  return latestDate;
}

export function mapProviderDeviceToResponse(providerDevice: ProviderDevice): ProviderDeviceApiResponse {
  return {
    id: providerDevice.id,
    provider: providerDevice.provider,
    providerId: providerDevice.providerId,
    manufacturer: providerDevice.manufacturer,
    model: providerDevice.model
  };
}

export async function mapDeviceToResponse(device: Device): Promise<RestDeviceResponse> {
  const room = device.getRoom();
  const capabilityData = (await Promise.all(device.getCapabilityInstances().map(async (capability) => {
    const data = await getCapabilityData(device, capability);

    return data && {
      ...data,
      capabilityInstanceId: capability.id,
      providerDeviceId: capability.providerDevice.id,
      provider: capability.providerDevice.provider,
      providerInstanceName: capability.providerInstanceName
    };
  }))).filter((capability) => capability !== null);

  return {
    id: device.id,
    name: device.name,
    room: room && { id: room.id, name: room.name },
    icon: device.icon,
    lastSeen: getLastSeenFromCapabilities(capabilityData, device.createdAt),
    providerDevices: device.getProviderDevices().map(mapProviderDeviceToResponse),
    capabilityInstances: capabilityData
  };
}
