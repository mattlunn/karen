import { command, getPlayers, searchMusic } from './client';

jest.mock('../../config', () => ({
  __esModule: true,
  default: { music_assistant: { host: 'music-assistant', api_token: 'token' } },
}));

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock;
});

describe('command', () => {
  it('sends the command and its arguments to the API, with the token', async () => {
    fetchMock.mockResolvedValue(Response.json(null));

    await command('player_queues/play_media', { queue_id: 'player-1', media: 'spotify://track/abc' });

    const [url, init] = fetchMock.mock.calls[0];

    expect(url).toBe('https://music-assistant/api');
    expect(init.headers.Authorization).toBe('Bearer token');
    expect(JSON.parse(init.body)).toEqual({
      message_id: 'player_queues/play_media',
      command: 'player_queues/play_media',
      args: { queue_id: 'player-1', media: 'spotify://track/abc' },
    });
  });

  it('throws when Music Assistant refuses', async () => {
    fetchMock.mockResolvedValue(new Response('Authentication required', { status: 401 }));

    await expect(command('players/all', {})).rejects.toThrow('(401)');
  });
});

describe('getPlayers', () => {
  it("reads each player's volume and whether it's playing", async () => {
    fetchMock.mockResolvedValue(Response.json([
      { player_id: 'player-1', type: 'player', available: true, volume_level: 70, group_volume: 70, playback_state: 'playing' },
      { player_id: 'player-2', type: 'player', available: false, volume_level: null, group_volume: 0, playback_state: 'paused' },
      { player_id: 'group-1', type: 'group', available: true, volume_level: null, group_volume: 60, playback_state: 'idle' },
    ]));

    expect(await getPlayers()).toEqual([
      { id: 'player-1', isAvailable: true, volume: 70, isPlaying: true },
      { id: 'player-2', isAvailable: false, volume: null, isPlaying: false },
      { id: 'group-1', isAvailable: true, volume: 60, isPlaying: false },
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ command: 'players/all' });
  });
});

describe('searchMusic', () => {
  it('searches Spotify for one kind of result, and returns the first, to play on the given account', async () => {
    fetchMock.mockResolvedValue(Response.json({
      tracks: [{ name: 'Hot Potato', uri: 'spotify--other://track/abc', artists: [{ name: 'The Wiggles' }] }],
    }));

    expect(await searchMusic('spotify--house', 'hot potato', 'track')).toEqual({
      name: 'Hot Potato',
      artists: ['The Wiggles'],
      uri: 'spotify--house://track/abc',
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).args).toEqual({
      search_query: 'hot potato',
      media_types: ['track'],
      limit: 5,
      providers: ['spotify'],
    });
  });

  it('returns null when nothing matches', async () => {
    fetchMock.mockResolvedValue(Response.json({ playlists: [] }));

    expect(await searchMusic('spotify--house', 'nothing like this', 'playlist')).toBeNull();
  });
});
