import { readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import dayjs from '../dayjs';
import { createStateDirectory, emptyStateDirectory, stopKaren } from '../testing/fake-restart';

const mockStateDirectory = createStateDirectory();

jest.mock('../state', () => {
  const { StateStore } = jest.requireActual('../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../logger', () => ({ error: jest.fn(), warn: jest.fn() }));
jest.mock('./newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));

type DurableTimerModule = typeof import('./durable-timer');

// A fresh module registry stands in for a restart: nothing in memory survives, only the state directory.
function startKaren(): DurableTimerModule {
  let module: DurableTimerModule;

  jest.isolateModules(() => {
    module = require('./durable-timer');
  });

  return module!;
}

function storedKeys() {
  return readdirSync(mockStateDirectory).sort();
}

describe('durableTimer', () => {
  beforeEach(() => {
    jest.useFakeTimers();

    emptyStateDirectory(mockStateDirectory);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('calls the handler with the key and payload once the delay has passed, then forgets the timer', async () => {
    const handler = jest.fn(async () => {});
    const timer = startKaren().default<{ brightness: number }>('light-off', handler);

    timer.start('Light A', dayjs.duration(10, 'minute'), { brightness: 40 });
    expect(storedKeys()).toEqual(['timer:light-off:Light A']);

    await jest.advanceTimersByTimeAsync(10 * 60 * 1000 - 1);
    expect(handler).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(handler).toHaveBeenCalledWith('Light A', { brightness: 40 });
    expect(storedKeys()).toEqual([]);
  });

  it('does not fire a cancelled timer', async () => {
    const handler = jest.fn(async () => {});
    const timer = startKaren().default('light-off', handler);

    timer.start('Light A', dayjs.duration(10, 'minute'));
    timer.cancel('Light A');

    await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(handler).not.toHaveBeenCalled();
    expect(storedKeys()).toEqual([]);
  });

  it('replaces a pending timer for the same key, leaving other keys alone', async () => {
    const handler = jest.fn(async () => {});
    const timer = startKaren().default('light-off', handler);

    timer.start('Light A', dayjs.duration(10, 'minute'));
    timer.start('Light B', dayjs.duration(10, 'minute'));
    await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    timer.start('Light A', dayjs.duration(10, 'minute'));

    await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(handler.mock.calls).toEqual([['Light B', undefined]]);

    await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(handler.mock.calls).toEqual([['Light B', undefined], ['Light A', undefined]]);
  });

  it('reports a timer as pending, with its payload, until it fires or is cancelled', async () => {
    const timer = startKaren().default<string[]>('light-off', async () => {});

    timer.start('Light A', dayjs.duration(10, 'minute'), ['Light B']);
    timer.start('Light C', dayjs.duration(10, 'minute'), []);
    timer.cancel('Light C');

    expect(timer.isPending('Light A')).toBe(true);
    expect(timer.getPendingPayload('Light A')).toEqual(['Light B']);
    expect(timer.isPending('Light C')).toBe(false);
    expect(timer.getPendingPayload('Light C')).toBeUndefined();

    await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(timer.isPending('Light A')).toBe(false);
  });

  it('fires a timer pending over a restart at its original time', async () => {
    startKaren().default<{ doorSensorName: string }>('auto-relock', async () => {})
      .start('Lock A', dayjs.duration(60, 'second'), { doorSensorName: 'Door Sensor A' });

    await jest.advanceTimersByTimeAsync(20 * 1000);

    stopKaren();

    const handler = jest.fn(async () => {});

    startKaren().default('auto-relock', handler);

    await jest.advanceTimersByTimeAsync(40 * 1000 - 1);
    expect(handler).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(handler).toHaveBeenCalledWith('Lock A', { doorSensorName: 'Door Sensor A' });
  });

  it('fires a timer that came due while Karen was down as soon as it is defined', async () => {
    startKaren().default('auto-relock', async () => {}).start('Lock A', dayjs.duration(60, 'second'));

    stopKaren();
    jest.setSystemTime(dayjs().add(1, 'hour').toDate());

    const handler = jest.fn(async () => {});

    startKaren().default('auto-relock', handler);

    await jest.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledWith('Lock A', undefined);
  });

  it('discards a stored timer it cannot read', async () => {
    writeFileSync(join(mockStateDirectory, 'timer:auto-relock:Lock A'), '{"fireAt":');

    const handler = jest.fn(async () => {});

    startKaren().default('auto-relock', handler);

    await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(handler).not.toHaveBeenCalled();
    expect(storedKeys()).toEqual([]);
  });

  it('throws when the same name is defined twice', () => {
    const { default: durableTimer } = startKaren();

    durableTimer('auto-relock', async () => {});

    expect(() => durableTimer('auto-relock', async () => {})).toThrow("Durable timer 'auto-relock' is already defined");
  });

  it('deletes stored timers that nothing has defined', () => {
    startKaren().default('light-off', async () => {}).start('Light A', dayjs.duration(10, 'minute'));
    writeFileSync(join(mockStateDirectory, 'tado.refresh_token'), 'abc');

    stopKaren();

    const { default: durableTimer, deleteUndefinedTimers } = startKaren();

    durableTimer('auto-relock', async () => {}).start('Lock A', dayjs.duration(60, 'second'));
    deleteUndefinedTimers();

    expect(storedKeys()).toEqual(['tado.refresh_token', 'timer:auto-relock:Lock A']);
  });
});
