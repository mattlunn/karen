import { DeviceCapabilityEvents, LockBaseCapability } from './capabilities.gen';
import { BooleanEvent } from '..';

export class LockCapability extends LockBaseCapability {
  async ensureIsLocked(abortSignal: AbortSignal): Promise<void> {
    if (await this.getIsLocked()) {
      return;
    }

    return new Promise((res, rej) => {
      function cleanup() {
        DeviceCapabilityEvents.offLockIsJammed(doorJammedHandler);
        DeviceCapabilityEvents.offLockIsLockedStart(doorLockedHandler);
      }

      const doorJammedHandler = (e: BooleanEvent) => {
        if (e.capabilityInstanceId === this.id) {
          cleanup();
          rej(new Error('Lock is jammed'));
        }
      };

      const doorLockedHandler = (e: BooleanEvent) => {
        if (e.capabilityInstanceId === this.id) {
          cleanup();
          res();
        }
      };

      abortSignal.addEventListener('abort', () => {
        cleanup();
        rej(abortSignal.reason);
      });

      DeviceCapabilityEvents.onLockIsJammed(doorJammedHandler);
      DeviceCapabilityEvents.onLockIsLockedStart(doorLockedHandler);

      this.setIsLocked(true);
    });
  }
}