import { createStateDirectory, emptyStateDirectory } from '../testing/fake-restart';

const mockNotify = jest.fn();
const mockStateDirectory = createStateDirectory();
let mockCheck: () => Promise<void>;
let mockThermostats: unknown[] = [];
let mockHeatPumpModes: { value: string }[] = [];

jest.mock('../state', () => {
  const { StateStore } = jest.requireActual('../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../helpers/set-cron', () => ({ __esModule: true, default: (cb: () => Promise<void>) => { mockCheck = cb; } }));
jest.mock('../models', () => ({
  Device: {
    findByCapability: async (capability: string) => capability === 'HEAT_PUMP'
      ? [{ getHeatPumpCapability: () => ({ getModeHistory: async () => mockHeatPumpModes }) }]
      : mockThermostats
  },
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));

const at = (hour: number, minute = 0) => new Date(2026, 11, 16, hour, minute);
const reading = (start: Date, end: Date | null, value: number) => ({ start, end, value });

type Readings = ReturnType<typeof reading>[];

function thermostat(id: number, name: string, temperatures: Readings, targets: Readings, isPassive = false) {
  const current = (readings: Readings) => readings.find(r => r.end === null)!.value;

  return {
    id,
    name,
    getThermostatCapability: () => ({
      getCurrentTemperatureHistory: async () => temperatures,
      getTargetTemperatureHistory: async () => targets,
      getCurrentTemperature: async () => current(temperatures),
      getTargetTemperature: async () => current(targets),
      getIsPassive: async () => isPassive
    })
  };
}

describe('isNotWarmingTowardsTarget', () => {
  const { isNotWarmingTowardsTarget } = require('./heating-below-target');
  const since = at(9);
  const until = at(12);
  const check = (temperatures: Readings, targets: Readings) => isNotWarmingTowardsTarget(temperatures, targets, since, until, 0.5, 0.2);

  it('is true when the temperature has stayed below target without rising', () => {
    expect(check([reading(at(8), at(10), 19.2), reading(at(10), null, 19.3)], [reading(at(7), null, 20)])).toBe(true);
  });

  it('is true when the temperature is falling', () => {
    expect(check([reading(at(8), at(10), 19.4), reading(at(10), null, 18.6)], [reading(at(7), null, 20)])).toBe(true);
  });

  it('is false while the temperature is still rising towards target', () => {
    expect(check([reading(at(8), at(10), 18.6), reading(at(10), null, 19.1)], [reading(at(7), null, 20)])).toBe(false);
  });

  it('is false when the temperature was within the tolerance at any point', () => {
    expect(check([reading(at(8), at(10), 19.3), reading(at(10), at(10, 30), 19.6), reading(at(10, 30), null, 19.2)], [reading(at(7), null, 20)])).toBe(false);
  });

  it('is false when the target was lower at any point', () => {
    expect(check([reading(at(8), null, 18.5)], [reading(at(7), at(11), 18.5), reading(at(11), null, 20)])).toBe(false);
  });

  it('is false without readings covering the whole window', () => {
    expect(check([reading(at(10), null, 15)], [reading(at(7), null, 20)])).toBe(false);
  });

  it('is false for a zone that is switched off', () => {
    expect(check([reading(at(8), null, 12)], [reading(at(7), null, 0)])).toBe(false);
  });
});

describe('heating-below-target', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: at(12) });
    mockNotify.mockClear();
    mockHeatPumpModes = [{ value: 'HEATING' }];
    emptyStateDirectory(mockStateDirectory);
    require('./heating-below-target').default({ checkCron: '*/10 * * * *', toleranceDegrees: 0.5, durationMinutes: 240, minimumRiseDegrees: 0.2, audience: 'admins' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('notifies once, listing every room below target', async () => {
    const cold = thermostat(1, 'Living Room Thermostat', [reading(at(8), null, 18.43)], [reading(at(7), null, 20)]);
    const colder = thermostat(2, 'Playroom Thermostat', [reading(at(8), null, 17.9)], [reading(at(7), null, 20.5)]);
    const warm = thermostat(3, 'Office Thermostat', [reading(at(8), null, 19.6)], [reading(at(7), null, 20)]);
    const passive = thermostat(4, 'Landing Thermostat', [reading(at(8), null, 17)], [reading(at(7), null, 21)], true);

    mockThermostats = [cold, colder, warm, passive];
    await mockCheck();
    await mockCheck();

    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      audience: 'admins',
      devices: [cold, colder],
      message: 'Not warming up towards target over the last 4 hours: Living Room Thermostat at 18.4° (target 20°), Playroom Thermostat at 17.9° (target 20.5°).'
    }));
  });

  it('waits while the heat pump has been heating hot water instead', async () => {
    mockThermostats = [thermostat(1, 'Living Room Thermostat', [reading(at(7), null, 18.4)], [reading(at(7), null, 20)])];
    mockHeatPumpModes = [{ value: 'HEATING' }, { value: 'DHW' }, { value: 'HEATING' }];
    await mockCheck();

    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('notifies when a room gets back to within the tolerance of its target', async () => {
    const temperatures = [reading(at(8), null, 18.4)];

    mockThermostats = [thermostat(1, 'Living Room Thermostat', temperatures, [reading(at(7), null, 20)])];
    await mockCheck();

    jest.setSystemTime(at(14));
    temperatures[0] = reading(at(8), null, 19.5);
    await mockCheck();

    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({
      severity: 'notice',
      message: '✅ Back to target: Living Room Thermostat (after 6 hours).'
    }));
  });
});
