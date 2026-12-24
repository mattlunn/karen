import { z } from 'zod';
import dayjs from '../dayjs';
import { BooleanEvent, Device, Log } from '../models';
import { DeviceCapabilityEvents, type LightInstance, type SwitchInstance } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';
import sleep from '../helpers/sleep';
import { asyncFilter, joinWithAnd } from '../helpers/array';

// The dimmer toggles its own light about 400ms after each press, which would undo an earlier command.
const DIMMER_SETTLE_MS = 1000;
const DOUBLE_PRESS_MS = 1000;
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

function getUnlocked(locks: Device[]): Promise<Device[]> {
  return asyncFilter(locks, async (lock) => !await lock.getCapabilityInstance('LOCK').getIsLocked());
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
    const [lights, locks, contactSensors, switches, speaker] = await Promise.all([
      Device.findByCapabilityType('LIGHT'),
      Device.findByCapabilityType('LOCK'),
      Device.findByCapabilityType('CONTACT_SENSOR'),
      Promise.all(switchNames.map((name) => Device.findByNameOrError(name))),
      Device.findByNameOrError(speakerName)
    ]);

    const turnedOff = await whichAreOn([
      ...lights.map((device) => ({ device, capability: device.getCapabilityInstance('LIGHT') })),
      ...switches.map((device) => ({ device, capability: device.getCapabilityInstance('SWITCH') }))
    ]);

    const unlocked = await getUnlocked(locks);

    await Promise.all([
      ...turnedOff.map(({ device, capability }) => attempt(device, () => capability.setIsOn(false))),
      ...unlocked.map((lock) => attempt(lock, () => lock.getCapabilityInstance('LOCK').setIsLocked(true))),
      attempt(speaker, () => speaker.getCapabilityInstance('SPEAKER').emitSound([{ sound: 'good-night' }]))
    ]);

    // Success just means the request was accepted, not that it actually worked.
    await sleep(CHECK_AFTER_MS);

    const [stillOnTargets, stillUnlocked, open] = await Promise.all([
      whichAreOn(turnedOff),
      getUnlocked(locks),
      asyncFilter(contactSensors, (sensor) => sensor.getCapabilityInstance('CONTACT_SENSOR').getIsOpen())
    ]);
    const stillOn = stillOnTargets.map(({ device }) => device);
    const problems: string[] = [];

    if (stillOn.length > 0) {
      problems.push(`I couldn't turn off ${stillOn.map(({ name }) => name).join(' or ')}`);
    }

    if (stillUnlocked.length > 0) {
      problems.push(`The ${joinWithAnd(stillUnlocked.map(({ name }) => name))} ${stillUnlocked.length === 1 ? 'is' : 'are'} not locked`);
    }

    if (open.length > 0) {
      problems.push(`The ${joinWithAnd(open.map(({ name }) => name))} ${open.length === 1 ? 'is' : 'are'} open`);
    }

    if (problems.length === 0) {
      await Log.notify({ severity: 'info', message: '🌙 Good night: everything is off, and the doors are shut and locked' });
      return;
    }

    const problem = problems.join('. ');

    await Log.notify({ severity: 'warning', devices: [...stillOn, ...stillUnlocked, ...open], message: `🌙 ${problem}` });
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
