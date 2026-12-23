import { z } from 'zod';
import dayjs from '../dayjs';
import bus, { LAST_USER_LEAVES } from '../bus';
import { Device, Log, Stay } from '../models';
import { createBackgroundTransaction } from '../helpers/newrelic';
import scheduleDaily from '../helpers/schedule-daily';
import { timeString } from './schema';

export const parameters = z.object({
  blanketName: z.string(),
  onTime: timeString,
  latestOffTime: timeString,
  months: z.array(z.number().int().min(1).max(12))
});

export default function ({ blanketName, onTime, latestOffTime, months }: z.infer<typeof parameters>) {
  async function turnOffBlanket(reason: string) {
    const blanket = await Device.findByNameOrError(blanketName);

    if (!await blanket.getCapabilityInstance('SWITCH').getIsOn()) {
      return;
    }

    await blanket.getCapabilityInstance('SWITCH').setIsOn(false);

    await Log.notify({
      severity: 'info',
      devices: [blanket],
      message: `Turning off ${blanket.name}, as ${reason}`
    });
  }

  scheduleDaily(createBackgroundTransaction('automations:electric-blanket:turn-on', async () => {
    if (!months.includes(dayjs().month() + 1)) {
      return;
    }

    if (!await Stay.checkIfSomeoneHomeAt(new Date())) {
      return;
    }

    const blanket = await Device.findByNameOrError(blanketName);

    await blanket.getCapabilityInstance('SWITCH').setIsOn(true);

    await Log.notify({
      severity: 'info',
      devices: [blanket],
      message: `Turning on ${blanket.name}, as it is ${onTime}`
    });
  }), onTime);

  scheduleDaily(createBackgroundTransaction('automations:electric-blanket:latest-off', async () => {
    await turnOffBlanket(`it is ${latestOffTime}`);
  }), latestOffTime);

  bus.on(LAST_USER_LEAVES, createBackgroundTransaction('automations:electric-blanket:last-user-leaves', async () => {
    await turnOffBlanket('everyone has left');
  }));
}
