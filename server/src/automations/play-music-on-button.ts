import { z } from 'zod';
import { Log } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { playMedia, setVolume } from '../services/music-assistant';

export const parameters = z.object({
  buttonName: z.string(),
  // Music Assistant's player id, from its settings for the player.
  playerId: z.string(),
  // A Music Assistant media URI, e.g. spotify://track/<id>.
  media: z.string(),
  volume: z.number().int().min(0).max(100),
});

export default function ({ buttonName, playerId, media, volume }: z.infer<typeof parameters>) {
  DeviceCapabilityEvents.onButtonPressed(
    device => device.name === buttonName,
    createBackgroundTransaction('automations:play-music-on-button', async () => {
      try {
        await setVolume(playerId, volume);
        await playMedia(playerId, media);
      } catch (err) {
        await Log.notify({ severity: 'warning', message: `🎵 ${buttonName} couldn't start the music: ${err}` });
      }
    })
  );
}
