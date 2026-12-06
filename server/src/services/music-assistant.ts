import config from '../config';

async function command(name: string, args: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${config.music_assistant.url}/api`, {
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
}

export function playMedia(playerId: string, media: string): Promise<void> {
  return command('player_queues/play_media', { queue_id: playerId, media, option: 'replace' });
}
