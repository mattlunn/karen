import { createStateDirectory, emptyStateDirectory, stopKaren } from '../testing/fake-restart';

type Handler = (event: { hasEnded: () => boolean, getDevice: () => Promise<unknown> }) => Promise<void>;
type Filter = (device: { name: string }) => boolean;

const mockHandlers: Record<string, { filter: Filter, handler: Handler }[]> = {};
let mockIsDark: boolean;
let mockInsideHasMotion: boolean;

const mockSetIsOn = jest.fn(async (isOn: boolean) => {
  mockLight.isOn = isOn;
});

const mockLight = {
  name: 'Side Light',
  isOn: false,
  getLightCapability: () => ({
    getIsOn: async () => mockLight.isOn,
    setIsOn: mockSetIsOn
  })
};

const mockInsideSensor = {
  name: 'Utility Sensor',
  getMotionSensorCapability: () => ({
    getHasMotion: async () => mockInsideHasMotion
  })
};

function mockRegister(name: string) {
  return (filter: Filter, handler: Handler) => {
    (mockHandlers[name] ??= []).push({ filter, handler });
  };
}

const mockStateDirectory = createStateDirectory();

jest.mock('../state', () => {
  const { StateStore } = jest.requireActual('../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ error: jest.fn(), warn: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../helpers/time', () => ({ isWithinTime: () => mockIsDark }));
jest.mock('../models', () => ({
  Device: { findByNameOrError: async (name: string) => (name === 'Utility Sensor' ? mockInsideSensor : mockLight) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onLightIsOnChanged: mockRegister('light'),
    onMotionSensorHasMotionChanged: mockRegister('motion'),
    onContactSensorIsOpenStart: mockRegister('door')
  }
}));

const config = {
  lightName: 'Side Light',
  start: 'sunset',
  end: 'sunrise + 1d',
  motionSensorNames: ['Side Camera'],
  exits: [{ doorName: 'Side Door', insideMotionSensorName: 'Utility Sensor' }],
  offDelayMinutes: 10
};

function startKaren() {
  jest.isolateModules(() => {
    require('./outdoor-light').default(config);
  });
}

startKaren();

async function emit(type: string, deviceName: string, { hasEnded = false } = {}) {
  const device = deviceName === mockLight.name ? mockLight : { name: deviceName };

  for (const { filter, handler } of mockHandlers[type]) {
    if (filter(device)) {
      await handler({ hasEnded: () => hasEnded, getDevice: async () => device });
    }
  }
}

// Stands in for the light reporting its new state back, as a real device would.
async function emitLightReport() {
  await emit('light', mockLight.name, { hasEnded: !mockLight.isOn });
}

async function advanceMinutes(minutes: number) {
  await jest.advanceTimersByTimeAsync(minutes * 60 * 1000);
}

describe('outdoor-light', () => {
  beforeEach(async () => {
    jest.useFakeTimers();

    mockIsDark = true;
    mockInsideHasMotion = false;
    mockLight.isOn = false;
    emptyStateDirectory(mockStateDirectory);

    // Cancel any off-timer left by a previous test.
    await emitLightReport();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('only listens to its own light, motion sensors and doors', () => {
    expect(mockHandlers.light[0].filter({ name: 'Side Light' })).toBe(true);
    expect(mockHandlers.light[0].filter({ name: 'Front Light' })).toBe(false);
    expect(mockHandlers.motion[0].filter({ name: 'Side Camera' })).toBe(true);
    expect(mockHandlers.motion[0].filter({ name: 'Front Camera' })).toBe(false);
    expect(mockHandlers.door[0].filter({ name: 'Side Door' })).toBe(true);
    expect(mockHandlers.door[0].filter({ name: 'Front Door' })).toBe(false);
  });

  it('turns on when an outside sensor detects motion in the dark', async () => {
    await emit('motion', 'Side Camera');

    expect(mockLight.isOn).toBe(true);
  });

  it('does not turn on for motion outside the window', async () => {
    mockIsDark = false;

    await emit('motion', 'Side Camera');

    expect(mockLight.isOn).toBe(false);
  });

  it('does not turn on when motion ends', async () => {
    await emit('motion', 'Side Camera', { hasEnded: true });

    expect(mockLight.isOn).toBe(false);
  });

  it('turns on when the door opens while there is motion inside', async () => {
    mockInsideHasMotion = true;

    await emit('door', 'Side Door');

    expect(mockLight.isOn).toBe(true);
  });

  it('does not turn on when the door opens without motion inside', async () => {
    await emit('door', 'Side Door');

    expect(mockLight.isOn).toBe(false);
  });

  it('turns off once there has been no motion for the delay', async () => {
    await emit('motion', 'Side Camera');
    await emitLightReport();
    await emit('motion', 'Side Camera', { hasEnded: true });

    await advanceMinutes(9);
    expect(mockLight.isOn).toBe(true);

    await advanceMinutes(1);
    expect(mockLight.isOn).toBe(false);
  });

  it('restarts the delay on each motion', async () => {
    await emit('motion', 'Side Camera');
    await emitLightReport();

    await advanceMinutes(8);
    await emit('motion', 'Side Camera');

    await advanceMinutes(8);
    expect(mockLight.isOn).toBe(true);

    await advanceMinutes(2);
    expect(mockLight.isOn).toBe(false);
  });

  it('keeps a light turned on by hand on while there is motion, even in daylight', async () => {
    mockIsDark = false;
    mockLight.isOn = true;
    await emitLightReport();

    await advanceMinutes(8);
    await emit('motion', 'Side Camera');

    await advanceMinutes(8);
    expect(mockLight.isOn).toBe(true);

    await advanceMinutes(2);
    expect(mockLight.isOn).toBe(false);
  });

  it('still turns off when Karen restarts during the delay', async () => {
    await emit('motion', 'Side Camera');
    await emitLightReport();
    await advanceMinutes(5);

    stopKaren();

    for (const type of Object.keys(mockHandlers)) {
      mockHandlers[type] = [];
    }

    startKaren();

    await advanceMinutes(4);
    expect(mockLight.isOn).toBe(true);

    await advanceMinutes(1);
    expect(mockLight.isOn).toBe(false);
  });

  it('stops the timer when the light is turned off', async () => {
    await emit('motion', 'Side Camera');
    await emitLightReport();

    mockLight.isOn = false;
    await emitLightReport();
    mockSetIsOn.mockClear();

    await advanceMinutes(10);
    expect(mockSetIsOn).not.toHaveBeenCalled();
  });
});
