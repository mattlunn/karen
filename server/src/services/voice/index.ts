import config from '../../config';
import { Device } from '../../models';
import { DeviceCapabilityEvents } from '../../models/capabilities';
import logger from '../../logger';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import type { VoiceCommandResponse, VoiceWebhookRequest } from '../../api/types';
import { announce, listSatellites } from './client';
import { respondTo } from './commands';
import { Announcement, toAnnouncements } from './intents';

async function play(device: Device, announcements: Announcement[]): Promise<void> {
  for (const announcement of announcements) {
    if ('text' in announcement) {
      await announce(device.providerId, announcement);
    } else {
      await announce(device.providerId, { media_url: `${config.voice.public_url}/voice/sounds/${announcement.sound}.wav` });
    }
  }
}

Device.registerProvider('voice', {
  getCapabilities() {
    return ['SPEAKER', 'CONNECTIVITY'];
  },

  provideSpeakerCapability() {
    return {
      emitSound(device: Device, sound: string | string[]) {
        return play(device, toAnnouncements(sound));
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

DeviceCapabilityEvents.onDoorbellRing(createBackgroundTransaction('voice:doorbell-ring', async () => {
  const satellites = await Device.findByProvider('voice');

  await Promise.all(satellites.map((satellite) => play(satellite, [{ sound: 'doorbell' }, { text: "Someone's at the door." }])
    .catch((e) => logger.error(e, `Couldn't announce the doorbell on ${satellite.name}`))));
}));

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
