import { createStateDirectory, emptyStateDirectory } from '../testing/fake-restart';

const mockNotify = jest.fn();
const mockStateDirectory = createStateDirectory();
let mockCheck: () => Promise<void>;
let mockThermostats: unknown[] = [];

jest.mock('../state', () => {
  const { StateStore } = jest.requireActual('../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../helpers/set-cron', () => ({ __esModule: true, default: (cb: () => Promise<void>) => { mockCheck = cb; } }));
jest.mock('../models', () => ({
  Device: { findByCapability: async () => mockThermostats },
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));

const at = (hour: number, minute = 0) => new Date(2026, 11, 16, hour, minute);
const reading = (start: Date, end: Date | null, value: number) => ({ start, end, value });

type Readings = ReturnType<typeof reading>[];

function thermostat(id: number, name: string, temperatures: Readings, targets: Readings) {
  const current = (readings: Readings) => readings.find(r => r.end === null)!.value;

  return {
    id,
    name,
    getThermostatCapability: () => ({
      getCurrentTemperatureHistory: async () => temperatures,
      getTargetTemperatureHistory: async () => targets,
      getCurrentTemperature: async () => current(temperatures),
      getTargetTemperature: async () => current(targets)
    })
  };
}

describe('hasBeenBelowTargetThroughout', () => {
  const { hasBeenBelowTargetThroughout } = require('./heating-below-target');
  const since = at(9);

  it('is true when the temperature has stayed more than the tolerance below target', () => {
    expect(hasBeenBelowTargetThroughout([reading(at(8), at(10), 18.9), reading(at(10), null, 18.5)], [reading(at(7), null, 20)], since, 1)).toBe(true);
  });

  it('is false when the temperature was within the tolerance at any point', () => {
    expect(hasBeenBelowTargetThroughout([reading(at(8), at(10), 18.9), reading(at(10), at(10, 30), 19), reading(at(10, 30), null, 18.5)], [reading(at(7), null, 20)], since, 1)).toBe(false);
  });

  it('is false when the target was lower at any point', () => {
    expect(hasBeenBelowTargetThroughout([reading(at(8), null, 18.5)], [reading(at(7), at(11), 19), reading(at(11), null, 20)], since, 1)).toBe(false);
  });

  it('is false without readings covering the whole window', () => {
    expect(hasBeenBelowTargetThroughout([reading(at(10), null, 15)], [reading(at(7), null, 20)], since, 1)).toBe(false);
  });

  it('is false for a zone that is switched off', () => {
    expect(hasBeenBelowTargetThroughout([reading(at(8), null, 12)], [reading(at(7), null, 0)], since, 1)).toBe(false);
  });
});

describe('heating-below-target', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: at(12) });
    mockNotify.mockClear();
    emptyStateDirectory(mockStateDirectory);
    require('./heating-below-target').default({ checkCron: '*/10 * * * *', toleranceDegrees: 1, durationMinutes: 180, audience: 'admins' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('notifies once, listing every room below target', async () => {
    const cold = thermostat(1, 'Living Room Thermostat', [reading(at(8), null, 18.43)], [reading(at(7), null, 20)]);
    const colder = thermostat(2, 'Playroom Thermostat', [reading(at(8), null, 17.9)], [reading(at(7), null, 20.5)]);
    const warm = thermostat(3, 'Office Thermostat', [reading(at(8), null, 19.5)], [reading(at(7), null, 20)]);

    mockThermostats = [cold, colder, warm];
    await mockCheck();
    await mockCheck();

    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      audience: 'admins',
      devices: [cold, colder],
      message: 'Below target for over 3 hours: Living Room Thermostat at 18.4° (target 20°), Playroom Thermostat at 17.9° (target 20.5°).'
    }));
  });

  it('notifies when a room gets back to within the tolerance of its target', async () => {
    const temperatures = [reading(at(8), null, 18.4)];

    mockThermostats = [thermostat(1, 'Living Room Thermostat', temperatures, [reading(at(7), null, 20)])];
    await mockCheck();

    jest.setSystemTime(at(14));
    temperatures[0] = reading(at(8), null, 19.1);
    await mockCheck();

    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({
      severity: 'notice',
      message: '✅ Back to target: Living Room Thermostat (after 5 hours).'
    }));
  });
});
