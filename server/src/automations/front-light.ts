import { z } from 'zod';
import dayjs from '../dayjs';
import { timeRange } from './schema';
import bus, { STAY_START } from '../bus';
import { isWithinTime } from '../helpers/time';
import { Device } from '../models';
import { createBackgroundTransaction } from '../helpers/newrelic';
import durableTimer from '../helpers/durable-timer';

const TIMER_KEY = 'arrival';

const offTimer = durableTimer('front-light', async (_key: string, lightNamesToTurnOff: string[]) => {
  const devices = await Promise.all(lightNamesToTurnOff.map(lightName => Device.findByNameOrError(lightName)));

  await Promise.all(devices.map(device => device.getCapabilityInstance('LIGHT').setIsOn(false)));
});

export const parameters = timeRange.extend({
  offDelayInMinutes: z.number().nonnegative(),
  lightNames: z.array(z.string())
});

export default function ({ offDelayInMinutes, start, end, lightNames }: z.infer<typeof parameters>) {
  bus.on(STAY_START, createBackgroundTransaction('automations:front-light:stay-start', async () => {
    if (isWithinTime(start, end)) {
      const devices = await Promise.all(lightNames.map(lightName => Device.findByNameOrError(lightName)));

      // Carried over from a pending turn-off (e.g. two people arriving within offDelayInMinutes of each
      // other), so restarting the timer doesn't drop the lights an earlier arrival turned on.
      const lightNamesToTurnOff = new Set(offTimer.getPendingPayload(TIMER_KEY));

      for (const device of devices) {
        if (!await device.getCapabilityInstance('LIGHT').getIsOn()) {
          device.getCapabilityInstance('LIGHT').setIsOn(true);
          lightNamesToTurnOff.add(device.name);
        }
      }

      offTimer.start(TIMER_KEY, dayjs.duration(offDelayInMinutes, 'minute'), [...lightNamesToTurnOff]);
    }
  }));
}
