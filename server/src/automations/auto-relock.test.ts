import { mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const mockStateDirectory = mkdtempSync(join(tmpdir(), 'karen-auto-relock-'));
const mockDoor = { isOpen: false };
const mockEnsureIsLocked = jest.fn(async () => {});
const mockHandlers: { lockChanged?: (event: unknown) => Promise<void>; doorOpened?: () => Promise<void> } = {};

function mockDevice(name: string) {
  return {
    name,
    getLockCapability: () => ({ ensureIsLocked: mockEnsureIsLocked }),
    getContactSensorCapability: () => ({ getIsOpen: async () => mockDoor.isOpen })
  };
}

jest.mock('../state', () => {
  const { StateStore } = jest.requireActual('../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ error: jest.fn(), warn: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Device: {
    findByName: async (name: string) => mockDevice(name),
    findByNameOrError: async (name: string) => mockDevice(name)
  },
  Log: { notify: jest.fn() }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onLockIsLockedChanged: (_filter: unknown, handler: (event: unknown) => Promise<void>) => {
      mockHandlers.lockChanged = handler;
    },
    onContactSensorIsOpenStart: (_filter: unknown, handler: () => Promise<void>) => {
      mockHandlers.doorOpened = handler;
    }
  }
}));

const unlocked = { hasEnded: () => true };
const parameters = { locks: [{ lockName: 'Front Door', delaySeconds: 60, doorSensorName: 'Front Door Sensor' }] };

function startKaren() {
  jest.isolateModules(() => {
    require('./auto-relock').default(parameters);
  });
}

// clearAllTimers also rewinds the fake clock, which a restart doesn't.
function stopKaren() {
  const now = Date.now();

  jest.clearAllTimers();
  jest.setSystemTime(now);
}

describe('auto-relock', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockDoor.isOpen = false;
    mockEnsureIsLocked.mockClear();

    for (const file of readdirSync(mockStateDirectory)) {
      rmSync(join(mockStateDirectory, file));
    }
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('relocks after the delay', async () => {
    startKaren();
    await mockHandlers.lockChanged!(unlocked);

    await jest.advanceTimersByTimeAsync(59 * 1000);
    expect(mockEnsureIsLocked).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1000);
    expect(mockEnsureIsLocked).toHaveBeenCalledTimes(1);
  });

  it('does not relock once the door has opened', async () => {
    startKaren();
    await mockHandlers.lockChanged!(unlocked);
    await mockHandlers.doorOpened!();

    await jest.advanceTimersByTimeAsync(60 * 1000);
    expect(mockEnsureIsLocked).not.toHaveBeenCalled();
  });

  it('still relocks when Karen restarts during the delay', async () => {
    startKaren();
    await mockHandlers.lockChanged!(unlocked);
    await jest.advanceTimersByTimeAsync(30 * 1000);

    stopKaren();
    startKaren();

    await jest.advanceTimersByTimeAsync(30 * 1000);
    expect(mockEnsureIsLocked).toHaveBeenCalledTimes(1);
  });

  it('does not relock when the door opened while Karen was down', async () => {
    startKaren();
    await mockHandlers.lockChanged!(unlocked);

    stopKaren();
    mockDoor.isOpen = true;
    startKaren();

    await jest.advanceTimersByTimeAsync(60 * 1000);
    expect(mockEnsureIsLocked).not.toHaveBeenCalled();
  });
});
