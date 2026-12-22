import { z } from 'zod';
import dayjs from '../dayjs';
import { timeRange } from './schema';
import { BooleanEvent, Device } from '../models';
import { isWithinTime } from '../helpers/time';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import durableTimer from '../helpers/durable-timer';
import state from '../state';

const offTimer = durableTimer('control-light-on-motion', async (lightName: string) => {
  const light = await Device.findByNameOrError(lightName);

  await light.getCapabilityInstance('LIGHT').setIsOn(false);
});

function turnedOnByMotionKey(lightName: string): string {
  return `control-light-on-motion.turned-on-by-motion.${lightName}`;
}

// Two sensors in the same group can each fire a motion-changed event around the same time
// (e.g. one motion-end and one motion-start). Every read leading up to the decision is
// side-effect-free, so it's fine for both invocations to run them - but only the one invoked
// last should act, since it's guaranteed to have started after every write that triggered
// the other invocation for this light (that write is what caused the other invocation in the
// first place), so its reads already account for both events.
//
// This is a pure "am I still the last one to have claimed this light" identity check, not a
// time comparison - deliberately not the event's own timestamp value. A capability's
// stateTimestamp is captured before its DB write, not after, so a slow write can leave an
// earlier-starting event with a smaller timestamp than a later-starting one that resolved
// faster - comparing by value would then make the more-informed (later-invoked) handler
// defer to the staler one. A Symbol per invocation sidesteps that: it carries no time
// semantics to misuse, and is unique by construction.
const latestInvocationForLight = new Map<string, symbol>();

export const parameters = z.object({
  sensors: z.array(z.object({
    name: z.string(),
    zone: z.string().optional()
  })),
  lightName: z.string(),
  offDelaySeconds: z.number().nonnegative(),
  between: z.array(timeRange.extend({
    illuminance: z.number().optional(),
    brightness: z.number().min(0).max(100)
  }))
});

export default function ({ sensors, lightName, between, offDelaySeconds }: z.infer<typeof parameters>) {
  // A group of sensors shares one light and one off-timer (keyed by lightName), so - like
  // multiple zones of one presence sensor - re-read every sensor's current state on any change
  // rather than trust only the event that fired, so two sensors changing at once (e.g. one
  // motion-end and one motion-start) are both accounted for in the same decision.
  async function isAnySensorOccupied(): Promise<boolean> {
    const states = await Promise.all(sensors.map(async ({ name, zone }) => {
      const device = await Device.findByNameOrError(name);

      return device.getCapabilityInstance('MOTION_SENSOR', zone).getHasMotion();
    }));

    return states.some(Boolean);
  }

  DeviceCapabilityEvents.onLightIsOnEnd(
    device => device.name === lightName,
    createBackgroundTransaction('automations:control-light-on-motion:light-turned-off', async () => {
      offTimer.cancel(lightName);
      state.delete(turnedOnByMotionKey(lightName));
    })
  );

  for (const { name, zone } of sensors) {
    DeviceCapabilityEvents.onMotionSensorHasMotionChanged(
      device => device.name === name,
      createBackgroundTransaction('automations:control-light-on-motion:motion-sensor-changed', async (event: BooleanEvent) => {
        if (zone !== undefined && event.getCapabilityInstance().providerInstanceName !== zone) {
          return;
        }

        const myInvocation = Symbol();
        latestInvocationForLight.set(lightName, myInvocation);

        const sensor = await Device.findByNameOrError(name);

        for (const { start, end, illuminance = null, brightness } of between) {
          if (isWithinTime(start, end)) {
            const light = await Device.findByNameOrError(lightName);
            const lightIsOn = await light.getCapabilityInstance('LIGHT').getIsOn();
            const belowIlluminanceThreshold = lightIsOn || illuminance === null || await sensor.getCapabilityInstance('LIGHT_SENSOR').getIlluminance() < illuminance;
            const lightDesiredOn = await isAnySensorOccupied() && belowIlluminanceThreshold;

            if (latestInvocationForLight.get(lightName) !== myInvocation) {
              // A newer event for this light arrived while we were reading - defer to it.
              return;
            }

            offTimer.cancel(lightName);

            if (lightDesiredOn && !lightIsOn) {
              state.set(turnedOnByMotionKey(lightName), true);
              light.getCapabilityInstance('LIGHT').setBrightness(brightness);
            } else if (!lightDesiredOn && lightIsOn && state.get<boolean>(turnedOnByMotionKey(lightName)) === true) {
              offTimer.start(lightName, dayjs.duration(offDelaySeconds, 'second'), null);
            }

            break;
          }
        }
      })
    );
  }
}
