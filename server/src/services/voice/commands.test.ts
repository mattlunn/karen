import { Device, Log } from '../../models';
import logger from '../../logger';
import { findDevices, preheatOven, setLights, setSwitches } from './actions';
import { askClaude } from './claude';
import { respondTo } from './commands';

jest.mock('../../logger', () => ({ __esModule: true, default: { info: jest.fn(), error: jest.fn() } }));
jest.mock('../../models', () => ({ Log: { notify: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('./claude', () => ({ askClaude: jest.fn() }));
jest.mock('./actions', () => ({
  findDevices: jest.fn(),
  setLights: jest.fn().mockResolvedValue('OK.'),
  setSwitches: jest.fn().mockResolvedValue('OK.'),
  preheatOven: jest.fn().mockResolvedValue('Preheating the oven.'),
  setTimer: jest.fn(),
  cancelAllTimers: jest.fn(),
  describeTimers: jest.fn(),
  getSatelliteId: jest.fn().mockReturnValue('kitchen'),
}));

const satellite = { name: 'Kitchen' } as Device;

beforeEach(() => {
  jest.mocked(logger.info).mockClear();
  jest.mocked(Log.notify).mockClear();
});

describe('respondTo', () => {
  it('logs a command the local patterns handled', async () => {
    const lights = { devices: [], targets: [], missing: [] };

    jest.mocked(findDevices).mockResolvedValue(lights);

    expect(await respondTo(satellite, 'Turn the lights on')).toBe('OK.');
    expect(setLights).toHaveBeenCalledWith(lights, true);
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({
      satellite: 'kitchen',
      text: 'Turn the lights on',
      localIntent: 'on_off',
      handledBy: 'local',
      outcome: 'answered',
      durationMs: expect.any(Number),
    }), 'voice command');
  });

  it("adds each command and its reply to the speaker's timeline, without notifying anyone", async () => {
    jest.mocked(findDevices).mockResolvedValue({ devices: [], targets: [], missing: [] });

    await respondTo(satellite, 'Turn the lights on');

    expect(Log.notify).toHaveBeenCalledWith({ severity: 'info', message: '"Turn the lights on" → "OK."', devices: [satellite] });
  });

  it('turns on a switch that has no light by that name', async () => {
    jest.mocked(findDevices).mockImplementation(async (_, capability, targets) => ({ devices: [], targets, missing: capability === 'LIGHT' ? targets : [] }));

    expect(await respondTo(satellite, 'Turn on the fireplace')).toBe('OK.');
    expect(setSwitches).toHaveBeenCalledWith({ devices: [], targets: ['fireplace'], missing: [] }, true);
  });

  it("turns off the TV in the speaker's room", async () => {
    const tvs = { devices: [{ name: 'Kitchen TV' } as Device], targets: [], missing: [] };

    jest.mocked(findDevices).mockResolvedValue(tvs);

    expect(await respondTo(satellite, 'Turn the television off')).toBe('OK.');
    expect(findDevices).toHaveBeenCalledWith(satellite, 'TELEVISION', []);
    expect(setSwitches).toHaveBeenCalledWith(tvs, false);
  });

  it("leaves it to Claude when there's no TV in the speaker's room", async () => {
    jest.mocked(findDevices).mockResolvedValue({ devices: [], targets: [], missing: [] });
    jest.mocked(askClaude).mockResolvedValue({ speech: 'OK.', tools: ['set_switches'], spokenDirectly: true, outcome: 'answered' });

    await respondTo(satellite, 'Turn the television off');

    expect(askClaude).toHaveBeenCalledWith('Turn the television off', satellite);
  });

  it('preheats an oven by name', async () => {
    const ovens = { devices: [], targets: ['oven'], missing: [] };

    jest.mocked(findDevices).mockResolvedValue(ovens);

    expect(await respondTo(satellite, 'Preheat the oven')).toBe('Preheating the oven.');
    expect(findDevices).toHaveBeenCalledWith(satellite, 'OVEN', ['oven']);
    expect(preheatOven).toHaveBeenCalledWith(ovens);
  });

  it("leaves preheating something that isn't an oven to Claude", async () => {
    jest.mocked(preheatOven).mockClear();
    jest.mocked(findDevices).mockImplementation(async (_, __, targets) => ({ devices: [], targets, missing: targets }));
    jest.mocked(askClaude).mockResolvedValue({ speech: 'Warming up the car.', tools: ['car_climate'], spokenDirectly: true, outcome: 'answered' });

    expect(await respondTo(satellite, 'Preheat the car')).toBe('Warming up the car.');
    expect(preheatOven).not.toHaveBeenCalled();
  });

  it('logs an on/off command that fell through to Claude, with what Claude did', async () => {
    jest.mocked(findDevices).mockImplementation(async (_, __, targets) => ({ devices: [], targets, missing: targets }));
    jest.mocked(askClaude).mockResolvedValue({ speech: 'Turning off the car.', tools: ['car_climate'], spokenDirectly: true, outcome: 'answered' });

    expect(await respondTo(satellite, "Turn the car's heating off")).toBe('Turning off the car.');
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({
      localIntent: 'on_off',
      handledBy: 'claude',
      localFellThrough: true,
      tools: ['car_climate'],
      spokenDirectly: true,
    }), 'voice command');
  });

  it('logs a failed command before passing the error on', async () => {
    jest.mocked(askClaude).mockRejectedValue(new Error('connection refused'));

    await expect(respondTo(satellite, 'Who wrote Pride and Prejudice?')).rejects.toThrow('connection refused');
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ localIntent: null, outcome: 'error' }), 'voice command');
    expect(Log.notify).toHaveBeenCalledWith(expect.objectContaining({ message: '"Who wrote Pride and Prejudice?" → failed' }));
  });
});
