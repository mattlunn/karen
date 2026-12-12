import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import dayjs from '../dayjs';

const mockStateDirectory = mkdtempSync(join(tmpdir(), 'karen-durable-timer-'));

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

// clearAllTimers also rewinds the fake clock, which a restart doesn't.
function stopKaren() {
  const now = Date.now();

  jest.clearAllTimers();
  jest.setSystemTime(now);
}

function storedKeys() {
  return readdirSync(mockStateDirectory).sort();
}

describe('durableTimer', () => {
  beforeEach(() => {
    jest.useFakeTimers();

    for (const file of readdirSync(mockStateDirectory)) {
      rmSync(join(mockStateDirectory, file));
    }
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('calls the handler with the key and payload once the delay has passed, then forgets the timer', async () => {
    const handler = jest.fn(async () => {});
    const timer = startKaren().default<{ brightness: number }>('light-off', handler);

    timer.start('Utility', dayjs.duration(10, 'minute'), { brightness: 40 });
    expect(storedKeys()).toEqual(['timer:light-off:Utility']);

    await jest.advanceTimersByTimeAsync(10 * 60 * 1000 - 1);
    expect(handler).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(handler).toHaveBeenCalledWith('Utility', { brightness: 40 });
    expect(storedKeys()).toEqual([]);
  });

  it('does not fire a cancelled timer', async () => {
    const handler = jest.fn(async () => {});
    const timer = startKaren().default('light-off', handler);

    timer.start('Utility', dayjs.duration(10, 'minute'));
    timer.cancel('Utility');

    await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(handler).not.toHaveBeenCalled();
    expect(storedKeys()).toEqual([]);
  });

  it('replaces a pending timer for the same key, leaving other keys alone', async () => {
    const handler = jest.fn(async () => {});
    const timer = startKaren().default('light-off', handler);

    timer.start('Utility', dayjs.duration(10, 'minute'));
    timer.start('Landing', dayjs.duration(10, 'minute'));
    await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    timer.start('Utility', dayjs.duration(10, 'minute'));

    await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(handler.mock.calls).toEqual([['Landing', undefined]]);

    await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(handler.mock.calls).toEqual([['Landing', undefined], ['Utility', undefined]]);
  });

  it('fires a timer pending over a restart at its original time', async () => {
    startKaren().default<{ doorSensorName: string }>('auto-relock', async () => {})
      .start('Front Door', dayjs.duration(60, 'second'), { doorSensorName: 'Front Door Sensor' });

    await jest.advanceTimersByTimeAsync(20 * 1000);

    stopKaren();

    const handler = jest.fn(async () => {});

    startKaren().default('auto-relock', handler);

    await jest.advanceTimersByTimeAsync(40 * 1000 - 1);
    expect(handler).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(handler).toHaveBeenCalledWith('Front Door', { doorSensorName: 'Front Door Sensor' });
  });

  it('fires a timer that came due while Karen was down as soon as it is defined', async () => {
    startKaren().default('auto-relock', async () => {}).start('Front Door', dayjs.duration(60, 'second'));

    stopKaren();
    jest.setSystemTime(dayjs().add(1, 'hour').toDate());

    const handler = jest.fn(async () => {});

    startKaren().default('auto-relock', handler);

    await jest.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledWith('Front Door', undefined);
  });

  it('discards a stored timer it cannot read', async () => {
    writeFileSync(join(mockStateDirectory, 'timer:auto-relock:Front Door'), '{"fireAt":');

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
    startKaren().default('light-off', async () => {}).start('Utility', dayjs.duration(10, 'minute'));
    writeFileSync(join(mockStateDirectory, 'tado.refresh_token'), 'abc');

    stopKaren();

    const { default: durableTimer, deleteUndefinedTimers } = startKaren();

    durableTimer('auto-relock', async () => {}).start('Front Door', dayjs.duration(60, 'second'));
    deleteUndefinedTimers();

    expect(storedKeys()).toEqual(['tado.refresh_token', 'timer:auto-relock:Front Door']);
  });
});
