import { z } from 'zod';
import dayjs from '../dayjs';
import { BooleanEvent, Device, Log } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import durableTimer from '../helpers/durable-timer';

export const parameters = z.object({
  locks: z.array(z.object({
    lockName: z.string(),
    delaySeconds: z.number().nonnegative(),
    doorSensorName: z.string()
  }))
});

const relocksInProgress = new Map<string, AbortController>();

const relockTimer = durableTimer('auto-relock', async (lockName: string, { doorSensorName }: { doorSensorName: string }) => {
  const [lock, doorSensor] = await Promise.all([
    Device.findByNameOrError(lockName),
    Device.findByNameOrError(doorSensorName)
  ]);

  // The door can open while Karen is down, when nothing is listening to cancel this relock.
  if (await doorSensor.getCapabilityInstance('CONTACT_SENSOR').getIsOpen()) {
    return;
  }

  const controller = new AbortController();

  relocksInProgress.set(lockName, controller);

  try {
    await lock.getCapabilityInstance('LOCK').ensureIsLocked(controller.signal);
  } catch (err) {
    // An abort means a newer unlock (or a door opening) superseded this
    // relock; that's expected, not a failure worth alerting on.
    if (!controller.signal.aborted) {
      await Log.notify({
        severity: 'warning',
        devices: [lock],
        message: `Failed to auto-relock ${lockName}: ${err instanceof Error ? err.message : String(err)}`
      });
    }
  } finally {
    if (relocksInProgress.get(lockName) === controller) {
      relocksInProgress.delete(lockName);
    }
  }
});

function cancelPendingRelock(lockName: string): void {
  relockTimer.cancel(lockName);
  relocksInProgress.get(lockName)?.abort();
  relocksInProgress.delete(lockName);
}

export default function ({ locks }: z.infer<typeof parameters>) {
  for (const { lockName, delaySeconds, doorSensorName } of locks) {
    DeviceCapabilityEvents.onLockIsLockedChanged(
      device => device.name === lockName,
      createBackgroundTransaction('automations:auto-relock:lock-changed', async (event: BooleanEvent) => {
        // Any lock state change supersedes a scheduled relock.
        cancelPendingRelock(lockName);

        // hasEnded() === true means the "locked" event has ended, i.e. the lock is
        // now unlocked. We only ever auto-relock a lock that was left unlocked.
        if (!event.hasEnded()) {
          return;
        }

        // The bolt can only be re-thrown remotely while the door has stayed shut —
        // once opened, the handle must be lifted manually to re-engage. So if the
        // door is already open, there is nothing we can safely do.
        const doorSensor = await Device.findByName(doorSensorName);

        if (doorSensor === null) {
          throw new Error(`Auto-relock for lock '${lockName}' is misconfigured: door sensor '${doorSensorName}' does not exist`);
        }

        if (await doorSensor.getCapabilityInstance('CONTACT_SENSOR').getIsOpen()) {
          return;
        }

        relockTimer.start(lockName, dayjs.duration(delaySeconds, 'second'), { doorSensorName });
      })
    );

    // If the door opens during the unlocked window, cancel the pending relock.
    // Once opened, the lock needs a manual handle-lift and can't be re-thrown
    // remotely, so we never relock this cycle (nor reschedule when it closes).
    DeviceCapabilityEvents.onContactSensorIsOpenStart(
      device => device.name === doorSensorName,
      createBackgroundTransaction('automations:auto-relock:door-opened', async () => {
        cancelPendingRelock(lockName);
      })
    );
  }
}
