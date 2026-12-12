import { createStateDirectory, emptyStateDirectory, stopKaren } from '../../testing/fake-restart';

type Handler = (event: { value: number; start: Date; getDevice: () => Promise<unknown> }) => Promise<void>;

const mockSetIsRunningState = jest.fn();
const mockAppliance = { isRunning: false };
const mockHandlers: { powerChanged?: Handler } = {};
const mockStateDirectory = createStateDirectory();

const mockDevice = {
  id: 7,
  getApplianceCapability: () => ({
    getIsRunningEvent: async () => (mockAppliance.isRunning ? { end: null } : null),
    setIsRunningState: mockSetIsRunningState
  })
};

jest.mock('../../state', () => {
  const { StateStore } = jest.requireActual('../../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../../logger', () => ({ error: jest.fn(), warn: jest.fn() }));
jest.mock('../../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../../models', () => ({
  Device: { findByIdOrError: async () => mockDevice }
}));
jest.mock('../../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onEnergyMonitorCurrentPowerChanged: (_filter: unknown, handler: Handler) => {
      mockHandlers.powerChanged = handler;
    }
  }
}));

function startKaren() {
  jest.isolateModules(() => {
    require('./appliance-runs').watchApplianceRuns();
  });
}

async function reportPower(value: number) {
  await mockHandlers.powerChanged!({ value, start: new Date(), getDevice: async () => mockDevice });
}

async function advanceMinutes(minutes: number) {
  await jest.advanceTimersByTimeAsync(minutes * 60 * 1000);
}

describe('appliance runs', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    mockAppliance.isRunning = false;
    mockSetIsRunningState.mockClear();
    emptyStateDirectory(mockStateDirectory);
    startKaren();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('starts a run once power has stayed above the threshold, from when it first rose', async () => {
    await reportPower(2000);

    await advanceMinutes(4);
    expect(mockSetIsRunningState).not.toHaveBeenCalled();

    await advanceMinutes(1);
    expect(mockSetIsRunningState).toHaveBeenCalledWith(true, new Date('2026-12-12T08:00:00Z'), new Date('2026-12-12T08:05:00Z'));
  });

  it('does not start a run when power drops back within the delay', async () => {
    await reportPower(2000);
    await advanceMinutes(2);
    await reportPower(3);

    await advanceMinutes(10);
    expect(mockSetIsRunningState).not.toHaveBeenCalled();
  });

  it('still ends a run when Karen restarts during the delay', async () => {
    mockAppliance.isRunning = true;

    await reportPower(3);
    await advanceMinutes(6);

    stopKaren();
    startKaren();

    await advanceMinutes(4);
    expect(mockSetIsRunningState).toHaveBeenCalledWith(false, new Date('2026-12-12T08:00:00Z'), new Date('2026-12-12T08:10:00Z'));
  });
});
