import type { Duration } from 'dayjs/plugin/duration';
import dayjs, { Dayjs } from '../dayjs';
import state from '../state';
import logger from '../logger';
import { createBackgroundTransaction } from './newrelic';

const definedNames = new Set<string>();

type StoredTimer<P> = { fireAt: string; payload: P };

// Only the key and the JSON payload survive a restart, so define timers at module scope, and have the handler fetch what it needs afresh.
export default function durableTimer<P = void>(name: string, handler: (key: string, payload: P) => Promise<void>) {
  if (definedNames.has(name)) {
    throw new Error(`Durable timer '${name}' is already defined`);
  }

  definedNames.add(name);

  const prefix = `timer:${name}:`;
  const pending = new Map<string, { timeout: ReturnType<typeof setTimeout>; payload: P }>();

  const fire = createBackgroundTransaction(`durable-timer:${name}`, async (key: string, payload: P) => {
    pending.delete(key);
    state.delete(prefix + key);

    await handler(key, payload);
  });

  function arm(key: string, fireAt: Dayjs, payload: P) {
    clearTimeout(pending.get(key)?.timeout);
    pending.set(key, { timeout: setTimeout(() => fire(key, payload), Math.max(fireAt.diff(dayjs()), 0)), payload });
  }

  for (const stateKey of state.keysStartingWith(prefix)) {
    try {
      const { fireAt, payload }: StoredTimer<P> = JSON.parse(state.getOrThrow(stateKey));

      arm(stateKey.slice(prefix.length), dayjs(fireAt), payload);
    } catch (e) {
      logger.error(e, `Discarding unreadable durable timer ${stateKey}`);
      state.delete(stateKey);
    }
  }

  return {
    start(key: string, delay: Duration, payload: P) {
      const fireAt = dayjs().add(delay.asMilliseconds(), 'millisecond');
      const stored: StoredTimer<P> = { fireAt: fireAt.toISOString(), payload };

      state.set(prefix + key, JSON.stringify(stored));
      arm(key, fireAt, payload);
    },

    cancel(key: string) {
      const timer = pending.get(key);

      // Every stored timer is re-armed at definition, so one that isn't pending in memory has nothing on disk either.
      if (timer === undefined) {
        return;
      }

      clearTimeout(timer.timeout);
      pending.delete(key);
      state.delete(prefix + key);
    },

    isPending(key: string): boolean {
      return pending.has(key);
    },

    getPendingPayload(key: string): P | undefined {
      return pending.get(key)?.payload;
    }
  };
}

// Call only once every module that defines a timer has loaded, or it deletes their timers too.
export function deleteUndefinedTimers(): void {
  for (const stateKey of state.keysStartingWith('timer:')) {
    const [, name] = stateKey.split(':');

    if (!definedNames.has(name)) {
      logger.warn(`Deleting durable timer ${stateKey}, as nothing defines '${name}'`);
      state.delete(stateKey);
    }
  }
}
