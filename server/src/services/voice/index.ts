import config from '../../config';
import { Device } from '../../models';
import logger from '../../logger';
import type { VoiceCommandResponse, VoiceWebhookRequest } from '../../api/types';
import { announce, listSatellites } from './client';
import { respondTo } from './commands';
import { toSpeech } from './intents';

Device.registerProvider('voice', {
  getCapabilities() {
    return ['SPEAKER', 'CONNECTIVITY'];
  },

  provideSpeakerCapability() {
    return {
      async emitSound(device: Device, sound: string | string[]) {
        const text = toSpeech(sound);

        if (text !== '') {
          await announce(device.providerId, text);
        }
      }
    };
  },

  async synchronize() {
    for (const { id, name } of config.voice.satellites) {
      const device = await Device.findByProviderId('voice', id) ?? Device.build({
        provider: 'voice',
        providerId: id,
      });

      device.name = name;
      device.manufacturer = 'ESPHome';
      device.model = 'Voice satellite';

      await device.save();
    }

    for (const satellite of await listSatellites()) {
      const device = await Device.findByProviderId('voice', satellite.id);

      await device?.getConnectivityCapability().setIsConnectedState(satellite.connected);
    }
  }
});

export async function handleWebhook(request: VoiceWebhookRequest): Promise<VoiceCommandResponse | null> {
  const device = await Device.findByProviderIdOrError('voice', request.satellite);

  switch (request.event) {
    case 'connected':
    case 'disconnected':
      await device.getConnectivityCapability().setIsConnectedState(request.event === 'connected');

      return null;

    case 'wake':
      return null;

    case 'command': {
      let speech: string;

      try {
        speech = await respondTo(device, request.text);
      } catch (e) {
        logger.error(e, `Voice command "${request.text}" from ${device.name} failed`);
        speech = 'Sorry, something went wrong.';
      }

      return { speech, continue_conversation: false };
    }
  }
}
