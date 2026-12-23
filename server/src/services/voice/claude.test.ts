import type { Device } from '../../models';
import { carClimate, findDevices, setLights } from './actions';
import { askClaude } from './claude';
import { fetchForecast } from './weather';

const mockCreate = jest.fn();

jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ beta: { messages: { create: mockCreate } } })),
}));

jest.mock('./weather', () => ({ fetchForecast: jest.fn() }));

jest.mock('./actions', () => ({
  describeHome: jest.fn().mockResolvedValue('The speaker is in the Kitchen.'),
  findDevices: jest.fn(async (_, __, targets) => ({ devices: [], targets, missing: [] })),
  setLights: jest.fn().mockResolvedValue('OK.'),
  setBrightness: jest.fn(),
  setSwitches: jest.fn(),
  describeTemperature: jest.fn(),
  setHeating: jest.fn(),
  setTimer: jest.fn(),
  cancelAllTimers: jest.fn(),
  describeTimers: jest.fn(),
  goingOut: jest.fn(),
  carClimate: jest.fn(),
  playMusic: jest.fn(),
  controlMusic: jest.fn(),
}));

jest.mock('../../config', () => ({
  __esModule: true,
  default: {
    location: { latitude: 51.8, longitude: -0.2 },
    voice: {
      claude: {
        api_key: 'key',
        context: 'The household lives in Exampleton.',
        location: { city: 'Exampleton', region: 'England', country: 'GB' },
      },
    },
  },
}));

const satellite = { name: 'Kitchen' } as Device;

function toolUse(id: string, name: string, input: object) {
  return { type: 'tool_use', id, name, input };
}

beforeEach(() => {
  mockCreate.mockReset();
});

describe('askClaude', () => {
  it('gives Claude the household, the house and its tools, and returns the spoken text', async () => {
    mockCreate.mockResolvedValue({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Light rain tomorrow, ' }, { type: 'text', text: 'with a high of 9.' }],
    });

    expect((await askClaude("What's the weather tomorrow?", satellite)).speech).toBe('Light rain tomorrow, with a high of 9.');

    const [request] = mockCreate.mock.calls[0];
    const tools = request.tools as { name: string; strict?: boolean; input_schema?: object; user_location?: object }[];

    expect(request.system).toContain('The household lives in Exampleton.');
    expect(request.system).toContain('The speaker is in the Kitchen.');
    expect(request.model).toBe('claude-haiku-5-5');
    expect(tools.map((tool) => tool.name)).toEqual([
      'set_lights', 'set_brightness', 'set_switches', 'set_tv_power', 'set_tv_channel', 'set_tv_volume', 'mute_tv', 'preheat_oven', 'get_temperature', 'set_heating', 'set_timer', 'cancel_timers', 'list_timers', 'going_out', 'car_climate', 'play_music', 'control_music', 'set_music_volume', 'get_forecast', 'web_search',
    ]);
    expect(tools[0]).toMatchObject({
      strict: true,
      input_schema: { type: 'object', required: ['targets', 'on'], additionalProperties: false },
    });
    expect(tools[0].input_schema).not.toHaveProperty('$schema');
    expect(tools.at(-1)?.user_location).toEqual({
      type: 'approximate', city: 'Exampleton', region: 'England', country: 'GB', timezone: 'Europe/London',
    });
  });

  it('says the results of house actions directly, without a second request', async () => {
    mockCreate.mockResolvedValueOnce({
      stop_reason: 'tool_use',
      content: [
        toolUse('call-1', 'set_lights', { targets: ['Lamp', 'Playroom'], on: false }),
        toolUse('call-2', 'car_climate', { action: 'preheat' }),
      ],
    });
    jest.mocked(carClimate).mockResolvedValue('Warming up the car.');

    expect(await askClaude('Turn off the lamp and the playroom lights, and warm the car', satellite)).toEqual({
      speech: 'OK. Warming up the car.',
      tools: ['set_lights', 'car_climate'],
      spokenDirectly: true,
      outcome: 'answered',
    });
    expect(findDevices).toHaveBeenCalledWith(satellite, 'LIGHT', ['Lamp', 'Playroom']);
    expect(setLights).toHaveBeenCalledWith({ devices: [], targets: ['Lamp', 'Playroom'], missing: [] }, false);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('asks Claude to word the forecast', async () => {
    jest.mocked(fetchForecast).mockResolvedValue({ now: { temperature: 7 } } as Awaited<ReturnType<typeof fetchForecast>>);
    mockCreate
      .mockResolvedValueOnce({ stop_reason: 'tool_use', content: [toolUse('call-1', 'get_forecast', {})] })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: "It's 7 degrees." }] });

    expect((await askClaude('How cold is it?', satellite)).speech).toBe("It's 7 degrees.");
    expect(fetchForecast).toHaveBeenCalledWith(51.8, -0.2);
    expect(mockCreate.mock.calls[1][0].messages[2].content[0].content).toBe('{"now":{"temperature":7}}');
  });

  it('reports a call that does not match its tool as an error, without running it', async () => {
    mockCreate
      .mockResolvedValueOnce({ stop_reason: 'tool_use', content: [toolUse('call-1', 'set_lights', { on: 'yes' })] })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sorry.' }] });
    jest.mocked(setLights).mockClear();

    await askClaude('Lights', satellite);

    expect(setLights).not.toHaveBeenCalled();
    expect(mockCreate.mock.calls[1][0].messages[2].content[0]).toMatchObject({ tool_use_id: 'call-1', is_error: true });
  });

  it('apologises rather than resuming a paused search', async () => {
    mockCreate.mockResolvedValueOnce({ stop_reason: 'pause_turn', content: [] });

    expect((await askClaude('Who won the match last night?', satellite)).speech).toBe("Sorry, I couldn't find that out quickly enough.");
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('apologises when the whole question takes longer than 10 seconds', async () => {
    jest.useFakeTimers();

    mockCreate.mockImplementationOnce((_params, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));

    const answer = askClaude('Something slow', satellite);

    await jest.advanceTimersByTimeAsync(10_000);

    expect(await answer).toMatchObject({ speech: "Sorry, I couldn't find that out quickly enough.", outcome: 'too_slow' });
    jest.useRealTimers();
  });

  it('still fails loudly on other errors', async () => {
    mockCreate.mockRejectedValueOnce(new Error('connection refused'));

    await expect(askClaude('Who wrote Pride and Prejudice?', satellite)).rejects.toThrow('connection refused');
  });

  it('declines politely when Claude refuses', async () => {
    mockCreate.mockResolvedValue({ stop_reason: 'refusal', content: [] });

    expect((await askClaude('Something it refuses', satellite)).speech).toBe("Sorry, I can't help with that.");
  });
});
