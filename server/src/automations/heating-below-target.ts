import { z } from 'zod';
import dayjs from '../dayjs';
import { Device, Log } from '../models';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { formatDuration } from '../helpers/date';
import { roundTo } from '../helpers/number';
import setCron from '../helpers/set-cron';
import state from '../state';

export const parameters = z.object({
  checkCron: z.string(),
  toleranceDegrees: z.number().nonnegative(),
  durationMinutes: z.number().positive(),
  minimumRiseDegrees: z.number(),
  audience: z.enum(['all', 'admins'])
});

type Reading = { start: Date; end: Date | null; value: number };

function valueAt(readings: Reading[], time: Date): number | undefined {
  return readings.find(reading => reading.start <= time && (reading.end === null || time < reading.end))?.value;
}

// The readings only change at their start times, so checking each of those covers the whole window.
function hasBeenBelowTargetThroughout(temperatures: Reading[], targets: Reading[], since: Date, toleranceDegrees: number): boolean {
  const changeTimes = [since, ...[...temperatures, ...targets].map(reading => reading.start).filter(start => start > since)];

  return changeTimes.every((time) => {
    const temperature = valueAt(temperatures, time);
    const target = valueAt(targets, time);

    return temperature !== undefined && target !== undefined && temperature < target - toleranceDegrees;
  });
}

export function isNotWarmingTowardsTarget(temperatures: Reading[], targets: Reading[], since: Date, until: Date, toleranceDegrees: number, minimumRiseDegrees: number): boolean {
  return hasBeenBelowTargetThroughout(temperatures, targets, since, toleranceDegrees)
    && valueAt(temperatures, until)! - valueAt(temperatures, since)! < minimumRiseDegrees;
}

function belowSinceKey(device: Device): string {
  return `heating-below-target.below-since.${device.id}`;
}

export default function ({ checkCron, toleranceDegrees, durationMinutes, minimumRiseDegrees, audience }: z.infer<typeof parameters>) {
  setCron(createBackgroundTransaction('automations:heating-below-target', async () => {
    const until = new Date();
    const since = dayjs(until).subtract(durationMinutes, 'minute').toDate();
    const belowTarget: { device: Device; description: string }[] = [];
    const backToTarget: { device: Device; description: string }[] = [];
    const heatPumpModes = await Promise.all((await Device.findByCapability('HEAT_PUMP')).map(heatPump => heatPump.getHeatPumpCapability().getModeHistory({ since, until })));
    // Heating hot water takes the heat pump away from the rooms, which then cool through no fault of the heating.
    const hasHeatedHotWater = heatPumpModes.flat().some(mode => mode.value === 'DHW');

    for (const device of await Device.findByCapability('THERMOSTAT')) {
      const thermostat = device.getThermostatCapability();
      const belowSince = state.get<string>(belowSinceKey(device));

      if (belowSince === undefined) {
        if (hasHeatedHotWater || await thermostat.getIsPassive()) {
          continue;
        }

        const [temperatures, targets] = await Promise.all([
          thermostat.getCurrentTemperatureHistory({ since, until }),
          thermostat.getTargetTemperatureHistory({ since, until })
        ]);

        if (isNotWarmingTowardsTarget(temperatures, targets, since, until, toleranceDegrees, minimumRiseDegrees)) {
          state.set(belowSinceKey(device), since.toISOString());
          belowTarget.push({ device, description: `${device.name} at ${roundTo(valueAt(temperatures, until)!, 1)}° (target ${valueAt(targets, until)}°)` });
        }
      } else {
        const [temperature, target] = await Promise.all([thermostat.getCurrentTemperature(), thermostat.getTargetTemperature()]);

        if (temperature >= target - toleranceDegrees) {
          state.delete(belowSinceKey(device));
          backToTarget.push({ device, description: `${device.name} (after ${formatDuration(dayjs(until).diff(belowSince, 'second'))})` });
        }
      }
    }

    if (belowTarget.length > 0) {
      await Log.notify({
        severity: 'warning',
        audience,
        devices: belowTarget.map(({ device }) => device),
        message: `Not warming up towards target over the last ${formatDuration(durationMinutes * 60)}: ${belowTarget.map(({ description }) => description).join(', ')}.`
      });
    }

    if (backToTarget.length > 0) {
      await Log.notify({
        severity: 'notice',
        audience,
        devices: backToTarget.map(({ device }) => device),
        message: `✅ Back to target: ${backToTarget.map(({ description }) => description).join(', ')}.`
      });
    }
  }), checkCron);
}
