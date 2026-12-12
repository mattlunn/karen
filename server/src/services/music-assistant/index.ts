import config from '../../config';
import { Device } from '../../models';
import { MediaType, PlaybackAction } from '../../models/capabilities';
import { controlQueue, Player, playMedia, searchMusic, setVolume, watchPlayers } from './client';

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

      getAccounts() {
        return config.music_assistant.spotify_accounts.map((account) => account.name);
      },

      async searchMedia(_device: Device, query: string, type: MediaType, account: string | null, signal?: AbortSignal) {
        const spotify = account === null
          ? config.music_assistant.spotify_accounts[0]
          : config.music_assistant.spotify_accounts.find((candidate) => candidate.name === account);

        if (spotify === undefined) {
          throw new Error(`There's no Music Assistant account called ${account}`);
        }

        return searchMusic(spotify.provider, query, type, signal);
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

async function recordPlayer(player: Player): Promise<void> {
  const device = await Device.findByProviderId('music-assistant', player.id);

  if (device === null) {
    return;
  }

  const mediaPlayer = device.getMediaPlayerCapability();

  await device.getConnectivityCapability().setIsConnectedState(player.isAvailable);
  await mediaPlayer.setIsPlayingState(player.isPlaying);

  if (player.volume !== null) {
    await mediaPlayer.setVolumeState(player.volume);
  }
}

async function recordDisconnected(): Promise<void> {
  const devices = await Device.findByProvider('music-assistant');

  await Promise.all(devices.map((device) => device.getConnectivityCapability().setIsConnectedState(false)));
}

watchPlayers(recordPlayer, recordDisconnected);
