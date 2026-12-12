import { z } from 'zod';
import dayjs from '../dayjs';
import { Device, Log, type BooleanEvent } from '../models';
import { DeviceCapabilityEvents, capabilityNames } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';

const alertSettings = {
  delayMinutes: z.number().nonnegative(),
  audience: z.enum(['all', 'admins'])
};

export const parameters = z.object({
  // A device gets the first alert that matches it, so list device-specific alerts before capability-wide ones.
  alerts: z.array(z.union([
    z.strictObject({ deviceName: z.string(), ...alertSettings }),
    z.strictObject({ capability: z.enum(capabilityNames), ...alertSettings })
  ])).min(1)
});

type Alert = z.infer<typeof parameters>['alerts'][number];

export default function ({ alerts }: z.infer<typeof parameters>) {
  const pendingAlerts = new Map<number, ReturnType<typeof setTimeout>>();
  const alertedDeviceIds = new Set<number>();

  function findAlert(device: Device): Alert | undefined {
    return alerts.find(alert => 'deviceName' in alert ? alert.deviceName === device.name : device.getCapabilities().includes(alert.capability));
  }

  function scheduleOfflineAlert(device: Device, alert: Alert, offlineSince: Date) {
    const alertAt = dayjs(offlineSince).add(alert.delayMinutes, 'minute');

    clearTimeout(pendingAlerts.get(device.id));
    pendingAlerts.set(device.id, setTimeout(createBackgroundTransaction('automations:device-offline-alert:offline', async () => {
      pendingAlerts.delete(device.id);
      alertedDeviceIds.add(device.id);

      await Log.notify({
        severity: 'warning',
        audience: alert.audience,
        devices: [device],
        message: `${device.name} has been offline since ${dayjs(offlineSince).format('HH:mm')}.`
      });
    }), Math.max(alertAt.diff(dayjs()), 0)));
  }

  DeviceCapabilityEvents.onConnectivityIsConnectedEnd(
    device => findAlert(device) !== undefined,
    createBackgroundTransaction('automations:device-offline-alert:disconnected', async (event: BooleanEvent) => {
      const device = await event.getDevice();

      scheduleOfflineAlert(device, findAlert(device)!, event.end!);
    })
  );

  DeviceCapabilityEvents.onConnectivityIsConnectedStart(
    device => findAlert(device) !== undefined,
    createBackgroundTransaction('automations:device-offline-alert:connected', async (event: BooleanEvent) => {
      const device = await event.getDevice();
      const alert = findAlert(device)!;

      clearTimeout(pendingAlerts.get(device.id));
      pendingAlerts.delete(device.id);

      if (alertedDeviceIds.delete(device.id)) {
        await Log.notify({
          severity: 'notice',
          audience: alert.audience,
          devices: [device],
          message: `${device.name} is back online as of ${dayjs(event.start).format('HH:mm')}.`
        });
      }
    })
  );

  // Pending alerts don't survive a restart; a device already offline past its delay was alerted on before it.
  Device.findAll().then(async (devices) => {
    for (const device of devices) {
      const alert = findAlert(device);

      if (alert === undefined) {
        continue;
      }

      const lastConnected = await device.getConnectivityCapability().getIsConnectedEvent();

      if (lastConnected === null || lastConnected.end === null) {
        continue;
      }

      if (dayjs().diff(lastConnected.end, 'minute', true) >= alert.delayMinutes) {
        alertedDeviceIds.add(device.id);
      } else {
        scheduleOfflineAlert(device, alert, lastConnected.end);
      }
    }
  }).catch((e) => {
    logger.error(e, 'device-offline-alert: failed to check devices on startup');
  });
}
