import { ProviderDevice } from '../../models';
import { EnergyMonitorInstance, EnergyCostInstance } from '../../models/capabilities';
import { NumericEvent } from '../../models/event';
import { filterClampAndSortHistory } from '../../helpers/history';
import { calculateWattHours } from '../../helpers/energy';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import dayjs from '../../dayjs';
import logger from '../../logger';

/**
 * Integrates a power history (Watts) against the unit-rate slices that cover
 * the day, returning the cost in pence. Returns null when no rates cover the
 * day so the caller can skip persisting DayCost.
 */
function calculateDayCost(
  powerHistory: NumericEvent[],
  rateHistory: NumericEvent[],
  dayStart: Date,
  dayEnd: Date
): number | null {
  const slices = filterClampAndSortHistory(rateHistory, dayStart, dayEnd, false);

  if (slices.length === 0) {
    return null;
  }

  let pence = 0;

  for (const slice of slices) {
    const clamped = filterClampAndSortHistory(powerHistory, slice.start, slice.end!, false);
    const kWh = calculateWattHours(clamped) / 1000;

    pence += kWh * slice.value;
  }

  return Math.round(pence * 100) / 100;
}

async function storeDailyEnergyForMonitor(
  providerDevice: ProviderDevice,
  energyMonitor: EnergyMonitorInstance,
  energyCost: EnergyCostInstance
): Promise<void> {
  const latestDayEnergy = await energyMonitor.getDayEnergyEvent();
  const now = new Date();
  const today = dayjs(now).startOf('day');
  const startDay = latestDayEnergy !== null
    ? dayjs(latestDayEnergy.lastReported).startOf('day')
    : dayjs(providerDevice.createdAt).startOf('day');

  for (let day = startDay; day.isSameOrBefore(today); day = day.add(1, 'day').startOf('day')) {
    const dayStart = day.toDate();
    const dayEnd = day.isSame(today, 'day') ? now : day.add(1, 'day').startOf('day').toDate();

    if (dayEnd.getTime() <= dayStart.getTime()) {
      continue;
    }

    const powerHistory = await energyMonitor.getCurrentPowerHistory({ since: dayStart, until: dayEnd });
    const clampedPower = filterClampAndSortHistory(powerHistory, dayStart, dayEnd, false);
    const kWh = Math.round(calculateWattHours(clampedPower) / 10) / 100;

    await energyMonitor.setDayEnergyState(kWh, dayStart, now);

    const rateHistory = await energyCost.getUnitRateHistory({ since: dayStart, until: dayEnd });
    const cost = calculateDayCost(powerHistory, rateHistory, dayStart, dayEnd);

    if (cost !== null) {
      await energyMonitor.setDayCostState(cost, dayStart, now);
    }
  }
}

export async function storeDailyEnergy(): Promise<void> {
  const [monitorDevices, costDevices] = await Promise.all([
    ProviderDevice.findByCapabilityType('ENERGY_MONITOR'),
    ProviderDevice.findByCapabilityType('ENERGY_COST'),
  ]);

  if (costDevices.length !== 1) {
    throw new Error(`Expected exactly one EnergyCost device, found ${costDevices.length}`);
  }

  const energyCost = costDevices[0].getCapabilityInstance('ENERGY_COST');

  for (const providerDevice of monitorDevices) {
    for (const instance of providerDevice.getProviderInstances('ENERGY_MONITOR')) {
      try {
        await storeDailyEnergyForMonitor(providerDevice, providerDevice.getCapabilityInstance('ENERGY_MONITOR', instance.providerInstanceId), energyCost);
      } catch (e) {
        logger.error(e, `Failed to store daily energy for ${providerDevice.provider} device ${providerDevice.providerId} (${instance.providerInstanceName ?? 'all'})`);
      }
    }
  }
}

nowAndSetCron(createBackgroundTransaction('energy:daily', storeDailyEnergy), '*/15 * * * *');
