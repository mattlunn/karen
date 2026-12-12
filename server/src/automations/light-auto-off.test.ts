import { createStateDirectory, emptyStateDirectory, stopKaren } from '../testing/fake-restart';

type Handler = (event: { hasEnded: () => boolean; instanceId?: string | null }) => Promise<void>;
type Filter = (device: { name: string }) => boolean;

const mockLights: Record<string, { isOn: boolean }> = {};
const mockMotion: Record<string, boolean> = {};
const mockHandlers: { lightChanged?: Handler; motionChanged: { filter: Filter; handler: Handler }[] } = { motionChanged: [] };
const mockNotify = jest.fn();
const mockStateDirectory = createStateDirectory();

function mockDevice(name: string) {
  return {
    name,
    getLightCapability: () => ({
      getIsOn: async () => mockLights[name]?.isOn ?? false,
      setIsOn: async (isOn: boolean) => {
        mockLights[name].isOn = isOn;
      }
    }),
    getMotionSensorCapability: () => ({
      getHasMotion: async () => mockMotion[name] ?? false
    })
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
  Device: { findByNameOrError: async (name: string) => mockDevice(name) },
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onLightIsOnChanged: (_filter: unknown, handler: Handler) => {
      mockHandlers.lightChanged = handler;
    },
    onMotionSensorHasMotionChanged: (filter: Filter, handler: Handler) => {
      mockHandlers.motionChanged.push({ filter, handler });
    }
  }
}));

const timerOnlyParameters = { lights: [{ lightName: 'Light A', offDelayMinutes: 15 }] };
const motionAwareParameters = {
  lights: [{ lightName: 'Light A', offDelayMinutes: 10, motionSensors: [{ name: 'Sensor A' }, { name: 'Sensor B' }] }]
};

let parameters: typeof timerOnlyParameters | typeof motionAwareParameters = timerOnlyParameters;

function startKaren() {
  mockHandlers.motionChanged = [];

  jest.isolateModules(() => {
    require('./light-auto-off').default(parameters);
  });
}

async function setLight(name: string, isOn: boolean) {
  mockLights[name] = { isOn };
  await mockHandlers.lightChanged!({ hasEnded: () => !isOn });
}

async function setMotion(name: string, hasMotion: boolean) {
  mockMotion[name] = hasMotion;

  for (const { filter, handler } of mockHandlers.motionChanged) {
    if (filter({ name })) {
      await handler({ hasEnded: () => !hasMotion, instanceId: null });
    }
  }
}

async function advanceMinutes(minutes: number) {
  await jest.advanceTimersByTimeAsync(minutes * 60 * 1000);
}

describe('light-auto-off', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockNotify.mockClear();
    emptyStateDirectory(mockStateDirectory);
    parameters = timerOnlyParameters;

    for (const name of Object.keys(mockMotion)) {
      delete mockMotion[name];
    }

    startKaren();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('turns off a light once it has been on for the delay', async () => {
    await setLight('Light A', true);

    await advanceMinutes(14);
    expect(mockLights['Light A'].isOn).toBe(true);

    await advanceMinutes(1);
    expect(mockLights['Light A'].isOn).toBe(false);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Turning off Light A, as it has been left on for 15 minutes'
    }));
  });

  it('does nothing once the light has been turned off', async () => {
    await setLight('Light A', true);
    await setLight('Light A', false);
    mockLights['Light A'].isOn = true;

    await advanceMinutes(15);
    expect(mockLights['Light A'].isOn).toBe(true);
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('still turns the light off when Karen restarts during the delay', async () => {
    await setLight('Light A', true);
    await advanceMinutes(10);

    stopKaren();
    startKaren();

    await advanceMinutes(4);
    expect(mockLights['Light A'].isOn).toBe(true);

    await advanceMinutes(1);
    expect(mockLights['Light A'].isOn).toBe(false);
  });

  describe('with motion sensors', () => {
    beforeEach(() => {
      parameters = motionAwareParameters;
      startKaren();
    });

    it('turns off a light the delay after the last motion ends', async () => {
      await setMotion('Sensor A', true);
      await setLight('Light A', true);

      await advanceMinutes(30);
      expect(mockLights['Light A'].isOn).toBe(true);

      await setMotion('Sensor A', false);

      await advanceMinutes(9);
      expect(mockLights['Light A'].isOn).toBe(true);

      await advanceMinutes(1);
      expect(mockLights['Light A'].isOn).toBe(false);
      expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
        message: 'Turning off Light A, as there has been no motion for 10 minutes'
      }));
    });

    it('turns off a light turned on without motion once the delay passes', async () => {
      await setLight('Light A', true);

      await advanceMinutes(10);
      expect(mockLights['Light A'].isOn).toBe(false);
    });

    it('restarts the delay when motion is detected again', async () => {
      await setLight('Light A', true);
      await advanceMinutes(8);

      await setMotion('Sensor A', true);
      await setMotion('Sensor A', false);

      await advanceMinutes(9);
      expect(mockLights['Light A'].isOn).toBe(true);

      await advanceMinutes(1);
      expect(mockLights['Light A'].isOn).toBe(false);
    });

    it('waits until every sensor has stopped detecting motion', async () => {
      await setLight('Light A', true);
      await setMotion('Sensor A', true);
      await setMotion('Sensor B', true);
      await setMotion('Sensor A', false);

      await advanceMinutes(20);
      expect(mockLights['Light A'].isOn).toBe(true);

      await setMotion('Sensor B', false);

      await advanceMinutes(10);
      expect(mockLights['Light A'].isOn).toBe(false);
    });

    it('ignores motion while the light is off', async () => {
      await setMotion('Sensor A', true);
      await setMotion('Sensor A', false);
      mockLights['Light A'] = { isOn: true };

      await advanceMinutes(10);
      expect(mockLights['Light A'].isOn).toBe(true);
      expect(mockNotify).not.toHaveBeenCalled();
    });
  });
});
