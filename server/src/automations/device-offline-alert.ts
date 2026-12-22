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

async function countLostConnections(deviceName: string): Promise<number> {
  const device = await Device.findByNameOrError(deviceName);
  const latest = await Promise.all(device.getCapabilityInstances('CONNECTIVITY').map((connectivity) => connectivity.getIsConnectedEvent()));

  return latest.filter((event) => event !== null && event.hasEnded()).length;
}

export default function ({ devices }: z.infer<typeof parameters>) {
  for (const { deviceName, delayMinutes, audience } of devices) {
    DeviceCapabilityEvents.onConnectivityIsConnectedEnd(
      device => device.name === deviceName,
      createBackgroundTransaction('automations:device-offline-alert:disconnected', async (event: BooleanEvent) => {
        // The timer started when the first connection was lost.
        if (await countLostConnections(deviceName) > 1) {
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
        if (await countLostConnections(deviceName) > 0) {
          return;
        }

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
