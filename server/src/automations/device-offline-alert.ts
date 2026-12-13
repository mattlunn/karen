import { z } from 'zod';
import dayjs from '../dayjs';
import { Device, Log, type BooleanEvent } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import durableTimer from '../helpers/durable-timer';
import state from '../state';

export const parameters = z.object({
  devices: z.array(z.object({
    deviceName: z.string(),
    delayMinutes: z.number().nonnegative(),
    audience: z.enum(['all', 'admins'])
  })).min(1)
});

function hasAlertedKey(deviceName: string): string {
  return `device-offline-alert.has-alerted.${deviceName}`;
}

const alertTimer = durableTimer('device-offline-alert', async (deviceName: string, payload: { offlineSince: string; audience: 'all' | 'admins' }) => {
  const device = await Device.findByNameOrError(deviceName);

  state.set(hasAlertedKey(deviceName), true);

  await Log.notify({
    severity: 'warning',
    audience: payload.audience,
    devices: [device],
    message: `${device.name} has been offline since ${dayjs(payload.offlineSince).format('HH:mm')}.`
  });
});

// A device reached through several integrations is only offline once all of them have lost it.
async function isOffline(device: Device): Promise<boolean> {
  const states = await Promise.all(device.getCapabilityInstances('CONNECTIVITY').map((connectivity) => connectivity.getIsConnected()));

  return !states.some(Boolean);
}

export default function ({ devices }: z.infer<typeof parameters>) {
  for (const { deviceName, delayMinutes, audience } of devices) {
    DeviceCapabilityEvents.onConnectivityIsConnectedEnd(
      device => device.name === deviceName,
      createBackgroundTransaction('automations:device-offline-alert:disconnected', async (event: BooleanEvent) => {
        if (!await isOffline(await Device.findByNameOrError(deviceName))) {
          return;
        }

        const offlineSince = event.end!;
        const remainingDelay = Math.max(dayjs(offlineSince).add(delayMinutes, 'minute').diff(dayjs()), 0);

        alertTimer.start(deviceName, dayjs.duration(remainingDelay), { offlineSince: offlineSince.toISOString(), audience });
      })
    );

    DeviceCapabilityEvents.onConnectivityIsConnectedStart(
      device => device.name === deviceName,
      createBackgroundTransaction('automations:device-offline-alert:connected', async (event: BooleanEvent) => {
        alertTimer.cancel(deviceName);

        if (state.get<boolean>(hasAlertedKey(deviceName)) === true) {
          state.delete(hasAlertedKey(deviceName));

          await Log.notify({
            severity: 'notice',
            audience,
            devices: [await Device.findByNameOrError(deviceName)],
            message: `${deviceName} is back online as of ${dayjs(event.start).format('HH:mm')}.`
          });
        }
      })
    );
  }
}
