import { createStateDirectory, emptyStateDirectory, stopKaren } from '../testing/fake-restart';

type Handler = (event: { hasEnded: () => boolean, getCapabilityInstance: () => { providerInstanceName: string | null } }) => Promise<void>;
type Filter = (device: { name: string }) => boolean;

const mockHandlers: Record<string, { filter: Filter, handler: Handler }[]> = { motion: [], lightOff: [] };
const mockLights: Record<string, { isOn: boolean }> = {};
const mockSensors: Record<string, { hasMotion: boolean }> = {};

function mockSensorKey(name: string, zone: string | null = null) {
  return `${name}/${zone ?? ''}`;
}

async function mockEmit(type: string, deviceName: string, hasEnded: boolean, zone: string | null = null) {
  for (const { filter, handler } of mockHandlers[type]) {
    if (filter({ name: deviceName })) {
      await handler({ hasEnded: () => hasEnded, getCapabilityInstance: () => ({ providerInstanceName: zone }) });
    }
  }
}

// Stands in for both a person at the switch and the light reporting its new state back.
async function mockSetLight(name: string, isOn: boolean) {
  mockLights[name] = { isOn };

  if (!isOn) {
    await mockEmit('lightOff', name, true);
  }
}

function mockDevice(name: string) {
  return {
    name,
    getCapabilityInstance: (type: string, zone?: string) => ({
      LIGHT: {
        getIsOn: async () => mockLights[name].isOn,
        setIsOn: (isOn: boolean) => mockSetLight(name, isOn),
        setBrightness: () => mockSetLight(name, true)
      },
      MOTION_SENSOR: {
        getHasMotion: async () => mockSensors[mockSensorKey(name, zone)].hasMotion
      },
      LIGHT_SENSOR: {
        getIlluminance: async () => 0
      }
    })[type]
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
jest.mock('../helpers/time', () => ({ isWithinTime: () => true }));
jest.mock('../models', () => ({
  Device: { findByNameOrError: async (name: string) => mockDevice(name) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onMotionSensorHasMotionChanged: (filter: Filter, handler: Handler) => {
      mockHandlers.motion.push({ filter, handler });
    },
    onLightIsOnEnd: (filter: Filter, handler: Handler) => {
      mockHandlers.lightOff.push({ filter, handler });
    }
  }
}));

type Parameters = import('zod').infer<typeof import('./control-light-on-motion').parameters>;

function startKaren(parameters: Parameters) {
  jest.isolateModules(() => {
    require('./control-light-on-motion').default(parameters);
  });
}

async function restartKaren(parameters: Parameters) {
  stopKaren();
  mockHandlers.motion = [];
  mockHandlers.lightOff = [];
  startKaren(parameters);

  await jest.advanceTimersByTimeAsync(0);
}

let nextId = 0;

// Each test gets its own light and sensor, since the automation keeps module-level state per light name.
async function setUp({ lightIsOn = false, hasMotion = false } = {}) {
  const lightName = `Light ${++nextId}`;
  const sensorName = `Sensor ${nextId}`;
  const parameters = {
    sensors: [{ name: sensorName }],
    lightName,
    offDelaySeconds: 600,
    between: [{ start: '00:00', end: '00:00 + 1d', brightness: 100 }]
  };

  mockLights[lightName] = { isOn: lightIsOn };
  mockSensors[mockSensorKey(sensorName)] = { hasMotion };

  startKaren(parameters);

  await jest.advanceTimersByTimeAsync(0);

  return { lightName, sensorName, parameters };
}

async function startMotion(sensorName: string, zone: string | null = null) {
  mockSensors[mockSensorKey(sensorName, zone)] = { hasMotion: true };
  await mockEmit('motion', sensorName, false, zone);
}

async function endMotion(sensorName: string, zone: string | null = null) {
  mockSensors[mockSensorKey(sensorName, zone)] = { hasMotion: false };
  await mockEmit('motion', sensorName, true, zone);
}

async function advanceSeconds(seconds: number) {
  await jest.advanceTimersByTimeAsync(seconds * 1000);
}

describe('control-light-on-motion', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    emptyStateDirectory(mockStateDirectory);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('turns the light on when motion starts, and off once it has ended for the delay', async () => {
    const { lightName, sensorName } = await setUp();

    await startMotion(sensorName);
    expect(mockLights[lightName].isOn).toBe(true);

    await endMotion(sensorName);

    await advanceSeconds(599);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(1);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('leaves a light switched on by hand on, even after motion comes and goes', async () => {
    const { lightName, sensorName } = await setUp();

    await mockSetLight(lightName, true);
    await startMotion(sensorName);
    await endMotion(sensorName);

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('leaves a light switched back on by hand after it turned it on', async () => {
    const { lightName, sensorName } = await setUp();

    await startMotion(sensorName);
    await mockSetLight(lightName, false);
    await mockSetLight(lightName, true);
    await endMotion(sensorName);

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('does not turn off a light it turned on, then switched off and on by hand during the delay', async () => {
    const { lightName, sensorName } = await setUp();

    await startMotion(sensorName);
    await endMotion(sensorName);
    await mockSetLight(lightName, false);
    await mockSetLight(lightName, true);

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('still turns the light off when Karen restarts during the delay', async () => {
    const { lightName, sensorName, parameters } = await setUp();

    await startMotion(sensorName);
    await endMotion(sensorName);
    await advanceSeconds(300);

    await restartKaren(parameters);

    await advanceSeconds(299);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(1);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('remembers it turned the light on when Karen restarts while someone is still seen', async () => {
    const { lightName, sensorName, parameters } = await setUp();

    await startMotion(sensorName);
    await restartKaren(parameters);
    await endMotion(sensorName);

    await advanceSeconds(600);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('leaves a light switched on by hand on after a restart', async () => {
    const { lightName, sensorName, parameters } = await setUp();

    await mockSetLight(lightName, true);
    await restartKaren(parameters);
    await startMotion(sensorName);
    await endMotion(sensorName);

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('only reacts to motion in the zone it watches', async () => {
    const lightName = `Light ${++nextId}`;
    const sensorName = `Sensor ${nextId}`;

    mockLights[lightName] = { isOn: false };
    mockSensors[mockSensorKey(sensorName, 'Zone A')] = { hasMotion: false };

    startKaren({
      sensors: [{ name: sensorName, zone: 'Zone A' }],
      lightName,
      offDelaySeconds: 600,
      between: [{ start: '00:00', end: '00:00 + 1d', brightness: 100 }]
    });

    await jest.advanceTimersByTimeAsync(0);

    await startMotion(sensorName, 'Zone B');
    expect(mockLights[lightName].isOn).toBe(false);

    await startMotion(sensorName, 'Zone A');
    expect(mockLights[lightName].isOn).toBe(true);
  });
});
