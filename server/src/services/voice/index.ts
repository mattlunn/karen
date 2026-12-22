import config from '../../config';
import { ProviderDevice } from '../../models';
import { Announcement, DeviceCapabilityEvents } from '../../models/capabilities';
import logger from '../../logger';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import type { VoiceCommandResponse, VoiceWebhookRequest } from '../../api/types';
import { announce, listSatellites } from './client';
import { respondTo } from './commands';

async function play(providerDevice: ProviderDevice, announcements: Announcement[]): Promise<void> {
  for (const announcement of announcements) {
    if ('text' in announcement) {
      await announce(providerDevice.providerId, announcement);
    } else {
      await announce(providerDevice.providerId, { media_url: `${config.voice.sounds_url}/${announcement.sound}.wav` });
    }
  }
}

ProviderDevice.registerProvider('voice', {
  getCapabilityTypes() {
    return ['SPEAKER', 'CONNECTIVITY'];
  },

  provideSpeakerCapability() {
    return {
      emitSound(providerDevice: ProviderDevice, announcements: Announcement[]) {
        return play(providerDevice, announcements);
      }
    };
  },

  async synchronize() {
    for (const { id, name } of config.voice.satellites) {
      const providerDevice = await ProviderDevice.findOrBuildByProviderId('voice', id);

      providerDevice.manufacturer = 'ESPHome';
      providerDevice.model = 'Voice satellite';

      await providerDevice.saveWithDevice(name);
    }

    for (const satellite of await listSatellites()) {
      const providerDevice = await ProviderDevice.findByProviderId('voice', satellite.id);

      await providerDevice?.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(satellite.connected);
    }
  }
});

DeviceCapabilityEvents.onDoorbellRing(createBackgroundTransaction('voice:doorbell-ring', async () => {
  const satellites = await ProviderDevice.findByProvider('voice');

  await Promise.all(satellites.map((satellite) => play(satellite, [{ sound: 'doorbell' }, { text: "Someone's at the door." }])
    .catch((e) => logger.error(e, `Couldn't announce the doorbell on satellite ${satellite.providerId}`))));
}));

export async function handleWebhook(request: VoiceWebhookRequest): Promise<VoiceCommandResponse | null> {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('voice', request.satellite);

  switch (request.event) {
    case 'connected':
    case 'disconnected':
      await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(request.event === 'connected');

      return null;

    case 'wake':
      return null;

    case 'command': {
      let speech: string;

      try {
        const satellite = await providerDevice.getCapabilityInstance('SPEAKER').getDevice();

        speech = await respondTo(satellite, request.text);
      } catch (e) {
        logger.error(e, `Voice command "${request.text}" from satellite ${providerDevice.providerId} failed`);
        speech = 'Sorry, something went wrong.';
      }

      return { speech, continue_conversation: false };
    }
  }
}
