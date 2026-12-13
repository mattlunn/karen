import { z } from 'zod';
import state from '../state';
import { Device, Log } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';

export const parameters = z.object({
  buttonName: z.string(),
  playerName: z.string(),
  // A media URI the player's provider understands, e.g. spotify://track/<id>.
  media: z.string(),
  volume: z.number().int().min(0).max(100),
});

async function restoreVolume(player: Device, stateKey: string): Promise<void> {
  const volume = state.get<number>(stateKey);

  if (volume !== undefined) {
    state.delete(stateKey);
    await player.getCapabilityInstance('MEDIA_PLAYER').setVolume(volume);
  }
}

export default function ({ buttonName, playerName, media, volume }: z.infer<typeof parameters>) {
  const stateKey = `play-music-on-button.volume-to-restore.${playerName}`;

  DeviceCapabilityEvents.onButtonPressed(
    device => device.name === buttonName,
    createBackgroundTransaction('automations:play-music-on-button', async () => {
      const player = await Device.findByNameOrError(playerName);
      const mediaPlayer = player.getCapabilityInstance('MEDIA_PLAYER');

      try {
        // Pressed again mid-song: keep the volume from before the first press.
        if (state.get(stateKey) === undefined) {
          const current = await mediaPlayer.getVolumeEvent();

          if (current !== null) {
            state.set(stateKey, current.value);
          }
        }

        await mediaPlayer.setVolume(volume);
        await mediaPlayer.playMedia(media);
      } catch (err) {
        await Log.notify({ severity: 'warning', message: `🎵 ${buttonName} couldn't start the music: ${err}` });
        await restoreVolume(player, stateKey);
      }
    })
  );

  DeviceCapabilityEvents.onMediaPlayerIsPlayingEnd(
    device => device.name === playerName,
    createBackgroundTransaction('automations:play-music-on-button:restore-volume', async () => {
      await restoreVolume(await Device.findByNameOrError(playerName), stateKey);
    })
  );
}
