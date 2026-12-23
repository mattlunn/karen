import { z } from 'zod';
import dayjs from '../dayjs';
import { BooleanEvent, Device, Log } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';
import sleep from '../helpers/sleep';

const DOUBLE_PRESS_MS = 1000;

// The dimmer toggles its own light about 400ms after each press, which would undo an earlier command.
const DIMMER_SETTLE_MS = 1000;

const CONFIRM_OFF_TIMEOUT_MS = 10000;
const CONFIRM_OFF_POLL_MS = 500;

export const parameters = z.object({
  lightName: z.string(),
  buttonName: z.string(),
  switchNames: z.array(z.string()),
  speakerName: z.string()
});

// Some integrations accept a command for a device they can't reach, so only its reported state shows that it worked.
async function turnOffAndConfirm(device: Device, type: 'LIGHT' | 'SWITCH'): Promise<void> {
  const capability = device.getCapabilityInstance(type);

  if (!await capability.getIsOn()) {
    return;
  }

  await capability.setIsOn(false);

  const giveUpAt = dayjs().add(CONFIRM_OFF_TIMEOUT_MS, 'millisecond');

  while (await capability.getIsOn()) {
    if (dayjs().isAfter(giveUpAt)) {
      throw new Error(`${device.name} is still on`);
    }

    await sleep(CONFIRM_OFF_POLL_MS);
  }
}

export default function ({ lightName, buttonName, switchNames, speakerName }: z.infer<typeof parameters>) {
  let firstPress: { at: Date; wasLightOn: boolean } | null = null;

  async function sayGoodNight() {
    const [lights, switches, speaker] = await Promise.all([
      Device.findByCapabilityType('LIGHT'),
      Promise.all(switchNames.map((name) => Device.findByNameOrError(name))),
      Device.findByNameOrError(speakerName)
    ]);

    const stillOn: Device[] = [];

    async function turnOff(device: Device, type: 'LIGHT' | 'SWITCH') {
      try {
        await turnOffAndConfirm(device, type);
      } catch (e) {
        logger.error(e, `Good night couldn't turn off ${device.name}`);
        stillOn.push(device);
      }
    }

    await Promise.all([
      ...lights.map((light) => turnOff(light, 'LIGHT')),
      ...switches.map((device) => turnOff(device, 'SWITCH'))
    ]);

    const problem = `Good night, but I couldn't turn off ${stillOn.map(({ name }) => name).join(' or ')}`;

    if (stillOn.length > 0) {
      await Log.notify({ severity: 'warning', devices: stillOn, message: `🌙 ${problem}` });
    } else {
      await Log.notify({ severity: 'info', message: '🌙 Good night: everything is off' });
    }

    await speaker.getCapabilityInstance('SPEAKER').emitSound([
      stillOn.length > 0 ? { text: `${problem}.` } : { sound: 'good-night' }
    ]);
  }

  DeviceCapabilityEvents.onButtonPressed(
    device => device.name === lightName,
    createBackgroundTransaction('automations:good-night', async (event: BooleanEvent) => {
      if (event.getCapabilityInstance().providerInstanceName !== buttonName) {
        return;
      }

      const previousPress = firstPress;

      if (previousPress === null || dayjs(event.start).diff(previousPress.at) > DOUBLE_PRESS_MS) {
        const light = await Device.findByNameOrError(lightName);

        firstPress = { at: event.start, wasLightOn: await light.getCapabilityInstance('LIGHT').getIsOn() };
        return;
      }

      firstPress = null;

      if (previousPress.wasLightOn) {
        await sleep(DIMMER_SETTLE_MS);
        await sayGoodNight();
      }
    })
  );
}
