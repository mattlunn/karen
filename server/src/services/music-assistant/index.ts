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
      async setVolume(device: ProviderDevice, volume: number) {
        await command('players/cmd/volume_set', { player_id: device.providerId, volume_level: volume });
        await device.getCapabilityInstance('MEDIA_PLAYER').setVolumeState(volume);
      },

      async playMedia(device: ProviderDevice, uri: string) {
        await command('player_queues/play_media', { queue_id: device.providerId, media: uri, option: 'replace' });
      },

      async controlPlayback(device: ProviderDevice, action: PlaybackAction) {
        const commands = { pause: 'player_queues/pause', resume: 'player_queues/play', stop: 'player_queues/stop', next: 'player_queues/next' };

        await command(commands[action], { queue_id: device.providerId });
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
      const device = await ProviderDevice.findByProviderId('music-assistant', player_id) ?? ProviderDevice.build({
        provider: 'music-assistant',
        providerId: player_id,
        manufacturer: 'Music Assistant',
        model: 'Player',
      });

      await device.saveWithDevice(name);
    }
  }
});

async function recordPlayer(player: Player): Promise<void> {
  const device = await ProviderDevice.findByProviderId('music-assistant', player.id);

  if (device === null) {
    return;
  }

  const mediaPlayer = device.getCapabilityInstance('MEDIA_PLAYER');

  await device.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(player.isAvailable);
  await mediaPlayer.setIsPlayingState(player.isPlaying);

  if (player.volume !== null) {
    await mediaPlayer.setVolumeState(player.volume);
  }
}

async function recordDisconnected(): Promise<void> {
  const devices = await ProviderDevice.findByProvider('music-assistant');

  await Promise.all(devices.map((device) => device.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false)));
}

watchPlayers(recordPlayer, recordDisconnected);
