type Handler = (event: { instanceId: string | null, hasEnded: () => boolean, getDevice: () => Promise<unknown> }) => Promise<void>;
type Filter = (device: { name: string }) => boolean;

const mockHandlers: Record<string, { filter: Filter, handler: Handler }[]> = {};
const mockLights: Record<string, { isOn: boolean }> = {};
const mockSensors: Record<string, { hasMotion: boolean }> = {};

function mockDevice(name: string) {
  return {
    name,
    getLightCapability: () => ({
      getIsOn: async () => mockLights[name].isOn,
      setIsOn: async (isOn: boolean) => {
        mockLights[name].isOn = isOn;
      },
      setBrightness: async () => {
        mockLights[name].isOn = true;
      }
    }),
    getMotionSensorCapability: () => ({
      getHasMotion: async () => mockSensors[name].hasMotion
    }),
    getLightSensorCapability: () => ({
      getIlluminance: async () => 0
    })
  };
}

function mockRegister(type: string) {
  return (filter: Filter, handler: Handler) => {
    (mockHandlers[type] ??= []).push({ filter, handler });
  };
}

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ error: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../helpers/time', () => ({ isWithinTime: () => true }));
jest.mock('../models', () => ({
  Device: { findByNameOrError: async (name: string) => mockDevice(name) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onLightIsOnStart: mockRegister('lightOn'),
    onMotionSensorHasMotionChanged: mockRegister('motion')
  }
}));

import controlLightOnMotion from './control-light-on-motion';

let nextId = 0;

// Each test gets its own light and sensor, since the automation keeps module-level state per light name.
async function setUp({ lightIsOn = false, hasMotion = false } = {}) {
  const lightName = `Light ${++nextId}`;
  const sensorName = `Sensor ${nextId}`;

  mockLights[lightName] = { isOn: lightIsOn };
  mockSensors[sensorName] = { hasMotion };

  controlLightOnMotion({
    sensors: [{ name: sensorName }],
    lightName,
    offDelaySeconds: 600,
    between: [{ start: '00:00', end: '00:00 + 1d', brightness: 100 }]
  });

  await jest.advanceTimersByTimeAsync(0);

  return { lightName, sensorName };
}

async function emit(type: string, deviceName: string, { hasEnded = false } = {}) {
  for (const { filter, handler } of mockHandlers[type]) {
    if (filter({ name: deviceName })) {
      await handler({ instanceId: null, hasEnded: () => hasEnded, getDevice: async () => mockDevice(deviceName) });
    }
  }
}

async function advanceSeconds(seconds: number) {
  await jest.advanceTimersByTimeAsync(seconds * 1000);
}

describe('control-light-on-motion', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('turns the light on when motion starts, and off once it has ended for the delay', async () => {
    const { lightName, sensorName } = await setUp();

    mockSensors[sensorName].hasMotion = true;
    await emit('motion', sensorName);
    expect(mockLights[lightName].isOn).toBe(true);

    mockSensors[sensorName].hasMotion = false;
    await emit('motion', sensorName, { hasEnded: true });

    await advanceSeconds(599);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(1);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('turns off a light switched on while nobody is seen, after the delay', async () => {
    const { lightName } = await setUp();

    mockLights[lightName].isOn = true;
    await emit('lightOn', lightName);

    await advanceSeconds(599);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(1);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('leaves a light switched on while someone is seen', async () => {
    const { lightName } = await setUp({ hasMotion: true });

    mockLights[lightName].isOn = true;
    await emit('lightOn', lightName);

    await advanceSeconds(600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('keeps a light switched on while nobody is seen on if motion then starts', async () => {
    const { lightName, sensorName } = await setUp();

    mockLights[lightName].isOn = true;
    await emit('lightOn', lightName);

    mockSensors[sensorName].hasMotion = true;
    await emit('motion', sensorName);

    await advanceSeconds(600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('turns off a light that was on when the automation started, after the delay', async () => {
    const { lightName } = await setUp({ lightIsOn: true });

    await advanceSeconds(599);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(1);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('leaves a light that was on when the automation started while someone is seen', async () => {
    const { lightName } = await setUp({ lightIsOn: true, hasMotion: true });

    await advanceSeconds(600);
    expect(mockLights[lightName].isOn).toBe(true);
  });
});
