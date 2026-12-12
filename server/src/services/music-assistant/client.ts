import config from '../../config';
import type { PlaybackAction } from '../../models/capabilities';

export type MusicType = 'track' | 'artist' | 'album' | 'playlist';

export interface MusicSearchResult {
  name: string;
  artists: string[];
  uri: string;
}

export interface Player {
  id: string;
  isAvailable: boolean;
  volume: number | null;
  isPlaying: boolean;
}

interface MusicAssistantItem {
  name: string;
  uri: string;
  artists?: { name: string }[];
}

async function command<T>(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${config.music_assistant.url}/api`, {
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

export async function playMedia(playerId: string, media: string): Promise<void> {
  await command('player_queues/play_media', { queue_id: playerId, media, option: 'replace' });
}

export async function setVolume(playerId: string, volumeLevel: number): Promise<void> {
  await command('players/cmd/volume_set', { player_id: playerId, volume_level: volumeLevel });
}

export async function getPlayers(): Promise<Player[]> {
  const players = await command<{ player_id: string; available: boolean; volume_level: number | null; playback_state: string }[]>('players/all', {});

  return players.map((player) => ({
    id: player.player_id,
    isAvailable: player.available,
    volume: player.volume_level,
    isPlaying: player.playback_state === 'playing',
  }));
}

export async function searchMusic(provider: string, query: string, type: MusicType, signal?: AbortSignal): Promise<MusicSearchResult | null> {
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

export async function controlQueue(playerId: string, action: PlaybackAction): Promise<void> {
  const commands = { pause: 'player_queues/pause', resume: 'player_queues/play', stop: 'player_queues/stop', next: 'player_queues/next' };

  await command(commands[action], { queue_id: playerId });
}
