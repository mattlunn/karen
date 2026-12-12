import { createStateDirectory, emptyStateDirectory, stopKaren } from '../testing/fake-restart';

const mockStateDirectory = createStateDirectory();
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
const parameters = { locks: [{ lockName: 'Lock A', delaySeconds: 60, doorSensorName: 'Door Sensor A' }] };

function startKaren() {
  jest.isolateModules(() => {
    require('./auto-relock').default(parameters);
  });
}

describe('auto-relock', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockDoor.isOpen = false;
    mockEnsureIsLocked.mockClear();

    emptyStateDirectory(mockStateDirectory);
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
