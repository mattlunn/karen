import { z } from 'zod';
import dayjs from '../dayjs';
import { BooleanEvent, Device, Log } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';
import sleep from '../helpers/sleep';
import { isWithinTime } from '../helpers/time';
import { timeString } from './schema';

const DOUBLE_PRESS_MS = 1000;

// The dimmer toggles its own light about 400ms after each press, which would undo an earlier command.
const DIMMER_SETTLE_MS = 1000;

export const parameters = z.object({
  lightName: z.string(),
  buttonName: z.string(),
  switchNames: z.array(z.string()),
  speakerName: z.string(),
  start: timeString,
  end: timeString
});

async function turnOffIfOn(device: Device, type: 'LIGHT' | 'SWITCH'): Promise<void> {
  const capability = device.getCapabilityInstance(type);

  if (await capability.getIsOn()) {
    await capability.setIsOn(false);
  }
}

export default function ({ lightName, buttonName, switchNames, speakerName, start, end }: z.infer<typeof parameters>) {
  let firstPress: { at: Date; wasLightOn: Promise<boolean> } | null = null;

  async function sayGoodNight() {
    const [lights, switches, speaker] = await Promise.all([
      Device.findByCapabilityType('LIGHT'),
      Promise.all(switchNames.map((name) => Device.findByNameOrError(name))),
      Device.findByNameOrError(speakerName)
    ]);

    const failed: Device[] = [];

    async function attempt(device: Device, action: () => Promise<void>) {
      try {
        await action();
      } catch (e) {
        logger.error(e, `Good night didn't work for ${device.name}`);
        failed.push(device);
      }
    }

    await Promise.all([
      ...lights.map((light) => attempt(light, () => turnOffIfOn(light, 'LIGHT'))),
      ...switches.map((device) => attempt(device, () => turnOffIfOn(device, 'SWITCH')))
    ]);

    await attempt(speaker, () => speaker.getCapabilityInstance('SPEAKER').emitSound([{ sound: 'good-night' }]));

    if (failed.length > 0) {
      await Log.notify({
        severity: 'warning',
        devices: failed,
        message: `🌙 Good night didn't work for ${failed.map(({ name }) => name).join(', ')}`
      });
    } else {
      await Log.notify({ severity: 'info', message: '🌙 Good night: everything is off' });
    }
  }

  DeviceCapabilityEvents.onButtonPressed(
    device => device.name === lightName,
    createBackgroundTransaction('automations:good-night', async (event: BooleanEvent) => {
      if (event.getCapabilityInstance().providerInstanceName !== buttonName) {
        return;
      }

      const previousPress = firstPress;

      if (previousPress === null || dayjs(event.start).diff(previousPress.at) > DOUBLE_PRESS_MS) {
        const wasLightOn = Device.findByNameOrError(lightName).then((light) => light.getCapabilityInstance('LIGHT').getIsOn());

        firstPress = { at: event.start, wasLightOn };
        await wasLightOn;
        return;
      }

      firstPress = null;

      if (await previousPress.wasLightOn && isWithinTime(start, end, event.start)) {
        await sleep(DIMMER_SETTLE_MS);
        await sayGoodNight();
      }
    })
  );
}
