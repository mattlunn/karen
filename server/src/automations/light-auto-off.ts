import { z } from 'zod';
import dayjs from '../dayjs';
import { Device, Log, type BooleanEvent } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import durableTimer from '../helpers/durable-timer';

export const parameters = z.object({
  lights: z.array(z.object({
    lightName: z.string(),
    offDelayMinutes: z.number().positive(),
    motionSensors: z.array(z.object({
      name: z.string(),
      zone: z.string().optional()
    })).optional()
  })).min(1)
});

type MotionSensors = NonNullable<z.infer<typeof parameters>['lights'][number]['motionSensors']>;

const offTimer = durableTimer('light-auto-off', async (lightName: string, { offDelayMinutes, isMotionAware }: { offDelayMinutes: number; isMotionAware?: boolean }) => {
  const light = await Device.findByNameOrError(lightName);

  await light.getCapabilityInstance('LIGHT').setIsOn(false);

  const reason = isMotionAware ? 'there has been no motion' : 'it has been left on';

  await Log.notify({
    severity: 'info',
    devices: [light],
    message: `Turning off ${light.name}, as ${reason} for ${offDelayMinutes} minutes`
  });
});

async function isAnySensorDetectingMotion(motionSensors: MotionSensors): Promise<boolean> {
  const states = await Promise.all(motionSensors.map(async ({ name, zone }) => {
    const device = await Device.findByNameOrError(name);

    return device.getCapabilityInstance('MOTION_SENSOR', zone).getHasMotion();
  }));

  return states.some(Boolean);
}

export default function ({ lights }: z.infer<typeof parameters>) {
  for (const { lightName, offDelayMinutes, motionSensors = [] } of lights) {
    const isMotionAware = motionSensors.length > 0;

    async function startTimerUnlessMotion() {
      if (await isAnySensorDetectingMotion(motionSensors)) {
        offTimer.cancel(lightName);
      } else {
        offTimer.start(lightName, dayjs.duration(offDelayMinutes, 'minute'), { offDelayMinutes, isMotionAware });
      }
    }

    DeviceCapabilityEvents.onLightIsOnChanged(
      device => device.name === lightName,
      createBackgroundTransaction('automations:light-auto-off:light-changed', async (event: BooleanEvent) => {
        if (event.hasEnded()) {
          offTimer.cancel(lightName);
        } else {
          await startTimerUnlessMotion();
        }
      })
    );

    for (const { name, zone } of motionSensors) {
      DeviceCapabilityEvents.onMotionSensorHasMotionChanged(
        device => device.name === name,
        createBackgroundTransaction('automations:light-auto-off:motion-changed', async (event: BooleanEvent) => {
          if (zone !== undefined && event.getCapabilityInstance().providerInstanceName !== zone) {
            return;
          }

          const light = await Device.findByNameOrError(lightName);

          if (await light.getCapabilityInstance('LIGHT').getIsOn()) {
            await startTimerUnlessMotion();
          }
        })
      );
    }
  }
}
