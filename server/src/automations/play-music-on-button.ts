import { z } from 'zod';
import dayjs from '../dayjs';
import { Log } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import durableTimer from '../helpers/durable-timer';
import { getPlayerState, playMedia, setVolume } from '../services/music-assistant';

export const parameters = z.object({
  buttonName: z.string(),
  // Music Assistant's player id, from its settings for the player.
  playerId: z.string(),
  // A Music Assistant media URI, e.g. spotify://track/<id>.
  media: z.string(),
  volume: z.number().int().min(0).max(100),
});

const RESTORE_CHECK_INTERVAL = dayjs.duration(15, 'second');

const restoreVolumeTimer = durableTimer('play-music-on-button-restore-volume', async (playerId: string, { volume }: { volume: number }) => {
  const { playbackState } = await getPlayerState(playerId);

  if (playbackState === 'playing') {
    restoreVolumeTimer.start(playerId, RESTORE_CHECK_INTERVAL, { volume });
  } else {
    await setVolume(playerId, volume);
  }
});

export default function ({ buttonName, playerId, media, volume }: z.infer<typeof parameters>) {
  DeviceCapabilityEvents.onButtonPressed(
    device => device.name === buttonName,
    createBackgroundTransaction('automations:play-music-on-button', async () => {
      try {
        // Pressed again mid-song: keep the volume from before the first press.
        const volumeToRestore = restoreVolumeTimer.getPendingPayload(playerId)?.volume ?? (await getPlayerState(playerId)).volume;

        await setVolume(playerId, volume);

        if (volumeToRestore !== null) {
          restoreVolumeTimer.start(playerId, RESTORE_CHECK_INTERVAL, { volume: volumeToRestore });
        }

        await playMedia(playerId, media);
      } catch (err) {
        await Log.notify({ severity: 'warning', message: `🎵 ${buttonName} couldn't start the music: ${err}` });
      }
    })
  );
}
