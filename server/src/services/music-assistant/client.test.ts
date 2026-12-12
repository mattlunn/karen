import { controlQueue, getPlayers, playMedia, searchMusic, setVolume } from './client';

jest.mock('../../config', () => ({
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

describe('setVolume', () => {
  it('sets the player\'s volume', async () => {
    fetchMock.mockResolvedValue(Response.json(null));

    await setVolume('player-1', 40);

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      message_id: 'players/cmd/volume_set',
      command: 'players/cmd/volume_set',
      args: { player_id: 'player-1', volume_level: 40 },
    });
  });
});

describe('getPlayers', () => {
  it("reads each player's volume and whether it's playing", async () => {
    fetchMock.mockResolvedValue(Response.json([
      { player_id: 'player-1', available: true, volume_level: 70, playback_state: 'playing' },
      { player_id: 'player-2', available: false, volume_level: null, playback_state: 'paused' },
    ]));

    expect(await getPlayers()).toEqual([
      { id: 'player-1', isAvailable: true, volume: 70, isPlaying: true },
      { id: 'player-2', isAvailable: false, volume: null, isPlaying: false },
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

describe('controlQueue', () => {
  it.each([
    ['pause', 'player_queues/pause'],
    ['resume', 'player_queues/play'],
    ['stop', 'player_queues/stop'],
    ['next', 'player_queues/next'],
  ] as const)('%s sends %s', async (action, command) => {
    fetchMock.mockResolvedValue(Response.json(null));

    await controlQueue('player-1', action);

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ command, args: { queue_id: 'player-1' } });
  });
});
