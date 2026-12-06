import { askClaude } from './claude';
import { fetchForecast } from './weather';

const mockCreate = jest.fn();

jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ beta: { messages: { create: mockCreate } } })),
}));

jest.mock('./weather', () => ({ fetchForecast: jest.fn() }));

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

beforeEach(() => {
  mockCreate.mockReset();
});

describe('askClaude', () => {
  it('searches near home, with the household context, and returns the spoken text', async () => {
    mockCreate.mockResolvedValue({
      stop_reason: 'end_turn',
      content: [
        { type: 'server_tool_use', id: 'search-1', name: 'web_search', input: {} },
        { type: 'text', text: 'Light rain tomorrow, ' },
        { type: 'text', text: 'with a high of 9.' },
      ],
    });

    expect(await askClaude("What's the weather tomorrow?")).toBe('Light rain tomorrow, with a high of 9.');

    const [request] = mockCreate.mock.calls[0];

    expect(request.system).toContain('The household lives in Exampleton.');
    expect(request.tools[1].user_location).toEqual({
      type: 'approximate',
      city: 'Exampleton',
      region: 'England',
      country: 'GB',
      timezone: 'Europe/London',
    });
    expect(request.fallbacks).toBe('default');
  });

  it('resumes a paused search turn', async () => {
    const paused = [{ type: 'server_tool_use', id: 'search-1', name: 'web_search', input: {} }];

    mockCreate
      .mockResolvedValueOnce({ stop_reason: 'pause_turn', content: paused })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Paris.' }] });

    expect(await askClaude('What is the capital of France?')).toBe('Paris.');
    expect(mockCreate.mock.calls[1][0].messages).toEqual([
      { role: 'user', content: 'What is the capital of France?' },
      { role: 'assistant', content: paused },
    ]);
  });

  it('answers the forecast tool from Open-Meteo', async () => {
    const toolUse = { type: 'tool_use', id: 'forecast-1', name: 'get_forecast', input: {} };

    jest.mocked(fetchForecast).mockResolvedValue({ now: { temperature: 7 } } as Awaited<ReturnType<typeof fetchForecast>>);
    mockCreate
      .mockResolvedValueOnce({ stop_reason: 'tool_use', content: [toolUse] })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: "It's 7 degrees." }] });

    expect(await askClaude('How cold is it?')).toBe("It's 7 degrees.");
    expect(fetchForecast).toHaveBeenCalledWith(51.8, -0.2);
    expect(mockCreate.mock.calls[1][0].messages.slice(1)).toEqual([
      { role: 'assistant', content: [toolUse] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'forecast-1', content: '{"now":{"temperature":7}}' }] },
    ]);
  });

  it('declines politely when Claude refuses', async () => {
    mockCreate.mockResolvedValue({ stop_reason: 'refusal', content: [] });

    expect(await askClaude('Something it refuses')).toBe("Sorry, I can't help with that.");
  });
});
