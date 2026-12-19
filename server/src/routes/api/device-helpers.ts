import { Device, NumericEvent, BooleanEvent, StringEvent } from '../../models';
import { EnergyMonitorCapability, ElectricVehicleCapability, COMPUTED_EVENT_TYPES } from '../../models/capabilities';
import { NumericStateApiResponse, BooleanStateApiResponse, EnumStateApiResponse, RestDeviceResponse, CapabilityApiResponse, CapabilityApiResponseBase } from '../../api/types';
import dayjs from '../../dayjs';
import { awaitPromises } from '../../helpers/promises';
import { filterClampAndSortHistory } from '../../helpers/history';

// Averaging across tariffs would blend unrelated rate structures, so per-device
// unit prices and totals only cover the tariff the house is on now.
export const CURRENT_TARIFF_START = dayjs.tz('2026-11-08 00:00', 'Europe/London').toDate();

async function calculateAvgUnitPrice(energyMonitor: EnergyMonitorCapability, since: Date): Promise<number | null> {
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
async function calculatePencePerMile(ev: ElectricVehicleCapability, energyMonitor: EnergyMonitorCapability, since: Date): Promise<number | null> {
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

export async function getCapabilityData(device: Device, capability: string, instanceId: string | null = null): Promise<CapabilityApiResponseBase | null> {
  switch (capability) {
    case 'CAMERA': {
      const now = new Date().toISOString();
      return {
        type: 'CAMERA',
        snapshotUrl: {
          start: now,
          end: null,
          lastReported: now,
          value: `/api/snapshot/${device.providerId}`
        }
      };
    }

    case 'LIGHT_SENSOR': {
      const sensor = device.getLightSensorCapability(instanceId);
      return awaitPromises({
        type: 'LIGHT_SENSOR' as const,
        illuminance: mapNumericState(sensor.getIlluminanceEvent(), device)
      });
    }

    case 'HUMIDITY_SENSOR': {
      const sensor = device.getHumiditySensorCapability(instanceId);
      return awaitPromises({
        type: 'HUMIDITY_SENSOR' as const,
        humidity: mapNumericState(sensor.getHumidityEvent(), device)
      });
    }

    case 'LIGHT': {
      const light = device.getLightCapability(instanceId);
      return awaitPromises({
        type: 'LIGHT' as const,
        isOn: mapBooleanState(light.getIsOnEvent(), device),
        brightness: mapNumericState(light.getBrightnessEvent(), device)
      });
    }

    case 'HEAT_PUMP': {
      const heatPump = device.getHeatPumpCapability(instanceId);

      const [lastLegionellaCycle] = await heatPump.getLegionellaCycles(device.createdAt, new Date(), 1);
      const boostSchedule = heatPump.getDHWBoostSchedule();

      return awaitPromises({
        type: 'HEAT_PUMP' as const,
        mode: mapStringState(heatPump.getModeEvent(), device),
        compressorModulation: mapNumericState(heatPump.getCompressorModulationEvent(), device),
        dhwTemperature: mapNumericState(heatPump.getDHWTemperatureEvent(), device),
        dhwBoost: mapBooleanState(heatPump.getDHWBoostEvent(), device),
        dhwBoostSchedule: boostSchedule && { minutes: boostSchedule.minutes, endsAt: boostSchedule.endsAt.toISOString() },
        dhwMaxChargeTime: mapNumericState(heatPump.getDHWMaxChargeTimeEvent(), device),
        lastLegionellaCycle: lastLegionellaCycle?.toISOString() ?? null,
        plannedDhwRun: heatPump.getPlannedDHWWindow(),
        outsideTemperature: mapNumericState(heatPump.getOutsideTemperatureEvent(), device),
        actualFlowTemperature: mapNumericState(heatPump.getActualFlowTemperatureEvent(), device),
        returnTemperature: mapNumericState(heatPump.getReturnTemperatureEvent(), device),
        systemPressure: mapNumericState(heatPump.getSystemPressureEvent(), device),
        dayPower: mapNumericState(heatPump.getDayPowerEvent(), device),
        dayYield: mapNumericState(heatPump.getDayYieldEvent(), device),
        dayCoP: mapNumericState(heatPump.getDayCoPEvent(), device)
      });
    }

    case 'LOCK': {
      const lock = device.getLockCapability(instanceId);
      return awaitPromises({
        type: 'LOCK' as const,
        isLocked: mapBooleanState(lock.getIsLockedEvent(), device)
      });
    }

    case 'MOTION_SENSOR': {
      const sensor = device.getMotionSensorCapability(instanceId);
      return awaitPromises({
        type: 'MOTION_SENSOR' as const,
        hasMotion: mapBooleanState(sensor.getHasMotionEvent(), device)
      });
    }

    case 'MOTION_SENSOR_SENSITIVITY': {
      const sensor = device.getMotionSensorSensitivityCapability(instanceId);
      return awaitPromises({
        type: 'MOTION_SENSOR_SENSITIVITY' as const,
        sensitivity: mapNumericState(sensor.getSensitivityEvent(), device),
        pendingSensitivity: sensor.getPendingSensitivity()
      });
    }

    case 'TEMPERATURE_SENSOR': {
      const sensor = device.getTemperatureSensorCapability(instanceId);
      return awaitPromises({
        type: 'TEMPERATURE_SENSOR' as const,
        currentTemperature: mapNumericState(sensor.getCurrentTemperatureEvent(), device)
      });
    }

    case 'THERMOSTAT': {
      const thermostat = device.getThermostatCapability(instanceId);
      return awaitPromises({
        type: 'THERMOSTAT' as const,
        targetTemperature: mapNumericState(thermostat.getTargetTemperatureEvent(), device),
        currentTemperature: mapNumericState(thermostat.getCurrentTemperatureEvent(), device),
        isHeating: mapBooleanState(thermostat.getIsOnEvent(), device),
        power: mapNumericState(thermostat.getPowerEvent(), device),
        isPassive: mapBooleanState(thermostat.getIsPassiveEvent(), device)
      });
    }

    case 'BUTTON': {
      const button = device.getButtonCapability(instanceId);
      const now = new Date();
      const startOfToday = dayjs().startOf('day').toDate();

      const [pressedEvent, pressedHistory] = await Promise.all([
        button.getPressedEvent(),
        button.getPressedHistory({ since: device.createdAt, until: now }),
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
      const switchCapability = device.getSwitchCapability(instanceId);
      return awaitPromises({
        type: 'SWITCH' as const,
        isOn: mapBooleanState(switchCapability.getIsOnEvent(), device)
      });
    }

    case 'TELEVISION': {
      const tv = device.getTelevisionCapability(instanceId);
      return awaitPromises({
        type: 'TELEVISION' as const,
        volume: mapNumericState(tv.getVolumeEvent(), device),
        isMuted: mapBooleanState(tv.getIsMutedEvent(), device),
        availableSources: tv.getAvailableSources(),
      });
    }

    case 'MEDIA_PLAYER': {
      const mediaPlayer = device.getMediaPlayerCapability(instanceId);
      return awaitPromises({
        type: 'MEDIA_PLAYER' as const,
        volume: mapNumericState(mediaPlayer.getVolumeEvent(), device),
        isPlaying: mapBooleanState(mediaPlayer.getIsPlayingEvent(), device),
      });
    }

    case 'BATTERY_LEVEL_INDICATOR': {
      const battery = device.getBatteryLevelIndicatorCapability(instanceId);
      return awaitPromises({
        type: 'BATTERY_LEVEL_INDICATOR' as const,
        batteryPercentage: mapNumericState(battery.getBatteryPercentageEvent(), device)
      });
    }

    case 'BATTERY_LOW_INDICATOR': {
      const battery = device.getBatteryLowIndicatorCapability(instanceId);
      return awaitPromises({
        type: 'BATTERY_LOW_INDICATOR' as const,
        isLow: mapBooleanState(battery.getIsBatteryLowEvent(), device)
      });
    }

    case 'ALARM_SENSOR': {
      const sensor = device.getAlarmSensorCapability(instanceId);
      const event = await sensor.getIsTriggeredEvent();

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
      const sensor = device.getContactSensorCapability(instanceId);
      return awaitPromises({
        type: 'CONTACT_SENSOR' as const,
        isOpen: mapBooleanState(sensor.getIsOpenEvent(), device)
      });
    }

    case 'BIN_COLLECTION': {
      const cap = device.getBinCollectionCapability(instanceId);
      const schedule = cap.getScheduleData();
      const next = cap.getNextCollectionDate();

      return {
        type: 'BIN_COLLECTION' as const,
        color: cap.getColor(),
        ...schedule,
        nextCollection: next && { date: dayjs(next.date).format('YYYY-MM-DD'), isOverride: next.isOverride },
      };
    }

    case 'ELECTRIC_VEHICLE': {
      const ev = device.getElectricVehicleCapability(instanceId);
      const pencePerMileSince = new Date(Math.max(
        dayjs().subtract(28, 'day').startOf('day').valueOf(),
        CURRENT_TARIFF_START.getTime(),
        device.createdAt.getTime()
      ));

      return awaitPromises({
        type: 'ELECTRIC_VEHICLE' as const,
        chargePercentage: mapNumericState(ev.getChargePercentageEvent(), device),
        isCharging: mapBooleanState(ev.getIsChargingEvent(), device),
        isCableConnected: mapBooleanState(ev.getIsCableConnectedEvent(), device),
        isAtHome: mapBooleanState(ev.getIsAtHomeEvent(), device),
        isPreheating: mapBooleanState(ev.getIsPreheatingEvent(), device),
        isPrecooling: mapBooleanState(ev.getIsPrecoolingEvent(), device),
        odometer: mapNumericState(ev.getOdometerEvent(), device),
        chargeSchedule: ev.getNextChargeSchedule(),
        pencePerMile: calculatePencePerMile(ev, device.getEnergyMonitorCapability(), pencePerMileSince),
        pencePerMileSince: pencePerMileSince.toISOString(),
      });
    }

    case 'CONNECTIVITY': {
      const conn = device.getConnectivityCapability(instanceId);
      return awaitPromises({
        type: 'CONNECTIVITY' as const,
        isConnected: mapBooleanState(conn.getIsConnectedEvent(), device)
      });
    }

    case 'UNINTERRUPTIBLE_POWER_SUPPLY': {
      const ups = device.getUninterruptiblePowerSupplyCapability(instanceId);
      return awaitPromises({
        type: 'UNINTERRUPTIBLE_POWER_SUPPLY' as const,
        isOnBattery: mapBooleanState(ups.getIsOnBatteryEvent(), device),
        runtimeRemainingMinutes: mapNumericState(ups.getRuntimeRemainingMinutesEvent(), device),
        needsBatteryReplacement: mapBooleanState(ups.getNeedsBatteryReplacementEvent(), device),
      });
    }

    case 'ENERGY_MONITOR': {
      const energyMonitor = device.getEnergyMonitorCapability(instanceId);
      const avgUnitPriceSince = device.createdAt > CURRENT_TARIFF_START ? device.createdAt : CURRENT_TARIFF_START;

      return awaitPromises({
        type: 'ENERGY_MONITOR' as const,
        currentPower: mapNumericState(energyMonitor.getCurrentPowerEvent(), device),
        dayEnergy: mapNumericState(energyMonitor.getDayEnergyEvent(), device),
        dayCost: mapNumericState(energyMonitor.getDayCostEvent(), device),
        avgUnitPrice: calculateAvgUnitPrice(energyMonitor, avgUnitPriceSince),
        avgUnitPriceSince: avgUnitPriceSince.toISOString()
      });
    }

    case 'ENERGY_COST': {
      const energyCost = device.getEnergyCostCapability(instanceId);
      return awaitPromises({
        type: 'ENERGY_COST' as const,
        standingCharge: mapNumericState(energyCost.getStandingChargeEvent(), device)
      });
    }

    case 'APPLIANCE': {
      const appliance = device.getApplianceCapability(instanceId);
      const [isRunning, runsPerWeek, tabletsRemaining] = await Promise.all([
        mapBooleanState(appliance.getIsRunningEvent(), device),
        appliance.getRunsPerWeek(),
        appliance.getTabletsRemaining()
      ]);

      return {
        type: 'APPLIANCE' as const,
        isRunning,
        runsPerWeek,
        tabletsRemaining
      };
    }

    case 'DISHWASHER': {
      const dishwasher = device.getDishwasherCapability(instanceId);
      const run = dishwasher.getScheduledRun();

      return awaitPromises({
        type: 'DISHWASHER' as const,
        scheduledRun: run && {
          start: run.start.toISOString(),
          end: run.end.toISOString(),
          finishBy: run.finishBy.toISOString(),
        },
        isRinseAidLow: mapBooleanState(dishwasher.getIsRinseAidLowEvent(), device),
        isSaltLow: mapBooleanState(dishwasher.getIsSaltLowEvent(), device)
      });
    }

    case 'OVEN': {
      const oven = device.getOvenCapability(instanceId);

      return awaitPromises({
        type: 'OVEN' as const,
        isOn: mapBooleanState(oven.getIsOnEvent(), device),
        targetTemperature: mapNumericState(oven.getTargetTemperatureEvent(), device),
        currentTemperature: mapNumericState(oven.getCurrentTemperatureEvent(), device)
      });
    }

    default:
      return null;
  }
}

export function getLastSeenFromCapabilities(capabilities: CapabilityApiResponse[], fallback: Date): string {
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

export async function mapDeviceToResponse(device: Device): Promise<RestDeviceResponse> {
  const capabilities = device.getCapabilities();
  const capabilityData = (await Promise.all(
    capabilities.flatMap(cap => device.getCapabilityInstances(cap).map(async (instance) => {
      const data = await getCapabilityData(device, cap, instance.id);

      return data && { ...data, instanceId: instance.id, instanceName: instance.name };
    }))
  )).filter((capability) => capability !== null);

  const lastSeen = getLastSeenFromCapabilities(capabilityData, device.createdAt);

  return {
    id: device.id,
    name: device.name,
    manufacturer: device.manufacturer,
    model: device.model,
    provider: device.provider,
    providerId: device.providerId,
    roomId: device.roomId,
    icon: device.icon,
    lastSeen,
    capabilities: capabilityData
  };
}
