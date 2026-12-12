import { z } from 'zod';
import dayjs from '../dayjs';
import { Log, type BooleanEvent, type Device } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';

export const parameters = z.object({
  devices: z.array(z.object({
    deviceName: z.string(),
    delayMinutes: z.number().nonnegative(),
    audience: z.enum(['all', 'admins'])
  })).min(1)
});

export default function ({ devices }: z.infer<typeof parameters>) {
  for (const { deviceName, delayMinutes, audience } of devices) {
    let pendingAlert: ReturnType<typeof setTimeout> | undefined;
    let hasAlerted = false;

    function scheduleOfflineAlert(device: Device, offlineSince: Date) {
      const alertAt = dayjs(offlineSince).add(delayMinutes, 'minute');

      clearTimeout(pendingAlert);
      pendingAlert = setTimeout(createBackgroundTransaction('automations:device-offline-alert:offline', async () => {
        hasAlerted = true;

        await Log.notify({
          severity: 'warning',
          audience,
          devices: [device],
          message: `${device.name} has been offline since ${dayjs(offlineSince).format('HH:mm')}.`
        });
      }), Math.max(alertAt.diff(dayjs()), 0));
    }

    DeviceCapabilityEvents.onConnectivityIsConnectedEnd(
      device => device.name === deviceName,
      createBackgroundTransaction('automations:device-offline-alert:disconnected', async (event: BooleanEvent) => {
        scheduleOfflineAlert(await event.getDevice(), event.end!);
      })
    );

    DeviceCapabilityEvents.onConnectivityIsConnectedStart(
      device => device.name === deviceName,
      createBackgroundTransaction('automations:device-offline-alert:connected', async (event: BooleanEvent) => {
        clearTimeout(pendingAlert);

        if (hasAlerted) {
          hasAlerted = false;

          await Log.notify({
            severity: 'notice',
            audience,
            devices: [await event.getDevice()],
            message: `${deviceName} is back online as of ${dayjs(event.start).format('HH:mm')}.`
          });
        }
      })
    );
  }
}
