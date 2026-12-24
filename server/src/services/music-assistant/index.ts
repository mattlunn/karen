import config from '../../config';
import { ProviderDevice } from '../../models';
import { MediaType, PlaybackAction } from '../../models/capabilities';
import { command, Player, searchMusic, watchPlayers } from './client';

ProviderDevice.registerProvider('music-assistant', {
  getCapabilityTypes() {
    return ['MEDIA_PLAYER', 'CONNECTIVITY'];
  },

  provideMediaPlayerCapability() {
    return {
      async setVolume(providerDevice: ProviderDevice, volume: number) {
        await command('players/cmd/volume_set', { player_id: providerDevice.providerId, volume_level: volume });
        await providerDevice.getCapabilityInstance('MEDIA_PLAYER').setVolumeState(volume);
      },

      async playMedia(providerDevice: ProviderDevice, uri: string) {
        await command('player_queues/play_media', { queue_id: providerDevice.providerId, media: uri, option: 'replace' });
      },

      async controlPlayback(providerDevice: ProviderDevice, action: PlaybackAction) {
        // The player_queues equivalents don't control music cast from the Spotify app, which bypasses Music Assistant's queue.
        const commands = { pause: 'players/cmd/pause', resume: 'players/cmd/play', stop: 'players/cmd/stop', next: 'players/cmd/next' };

        await command(commands[action], { player_id: providerDevice.providerId });
      },

      getAccounts() {
        return config.music_assistant.spotify_accounts.map((account) => account.name);
      },

      async searchMedia(_device: ProviderDevice, query: string, type: MediaType, account: string | null, signal?: AbortSignal) {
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
      const providerDevice = await ProviderDevice.findOrBuildByProviderId('music-assistant', player_id);

      providerDevice.manufacturer = 'Music Assistant';
      providerDevice.model = 'Player';

      await providerDevice.saveWithDevice(name);
    }
  }
});

async function recordPlayer(player: Player): Promise<void> {
  const providerDevice = await ProviderDevice.findByProviderId('music-assistant', player.id);

  if (providerDevice === null) {
    return;
  }

  const mediaPlayer = providerDevice.getCapabilityInstance('MEDIA_PLAYER');

  await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(player.isAvailable);
  await mediaPlayer.setIsPlayingState(player.isPlaying);

  if (player.volume !== null) {
    await mediaPlayer.setVolumeState(player.volume);
  }
}

async function recordDisconnected(): Promise<void> {
  const providerDevices = await ProviderDevice.findByProvider('music-assistant');

  await Promise.all(providerDevices.map((providerDevice) => providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false)));
}

watchPlayers(recordPlayer, recordDisconnected);
