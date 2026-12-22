import { z } from 'zod';
import { BooleanEvent, Device, Log } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { normalizeTime } from '../helpers/time';
import dayjs from '../dayjs';
import { timeString } from './schema';

export const parameters = z.object({
  buttonName: z.string(),
  dishwasherName: z.string(),
  // Keyed by button name, e.g. `Button 1`.
  finishTimes: z.record(z.string(), timeString),
});

function finishByFor(finishTime: string, now: Date): Date {
  const today = normalizeTime(finishTime, now);

  return (today.isAfter(now) ? today : normalizeTime(finishTime, dayjs(now).add(1, 'day').toDate())).toDate();
}

export default function ({ buttonName, dishwasherName, finishTimes }: z.infer<typeof parameters>) {
  DeviceCapabilityEvents.onButtonPressed(
    device => device.name === buttonName,
    createBackgroundTransaction('automations:dishwasher', async (event: BooleanEvent) => {
      const button = event.getCapabilityInstance().providerInstanceName;
      const finishTime = button === null ? undefined : finishTimes[button];

      if (finishTime === undefined) {
        throw new Error(`${buttonName} ${button ?? '(unnamed button)'} has no finish time configured`);
      }

      let device: Device | null = null;

      try {
        device = await Device.findByNameOrError(dishwasherName);

        const dishwasher = device.getCapabilityInstance('DISHWASHER');
        const run = await dishwasher.scheduleToFinishBy(finishByFor(finishTime, new Date()));
        const [isSaltLow, isRinseAidLow] = await Promise.all([dishwasher.getIsSaltLow(), dishwasher.getIsRinseAidLow()]);
        const lowSupplies = [isSaltLow && 'salt', isRinseAidLow && 'rinse aid'].filter(supply => supply !== false);
        let message = `🍽️ Dishwasher starts at ${dayjs(run.start).format('HH:mm')}, done at ${dayjs(run.end).format('HH:mm')}.`;

        if (lowSupplies.length > 0) {
          message = `⚠️ ${message} The ${lowSupplies.join(' and ')} ${lowSupplies.length > 1 ? 'are' : 'is'} low.`;
        }

        await Log.notify({
          severity: 'notice',
          devices: [device],
          message
        });
      } catch (err) {
        await Log.notify({
          severity: 'warning',
          devices: device === null ? [] : [device],
          message: `🍽️ Couldn't schedule the dishwasher: ${(err as Error).message}`
        });
      }
    })
  );
}
