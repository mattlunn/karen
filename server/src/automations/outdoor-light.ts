import { z } from 'zod';
import dayjs from '../dayjs';
import { timeRange } from './schema';
import { BooleanEvent, Device } from '../models';
import { isWithinTime } from '../helpers/time';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import durableTimer from '../helpers/durable-timer';

export const parameters = timeRange.extend({
  lightName: z.string(),
  motionSensorNames: z.array(z.string()),
  exits: z.array(z.object({
    doorName: z.string(),
    insideMotionSensorName: z.string()
  })),
  offDelayMinutes: z.number().positive()
});

const offTimer = durableTimer('outdoor-light', async (lightName: string) => {
  const light = await Device.findByNameOrError(lightName);

  await light.getCapabilityInstance('LIGHT').setIsOn(false);
});

export default function ({ lightName, start, end, motionSensorNames, exits, offDelayMinutes }: z.infer<typeof parameters>) {
  function restartOffTimer() {
    offTimer.start(lightName, dayjs.duration(offDelayMinutes, 'minute'), null);
  }

  async function setDesiredLightState(canTurnOn: boolean) {
    const light = await Device.findByNameOrError(lightName);

    if (await light.getCapabilityInstance('LIGHT').getIsOn()) {
      restartOffTimer();
    } else if (canTurnOn && isWithinTime(start, end)) {
      await light.getCapabilityInstance('LIGHT').setIsOn(true);
    }
  }

  DeviceCapabilityEvents.onLightIsOnChanged(
    device => device.name === lightName,
    createBackgroundTransaction('automations:outdoor-light:light-changed', async (event: BooleanEvent) => {
      if (event.hasEnded()) {
        offTimer.cancel(lightName);
      } else {
        restartOffTimer();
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
        if (await insideMotionSensor.getCapabilityInstance('MOTION_SENSOR').getHasMotion()) {
          await setDesiredLightState(true);
        }
      })
    );
  }
}
