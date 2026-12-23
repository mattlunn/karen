import { z } from 'zod';
import dayjs from '../dayjs';
import { BooleanEvent, Device, Log } from '../models';
import { DeviceCapabilityEvents, type LightInstance, type SwitchInstance } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';
import sleep from '../helpers/sleep';

const DOUBLE_PRESS_MS = 1000;

// The dimmer toggles its own light about 400ms after each press, which would undo an earlier command.
const DIMMER_SETTLE_MS = 1000;

const CHECK_AFTER_MS = 10000;

export const parameters = z.object({
  lightName: z.string(),
  buttonName: z.string(),
  switchNames: z.array(z.string()),
  speakerName: z.string()
});

type Target = { device: Device; capability: LightInstance | SwitchInstance };

async function whichAreOn(targets: Target[]): Promise<Target[]> {
  const states = await Promise.all(targets.map(({ capability }) => capability.getIsOn()));

  return targets.filter((_, i) => states[i]);
}

async function attempt(device: Device, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (e) {
    logger.error(e, `Good night failed for ${device.name}`);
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

    const turnedOff = await whichAreOn([
      ...lights.map((device) => ({ device, capability: device.getCapabilityInstance('LIGHT') })),
      ...switches.map((device) => ({ device, capability: device.getCapabilityInstance('SWITCH') }))
    ]);

    await Promise.all([
      ...turnedOff.map(({ device, capability }) => attempt(device, () => capability.setIsOn(false))),
      attempt(speaker, () => speaker.getCapabilityInstance('SPEAKER').emitSound([{ sound: 'good-night' }]))
    ]);

    // Success just means the request to turn off was accepted, not that it actually worked.
    await sleep(CHECK_AFTER_MS);

    const stillOn = (await whichAreOn(turnedOff)).map(({ device }) => device);

    if (stillOn.length === 0) {
      await Log.notify({ severity: 'info', message: '🌙 Good night: everything is off' });
      return;
    }

    const problem = `I couldn't turn off ${stillOn.map(({ name }) => name).join(' or ')}`;

    await Log.notify({ severity: 'warning', devices: stillOn, message: `🌙 ${problem}` });
    await speaker.getCapabilityInstance('SPEAKER').emitSound([{ text: `${problem}.` }]);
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
