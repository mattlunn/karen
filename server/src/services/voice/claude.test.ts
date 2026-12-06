import type { Device } from '../../models';
import { setLights } from './actions';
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
  setLights: jest.fn().mockResolvedValue('OK.'),
  setTimer: jest.fn(),
  cancelAllTimers: jest.fn(),
  describeTimers: jest.fn(),
  goingOut: jest.fn(),
  carClimate: jest.fn(),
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

const satellite = { providerId: 'kitchen' } as Device;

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

    expect(await askClaude("What's the weather tomorrow?", satellite)).toBe('Light rain tomorrow, with a high of 9.');

    const [request] = mockCreate.mock.calls[0];
    const tools = request.tools as { name: string; strict?: boolean; input_schema?: object; user_location?: object }[];

    expect(request.system).toContain('The household lives in Exampleton.');
    expect(request.system).toContain('The speaker is in the Kitchen.');
    expect(request.model).toBe('claude-haiku-5-5');
    expect(tools.map((tool) => tool.name)).toEqual([
      'set_lights', 'set_timer', 'cancel_timers', 'list_timers', 'going_out', 'car_climate', 'get_forecast', 'web_search',
    ]);
    expect(tools[0]).toMatchObject({
      strict: true,
      input_schema: { type: 'object', required: ['targets', 'on'], additionalProperties: false },
    });
    expect(tools[0].input_schema).not.toHaveProperty('$schema');
    expect(tools[7].user_location).toEqual({
      type: 'approximate', city: 'Exampleton', region: 'England', country: 'GB', timezone: 'Europe/London',
    });
  });

  it('runs the house tools Claude calls, and sends back their results', async () => {
    const call = toolUse('call-1', 'set_lights', { targets: ['Lamp', 'Playroom'], on: false });

    mockCreate
      .mockResolvedValueOnce({ stop_reason: 'tool_use', content: [call] })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] });

    expect(await askClaude('Turn off the lamp and the playroom lights', satellite)).toBe('Done.');
    expect(setLights).toHaveBeenCalledWith(satellite, false, ['Lamp', 'Playroom']);
    expect(mockCreate.mock.calls[1][0].messages.slice(1)).toEqual([
      { role: 'assistant', content: [call] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-1', content: 'OK.' }] },
    ]);
  });

  it('answers the forecast tool from Open-Meteo', async () => {
    jest.mocked(fetchForecast).mockResolvedValue({ now: { temperature: 7 } } as Awaited<ReturnType<typeof fetchForecast>>);
    mockCreate
      .mockResolvedValueOnce({ stop_reason: 'tool_use', content: [toolUse('call-1', 'get_forecast', {})] })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: "It's 7 degrees." }] });

    expect(await askClaude('How cold is it?', satellite)).toBe("It's 7 degrees.");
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

  it('resumes a paused search turn', async () => {
    const paused = [{ type: 'server_tool_use', id: 'search-1', name: 'web_search', input: {} }];

    mockCreate
      .mockResolvedValueOnce({ stop_reason: 'pause_turn', content: paused })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Paris.' }] });

    expect(await askClaude('What is the capital of France?', satellite)).toBe('Paris.');
    expect(mockCreate.mock.calls[1][0].messages).toEqual([
      { role: 'user', content: 'What is the capital of France?' },
      { role: 'assistant', content: paused },
    ]);
  });

  it('declines politely when Claude refuses', async () => {
    mockCreate.mockResolvedValue({ stop_reason: 'refusal', content: [] });

    expect(await askClaude('Something it refuses', satellite)).toBe("Sorry, I can't help with that.");
  });
});
