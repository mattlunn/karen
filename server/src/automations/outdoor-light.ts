import { z } from 'zod';
import dayjs from '../dayjs';
import { timeRange } from './schema';
import { BooleanEvent, Device } from '../models';
import { isWithinTime } from '../helpers/time';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';

export const parameters = timeRange.extend({
  lightName: z.string(),
  motionSensorNames: z.array(z.string()),
  exits: z.array(z.object({
    doorName: z.string(),
    insideMotionSensorName: z.string()
  })),
  offDelayMinutes: z.number().positive()
});

export default function ({ lightName, start, end, motionSensorNames, exits, offDelayMinutes }: z.infer<typeof parameters>) {
  let offTimeout: ReturnType<typeof setTimeout> | undefined;

  function restartOffTimer(light: Device) {
    clearTimeout(offTimeout);

    offTimeout = setTimeout(createBackgroundTransaction('automations:outdoor-light:turn-off', async () => {
      await light.getLightCapability().setIsOn(false);
    }), dayjs.duration(offDelayMinutes, 'minute').asMilliseconds());
  }

  async function setDesiredLightState(canTurnOn: boolean) {
    const light = await Device.findByNameOrError(lightName);

    if (await light.getLightCapability().getIsOn()) {
      restartOffTimer(light);
    } else if (canTurnOn && isWithinTime(start, end)) {
      await light.getLightCapability().setIsOn(true);
    }
  }

  // Off-timers don't survive a restart.
  setDesiredLightState(false).catch((e) => {
    logger.error(e, `outdoor-light: failed to check ${lightName} on startup`);
  });

  DeviceCapabilityEvents.onLightIsOnChanged(
    device => device.name === lightName,
    createBackgroundTransaction('automations:outdoor-light:light-changed', async (event: BooleanEvent) => {
      clearTimeout(offTimeout);

      if (!event.hasEnded()) {
        restartOffTimer(await event.getDevice());
      }
    })
  );

  DeviceCapabilityEvents.onMotionSensorHasMotionChanged(
    device => motionSensorNames.includes(device.name),
    createBackgroundTransaction('automations:outdoor-light:motion-changed', async (event: BooleanEvent) => {
      await setDesiredLightState(!event.hasEnded());
    })
  );

  for (const { doorName, insideMotionSensorName } of exits) {
    DeviceCapabilityEvents.onContactSensorIsOpenStart(
      device => device.name === doorName,
      createBackgroundTransaction('automations:outdoor-light:door-opened', async () => {
        const insideMotionSensor = await Device.findByNameOrError(insideMotionSensorName);

        // Motion inside as the door opens means someone is heading out, rather than coming in.
        if (await insideMotionSensor.getMotionSensorCapability().getHasMotion()) {
          await setDesiredLightState(true);
        }
      })
    );
  }
}
