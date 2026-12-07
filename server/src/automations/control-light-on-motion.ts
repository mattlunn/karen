import { z } from 'zod';
import dayjs from '../dayjs';
import { timeRange } from './schema';
import { BooleanEvent, Device } from '../models';
import { isWithinTime } from '../helpers/time';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';

const offDelays = new Map();

// Lights this automation turns on report on within ~1.2s of the motion that triggered them.
const MAXIMUM_SECONDS_FROM_MOTION_TO_AUTOMATED_LIGHT_ON = 2;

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
    zone: z.string().nullish()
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
    const states = await Promise.all(sensors.map(async ({ name, zone = null }) => {
      const device = await Device.findByNameOrError(name);
      return device.getMotionSensorCapability(zone).getHasMotion();
    }));

    return states.some(Boolean);
  }

  async function wasTurnedOnByMotion(light: Device): Promise<boolean> {
    const isOnEvent = await light.getLightCapability().getIsOnEvent();

    if (!isOnEvent) {
      return false;
    }

    const since = dayjs(isOnEvent.start).subtract(MAXIMUM_SECONDS_FROM_MOTION_TO_AUTOMATED_LIGHT_ON, 'second').toDate();
    const motionHistories = await Promise.all(sensors.map(async ({ name, zone = null }) => {
      const device = await Device.findByNameOrError(name);
      return device.getMotionSensorCapability(zone).getHasMotionHistory({ since, until: isOnEvent.start });
    }));

    return motionHistories.flat().some((motion) => motion.start >= since);
  }

  async function scheduleOffIfUnoccupied() {
    const myInvocation = Symbol();
    latestInvocationForLight.set(lightName, myInvocation);

    const light = await Device.findByNameOrError(lightName);
    const shouldTurnOff = between.some(({ start, end }) => isWithinTime(start, end))
      && await light.getLightCapability().getIsOn()
      && !await isAnySensorOccupied()
      && await wasTurnedOnByMotion(light);

    if (shouldTurnOff && latestInvocationForLight.get(lightName) === myInvocation) {
      clearTimeout(offDelays.get(lightName));

      offDelays.set(lightName, setTimeout(() => {
        light.getLightCapability().setIsOn(false);
      }, offDelaySeconds * 1000));
    }
  }

  // Off-timers don't survive a restart.
  scheduleOffIfUnoccupied().catch((e) => {
    logger.error(e, `control-light-on-motion: failed to check ${lightName} on startup`);
  });

  for (const { name, zone = null } of sensors) {
    DeviceCapabilityEvents.onMotionSensorHasMotionChanged(
      device => device.name === name,
      createBackgroundTransaction('automations:control-light-on-motion:motion-sensor-changed', async (event: BooleanEvent) => {
        if (event.instanceId !== zone) {
          return;
        }

        const myInvocation = Symbol();
        latestInvocationForLight.set(lightName, myInvocation);

        const sensor = await event.getDevice();

        for (const { start, end, illuminance = null, brightness } of between) {
          if (isWithinTime(start, end)) {
            const light = await Device.findByNameOrError(lightName);
            const lightIsOn = await light.getLightCapability().getIsOn();
            const belowIlluminanceThreshold = lightIsOn || illuminance === null || await sensor.getLightSensorCapability().getIlluminance() < illuminance;
            const lightDesiredOn = await isAnySensorOccupied() && belowIlluminanceThreshold;
            const shouldTurnOff = !lightDesiredOn && lightIsOn && await wasTurnedOnByMotion(light);

            if (latestInvocationForLight.get(lightName) !== myInvocation) {
              // A newer event for this light arrived while we were reading - defer to it.
              return;
            }

            clearTimeout(offDelays.get(lightName));

            if (lightDesiredOn && !lightIsOn) {
              light.getLightCapability().setBrightness(brightness);
            } else if (shouldTurnOff) {
              offDelays.set(lightName, setTimeout(() => {
                light.getLightCapability().setIsOn(false);
              }, offDelaySeconds * 1000));
            }

            break;
          }
        }
      })
    );
  }
}
