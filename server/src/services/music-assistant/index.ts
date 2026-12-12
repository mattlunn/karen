import config from '../../config';
import logger from '../../logger';
import { Device } from '../../models';
import { PlaybackAction } from '../../models/capabilities';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { controlQueue, getPlayers, Player, playMedia, setVolume } from './client';

Device.registerProvider('music-assistant', {
  getCapabilities() {
    return ['MEDIA_PLAYER', 'CONNECTIVITY'];
  },

  provideMediaPlayerCapability() {
    return {
      async setVolume(device: Device, volume: number) {
        await setVolume(device.providerId, volume);
        await device.getMediaPlayerCapability().setVolumeState(volume);
      },

      async playMedia(device: Device, uri: string) {
        await playMedia(device.providerId, uri);
      },

      async controlPlayback(device: Device, action: PlaybackAction) {
        await controlQueue(device.providerId, action);
      },
    };
  },

  async synchronize() {
    for (const { player_id, name } of config.music_assistant.players) {
      const device = await Device.findByProviderId('music-assistant', player_id) ?? Device.build({
        provider: 'music-assistant',
        providerId: player_id,
        manufacturer: 'Music Assistant',
        model: 'Player',
      });

      device.name = name;

      await device.save();
    }
  }
});

nowAndSetCron(createBackgroundTransaction('music-assistant:poll', async () => {
  const devices = await Device.findByProvider('music-assistant');
  const players = await getPlayers().catch((error): Player[] => {
    logger.error(error, "Couldn't poll Music Assistant's players");

    return [];
  });

  await Promise.all(devices.map(async (device) => {
    const player = players.find((candidate) => candidate.id === device.providerId);

    await device.getConnectivityCapability().setIsConnectedState(player?.isAvailable ?? false);

    if (player === undefined) {
      return;
    }

    const mediaPlayer = device.getMediaPlayerCapability();

    await mediaPlayer.setIsPlayingState(player.isPlaying);

    if (player.volume !== null) {
      await mediaPlayer.setVolumeState(player.volume);
    }
  }));
}), config.music_assistant.poll_cron);
