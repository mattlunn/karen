import { playMedia } from './music-assistant';

jest.mock('../config', () => ({
  __esModule: true,
  default: { music_assistant: { url: 'http://music-assistant:8095', api_token: 'token' } },
}));

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock;
});

describe('playMedia', () => {
  it('replaces the player\'s queue with the media', async () => {
    fetchMock.mockResolvedValue(new Response('null'));

    await playMedia('player-1', 'spotify://track/abc');

    const [url, init] = fetchMock.mock.calls[0];

    expect(url).toBe('http://music-assistant:8095/api');
    expect(init.headers.Authorization).toBe('Bearer token');
    expect(JSON.parse(init.body)).toEqual({
      message_id: 'player_queues/play_media',
      command: 'player_queues/play_media',
      args: { queue_id: 'player-1', media: 'spotify://track/abc', option: 'replace' },
    });
  });

  it('throws when Music Assistant refuses', async () => {
    fetchMock.mockResolvedValue(new Response('Authentication required', { status: 401 }));

    await expect(playMedia('player-1', 'spotify://track/abc')).rejects.toThrow('(401)');
  });
});
