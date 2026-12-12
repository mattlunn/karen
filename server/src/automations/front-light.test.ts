import { createStateDirectory, emptyStateDirectory, stopKaren } from '../testing/fake-restart';

const mockLights: Record<string, { isOn: boolean }> = {};
const mockHandlers: { stayStart?: () => Promise<void> } = {};
const mockStateDirectory = createStateDirectory();

function mockDevice(name: string) {
  return {
    name,
    getLightCapability: () => ({
      getIsOn: async () => mockLights[name].isOn,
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
jest.mock('../helpers/time', () => ({ isWithinTime: () => true }));
jest.mock('../models', () => ({
  Device: { findByNameOrError: async (name: string) => mockDevice(name) }
}));
jest.mock('../bus', () => ({
  __esModule: true,
  STAY_START: 'STAY_START',
  default: {
    on: (_event: string, handler: () => Promise<void>) => {
      mockHandlers.stayStart = handler;
    }
  }
}));

const parameters = { start: '00:00', end: '00:00 + 1d', offDelayInMinutes: 5, lightNames: ['Light A', 'Light B'] };

function startKaren() {
  jest.isolateModules(() => {
    require('./front-light').default(parameters);
  });
}

async function advanceMinutes(minutes: number) {
  await jest.advanceTimersByTimeAsync(minutes * 60 * 1000);
}

describe('front-light', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockLights['Light A'] = { isOn: false };
    mockLights['Light B'] = { isOn: false };
    emptyStateDirectory(mockStateDirectory);
    startKaren();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('turns the lights on when someone arrives, and off after the delay', async () => {
    await mockHandlers.stayStart!();
    expect(mockLights['Light A'].isOn).toBe(true);
    expect(mockLights['Light B'].isOn).toBe(true);

    await advanceMinutes(5);
    expect(mockLights['Light A'].isOn).toBe(false);
    expect(mockLights['Light B'].isOn).toBe(false);
  });

  it('leaves a light that was already on alone', async () => {
    mockLights['Light B'].isOn = true;

    await mockHandlers.stayStart!();
    await advanceMinutes(5);

    expect(mockLights['Light A'].isOn).toBe(false);
    expect(mockLights['Light B'].isOn).toBe(true);
  });

  it('still turns off the lights an earlier arrival turned on when a second person arrives', async () => {
    await mockHandlers.stayStart!();
    await advanceMinutes(3);
    await mockHandlers.stayStart!();

    await advanceMinutes(4);
    expect(mockLights['Light A'].isOn).toBe(true);

    await advanceMinutes(1);
    expect(mockLights['Light A'].isOn).toBe(false);
    expect(mockLights['Light B'].isOn).toBe(false);
  });

  it('still turns the lights off when Karen restarts during the delay', async () => {
    await mockHandlers.stayStart!();
    await advanceMinutes(3);

    stopKaren();
    startKaren();

    await advanceMinutes(2);
    expect(mockLights['Light A'].isOn).toBe(false);
    expect(mockLights['Light B'].isOn).toBe(false);
  });
});
