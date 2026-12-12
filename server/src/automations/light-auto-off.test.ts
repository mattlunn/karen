import { createStateDirectory, emptyStateDirectory, stopKaren } from '../testing/fake-restart';

type Handler = (event: { hasEnded: () => boolean }) => Promise<void>;

const mockLights: Record<string, { isOn: boolean }> = {};
const mockHandlers: { lightChanged?: Handler } = {};
const mockNotify = jest.fn();
const mockStateDirectory = createStateDirectory();

function mockDevice(name: string) {
  return {
    name,
    getLightCapability: () => ({
      setIsOn: async (isOn: boolean) => {
        mockLights[name].isOn = isOn;
      }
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
    }
  }
}));

const parameters = { lights: [{ lightName: 'Light A', offDelayMinutes: 15 }] };

function startKaren() {
  jest.isolateModules(() => {
    require('./light-auto-off').default(parameters);
  });
}

async function setLight(name: string, isOn: boolean) {
  mockLights[name] = { isOn };
  await mockHandlers.lightChanged!({ hasEnded: () => !isOn });
}

async function advanceMinutes(minutes: number) {
  await jest.advanceTimersByTimeAsync(minutes * 60 * 1000);
}

describe('light-auto-off', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockNotify.mockClear();
    emptyStateDirectory(mockStateDirectory);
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
});
