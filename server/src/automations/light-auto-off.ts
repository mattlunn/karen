import { z } from 'zod';
import dayjs from '../dayjs';
import { Device, Log, type BooleanEvent } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import durableTimer from '../helpers/durable-timer';

export const parameters = z.object({
  lights: z.array(z.object({
    lightName: z.string(),
    offDelayMinutes: z.number().positive()
  })).min(1)
});

const offTimer = durableTimer('light-auto-off', async (lightName: string, { offDelayMinutes }: { offDelayMinutes: number }) => {
  const light = await Device.findByNameOrError(lightName);

  await light.getLightCapability().setIsOn(false);

  await Log.notify({
    severity: 'info',
    devices: [light],
    message: `Turning off ${light.name}, as it has been left on for ${offDelayMinutes} minutes`
  });
});

export default function ({ lights }: z.infer<typeof parameters>) {
  for (const { lightName, offDelayMinutes } of lights) {
    DeviceCapabilityEvents.onLightIsOnChanged(
      device => device.name === lightName,
      createBackgroundTransaction('automations:light-auto-off:light-changed', async (event: BooleanEvent) => {
        if (event.hasEnded()) {
          offTimer.cancel(lightName);
        } else {
          offTimer.start(lightName, dayjs.duration(offDelayMinutes, 'minute'), { offDelayMinutes });
        }
      })
    );
  }
}
