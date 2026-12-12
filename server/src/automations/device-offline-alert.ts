import { z } from 'zod';
import dayjs from '../dayjs';
import { Device, Log, type BooleanEvent } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';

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

    // Pending alerts don't survive a restart; a device already offline past its delay was alerted on before it.
    Device.findByNameOrError(deviceName).then(async (device) => {
      const lastConnected = await device.getConnectivityCapability().getIsConnectedEvent();

      if (lastConnected === null || lastConnected.end === null) {
        return;
      }

      if (dayjs().diff(lastConnected.end, 'minute', true) >= delayMinutes) {
        hasAlerted = true;
      } else {
        scheduleOfflineAlert(device, lastConnected.end);
      }
    }).catch((e) => {
      logger.error(e, `device-offline-alert: failed to check ${deviceName} on startup`);
    });
  }
}
