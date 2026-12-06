import { Device, Log } from '../../models';
import logger from '../../logger';
import { findLights, setLights } from './actions';
import { askClaude } from './claude';
import { respondTo } from './commands';

jest.mock('../../logger', () => ({ __esModule: true, default: { info: jest.fn(), error: jest.fn() } }));
jest.mock('../../models', () => ({ Log: { notify: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('./claude', () => ({ askClaude: jest.fn() }));
jest.mock('./actions', () => ({
  findLights: jest.fn(),
  setLights: jest.fn().mockResolvedValue('OK.'),
  setTimer: jest.fn(),
  cancelAllTimers: jest.fn(),
  describeTimers: jest.fn(),
}));

const satellite = { providerId: 'kitchen' } as Device;

beforeEach(() => {
  jest.mocked(logger.info).mockClear();
  jest.mocked(Log.notify).mockClear();
});

describe('respondTo', () => {
  it('logs a command the local patterns handled', async () => {
    jest.mocked(findLights).mockResolvedValue({ lights: [], missing: [] });

    expect(await respondTo(satellite, 'Turn the lights on')).toBe('OK.');
    expect(setLights).toHaveBeenCalledWith(satellite, true, []);
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({
      satellite: 'kitchen',
      text: 'Turn the lights on',
      localIntent: 'lights',
      handledBy: 'local',
      outcome: 'answered',
      durationMs: expect.any(Number),
    }), 'voice command');
  });

  it("adds each command and its reply to the speaker's timeline, without notifying anyone", async () => {
    jest.mocked(findLights).mockResolvedValue({ lights: [], missing: [] });

    await respondTo(satellite, 'Turn the lights on');

    expect(Log.notify).toHaveBeenCalledWith({ severity: 'info', message: '"Turn the lights on" → "OK."', devices: [satellite] });
  });

  it('logs a lights command that fell through to Claude, with what Claude did', async () => {
    jest.mocked(findLights).mockResolvedValue({ lights: [], missing: ["car's heating"] });
    jest.mocked(askClaude).mockResolvedValue({ speech: 'Turning off the car.', tools: ['car_climate'], spokenDirectly: true, outcome: 'answered' });

    expect(await respondTo(satellite, "Turn the car's heating off")).toBe('Turning off the car.');
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({
      localIntent: 'lights',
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
