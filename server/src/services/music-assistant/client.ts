import ws from 'ws';
import config from '../../config';
import logger from '../../logger';
import type { MediaSearchResult, MediaType } from '../../models/capabilities';

const RECONNECT_DELAY_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 30_000;

export interface Player {
  id: string;
  isAvailable: boolean;
  volume: number | null;
  isPlaying: boolean;
}

interface MusicAssistantPlayer {
  player_id: string;
  type: string;
  available: boolean;
  volume_level: number | null;
  group_volume: number;
  playback_state: string;
}

interface MusicAssistantItem {
  name: string;
  uri: string;
  artists?: { name: string }[];
}

export async function command<T = unknown>(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`https://${config.music_assistant.host}/api`, {
    signal,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.music_assistant.api_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ message_id: name, command: name, args }),
  });

  if (!response.ok) {
    throw new Error(`Music Assistant ${name} failed (${response.status}): ${await response.text()}`);
  }

  return response.json();
}

function toPlayer(player: MusicAssistantPlayer): Player {
  return {
    id: player.player_id,
    isAvailable: player.available,
    volume: player.type === 'group' ? player.group_volume : player.volume_level,
    isPlaying: player.playback_state === 'playing',
  };
}

export async function getPlayers(): Promise<Player[]> {
  return (await command<MusicAssistantPlayer[]>('players/all', {})).map(toPlayer);
}

// Events start once authenticated. An idle player sends none, so each connection starts by reading every player.
export function watchPlayers(onPlayer: (player: Player) => Promise<void>, onDisconnected: () => Promise<void>): void {
  const socket = new ws(`wss://${config.music_assistant.host}/ws`);
  let isAlive = true;
  const heartbeat = setInterval(() => {
    if (!isAlive) {
      socket.terminate();
    }

    isAlive = false;
    socket.ping();
  }, HEARTBEAT_INTERVAL_MS);
  const report = (players: Player[]) => Promise.all(players.map(onPlayer)).catch((error) => logger.error(error, "Couldn't record Music Assistant's players"));

  socket.on('pong', () => {
    isAlive = true;
  });

  socket.on('message', (data) => {
    const message = JSON.parse(data.toString());

    if (message.server_version !== undefined) {
      socket.send(JSON.stringify({ message_id: 'auth', command: 'auth', args: { token: config.music_assistant.api_token } }));
    } else if (message.message_id === 'auth') {
      if (message.error_code !== undefined) {
        logger.error(`Music Assistant refused the websocket's token: ${message.details}`);
        socket.close();
      } else {
        getPlayers().then(report, (error) => logger.error(error, "Couldn't read Music Assistant's players"));
      }
    } else if (message.event === 'player_updated' || message.event === 'player_added') {
      report([toPlayer(message.data)]);
    }
  });

  socket.on('error', (error) => logger.error(error, 'Music Assistant websocket failed'));

  socket.on('close', () => {
    clearInterval(heartbeat);
    onDisconnected().catch((error) => logger.error(error));
    setTimeout(() => watchPlayers(onPlayer, onDisconnected), RECONNECT_DELAY_MS);
  });
}

export async function searchMusic(provider: string, query: string, type: MediaType, signal?: AbortSignal): Promise<MediaSearchResult | null> {
  const results = await command<Record<string, MusicAssistantItem[] | undefined>>('music/search', {
    search_query: query,
    media_types: [type],
    // Spotify leaves gaps in playlist results, which come back as fewer items than asked for, so a limit of 1 can find nothing.
    limit: 5,
    providers: ['spotify'],
  }, signal);
  const [first] = results[`${type}s`] ?? [];

  if (first === undefined) {
    return null;
  }

  // Music Assistant searches only one Spotify account, as they share a catalogue; the account in the URI is the one that plays it.
  const uri = first.uri.replace(/^[^:]+/, provider);

  return { name: first.name, artists: (first.artists ?? []).map((artist) => artist.name), uri };
}
