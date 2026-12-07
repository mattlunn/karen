type Handler = (event: { instanceId: string | null, hasEnded: () => boolean, getDevice: () => Promise<unknown> }) => Promise<void>;
type Filter = (device: { name: string }) => boolean;

const mockHandlers: { filter: Filter, handler: Handler }[] = [];
const mockLights: Record<string, { isOn: boolean, onSince: Date | null }> = {};
const mockSensors: Record<string, { hasMotion: boolean, motionStarts: Date[] }> = {};

function mockSetLight(name: string, isOn: boolean) {
  mockLights[name] = { isOn, onSince: isOn ? new Date() : null };
}

function mockDevice(name: string) {
  return {
    name,
    getLightCapability: () => ({
      getIsOn: async () => mockLights[name].isOn,
      getIsOnEvent: async () => (mockLights[name].onSince ? { start: mockLights[name].onSince } : null),
      setIsOn: async (isOn: boolean) => mockSetLight(name, isOn),
      setBrightness: async () => mockSetLight(name, true)
    }),
    getMotionSensorCapability: () => ({
      getHasMotion: async () => mockSensors[name].hasMotion,
      getHasMotionHistory: async ({ since, until }: { since: Date, until: Date }) => mockSensors[name].motionStarts
        .filter((start) => start >= since && start <= until)
        .map((start) => ({ start }))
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
      mockHandlers.push({ filter, handler });
    }
  }
}));

import controlLightOnMotion from './control-light-on-motion';

let nextId = 0;

// Each test gets its own light and sensor, since the automation keeps module-level state per light name.
async function setUp(setUpDevices: (lightName: string, sensorName: string) => void = () => {}) {
  const lightName = `Light ${++nextId}`;
  const sensorName = `Sensor ${nextId}`;

  mockSetLight(lightName, false);
  mockSensors[sensorName] = { hasMotion: false, motionStarts: [] };
  setUpDevices(lightName, sensorName);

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
  mockSensors[sensorName].motionStarts.push(new Date());
  await emitMotion(sensorName, false);
}

async function endMotion(sensorName: string) {
  mockSensors[sensorName].hasMotion = false;
  await emitMotion(sensorName, true);
}

async function emitMotion(sensorName: string, hasEnded: boolean) {
  for (const { filter, handler } of mockHandlers) {
    if (filter({ name: sensorName })) {
      await handler({ instanceId: null, hasEnded: () => hasEnded, getDevice: async () => mockDevice(sensorName) });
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

    await startMotion(sensorName);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(30);
    await endMotion(sensorName);

    await advanceSeconds(599);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(1);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('leaves a light that was switched on by hand on, even after motion comes and goes', async () => {
    const { lightName, sensorName } = await setUp();

    mockSetLight(lightName, true);
    await advanceSeconds(30);

    await startMotion(sensorName);
    await advanceSeconds(30);
    await endMotion(sensorName);

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('treats a light that came on more than a couple of seconds after motion started as switched on by hand', async () => {
    const { lightName, sensorName } = await setUp((light, sensor) => {
      mockSensors[sensor].motionStarts.push(new Date());
      jest.advanceTimersByTime(3000);
      mockSetLight(light, true);
    });

    await advanceSeconds(30);
    await startMotion(sensorName);
    await endMotion(sensorName);

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('turns off a light it turned on, that was still on when the automation started', async () => {
    const { lightName } = await setUp((light, sensor) => {
      mockSensors[sensor].motionStarts.push(new Date());
      jest.advanceTimersByTime(500);
      mockSetLight(light, true);
    });

    await advanceSeconds(599);
    expect(mockLights[lightName].isOn).toBe(true);

    await advanceSeconds(1);
    expect(mockLights[lightName].isOn).toBe(false);
  });

  it('leaves a light switched on by hand that was on when the automation started', async () => {
    const { lightName } = await setUp((light) => mockSetLight(light, true));

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);
  });

  it('leaves a light it turned on while someone is still seen when the automation started', async () => {
    const { lightName } = await setUp((light, sensor) => {
      mockSensors[sensor].motionStarts.push(new Date());
      mockSensors[sensor].hasMotion = true;
      mockSetLight(light, true);
    });

    await advanceSeconds(3600);
    expect(mockLights[lightName].isOn).toBe(true);
  });
});
