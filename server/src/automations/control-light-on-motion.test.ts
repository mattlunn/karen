type Handler = (event: { instanceId: string | null, hasEnded: () => boolean, getDevice: () => Promise<unknown> }) => Promise<void>;
type Filter = (device: { name: string }) => boolean;

const mockHandlers: Record<string, { filter: Filter, handler: Handler }[]> = { motion: [], lightOff: [] };
const mockLights: Record<string, { isOn: boolean }> = {};
const mockSensors: Record<string, { hasMotion: boolean }> = {};

async function mockEmit(type: string, deviceName: string, hasEnded: boolean) {
  for (const { filter, handler } of mockHandlers[type]) {
    if (filter({ name: deviceName })) {
      await handler({ instanceId: null, hasEnded: () => hasEnded, getDevice: async () => mockDevice(deviceName) });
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
    getLightCapability: () => ({
      getIsOn: async () => mockLights[name].isOn,
      setIsOn: (isOn: boolean) => mockSetLight(name, isOn),
      setBrightness: () => mockSetLight(name, true)
    }),
    getMotionSensorCapability: () => ({
      getHasMotion: async () => mockSensors[name].hasMotion
    }),
    getLightSensorCapability: () => ({
      getIlluminance: async () => 0
    })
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
    onMotionSensorHasMotionChanged: (filter: Filter, handler: Handler) => {
      mockHandlers.motion.push({ filter, handler });
    },
    onLightIsOnEnd: (filter: Filter, handler: Handler) => {
      mockHandlers.lightOff.push({ filter, handler });
    }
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

async function startMotion(sensorName: string) {
  mockSensors[sensorName].hasMotion = true;
  await mockEmit('motion', sensorName, false);
}

async function endMotion(sensorName: string) {
  mockSensors[sensorName].hasMotion = false;
  await mockEmit('motion', sensorName, true);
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

  it('turns off a light left on over a restart, after the delay, when nobody is seen', async () => {
    const { lightName } = await setUp({ lightIsOn: true });

    await advanceSeconds(599);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(1);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('turns off a light left on over a restart once someone who was seen leaves', async () => {
    const { lightName, sensorName } = await setUp({ lightIsOn: true, hasMotion: true });

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);

    await endMotion(sensorName);

    await advanceSeconds(600);
    expect(mockLights[lightName].isOn).toBe(false);
  });
});
