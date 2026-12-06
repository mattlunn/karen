import config from '../../config';
import { Device } from '../../models';
import { Announcement, DeviceCapabilityEvents, SpeakerSound } from '../../models/capabilities';
import { sendDoorbellPress, sendSimpleEventSource, syncDiscovery } from './smarthome';
import logger from '../../logger';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';

export const messages = new Map();

/**
 * Alexa does not allow unsolicited TTS, so we use Alexa.SimpleEventSource to trigger a Routine.
 *
 * Each Alexa speaker device is exposed as a SimpleEventSource endpoint. When say() is called:
 *  1. The message is stored in the messages Map
 *  2. A SimpleEventSource trigger is sent to Alexa via the Events API
 *  3. The user's Routine fires (triggered by the SimpleEventSource event)
 *  4. The Routine calls the WhatsTheMessage Intent, which retrieves and reads the message
 */

// The doorbell plays Alexa's own chime through sendDoorbellPress, so it has no entry.
const SOUNDBANK: Partial<Record<SpeakerSound, string>> = {
  beeps: '<audio src="soundbank://soundlibrary/alarms/back_up_beeps/back_up_beeps_09"/>',
  siren: '<audio src="soundbank://soundlibrary/alarms/car_alarms/car_alarms_02"/>',
};

function toSsml(announcements: Announcement[]): string[] {
  return announcements
    .map((announcement) => ('sound' in announcement ? SOUNDBANK[announcement.sound] : announcement.text))
    .filter((segment): segment is string => segment !== undefined);
}

Device.registerProvider('alexa', {
  getCapabilities(device: Device) {
    return [
      'SPEAKER'
    ];
  },

  provideSpeakerCapability() {
    return {
      /**
       * Will read out "message" on the Alexa "device". Returns a Promise which will resolve once Alexa picks
       * up the message. There seems to be very little latency between Alexa picking up the message, and reading
       * it out.
       *
       * However, there is often substantial latency (10+ seconds) waiting for Alexa to pick up the message,
       * so this promise will often take a long time to resolve; be aware of awaiting it!
       */
      async emitSound(device: Device, announcements: Announcement[]): Promise<void> {
        const message = toSsml(announcements);
        const ttlInSeconds = 30;

        if (message.length > 5) {
          throw new Error('Amazon only allow a maximum of 5 speech segments');
        }

        logger.info('Say called with...');
        logger.info(message);

        let fulfilled = false;
        let resolve: () => void;
        let reject: (error: Error) => void;

        const promise = new Promise<void>((res, rej) => {
          resolve = () => {
            fulfilled = true;
            res();
          };

          reject = (reason) => {
            fulfilled = true;
            rej(reason);
          };
        });

        if (messages.has(device.name)) {
          messages.get(device.name).markMessageAsReplaced();
        }

        messages.set(device.name, {
          getMessageToSend() {
            if (fulfilled) {
              return null;
            }

            resolve();
            return message.join('');
          },

          markMessageAsReplaced() {
            if (!fulfilled) {
              const error = 'Message was not picked up by Alexa within the TTL';

              logger.error(error);
              reject(new Error(error));
            }
          }
        });

        setTimeout(() => {
          if (!fulfilled) {
            const error = 'Message was not picked up by Alexa within the TTL';

            logger.error(error);
            reject(new Error(error));
          }
        }, ttlInSeconds * 1000);

        sendSimpleEventSource(device.id);

        return promise;
      }
    };
  },

  async synchronize() {
    for (const { id, name } of config.alexa.devices) {
      let knownDevice = await Device.findByProviderId('alexa', id);

      if (!knownDevice) {
        knownDevice = Device.build({
          provider: 'alexa',
          providerId: id
        });
      }

      knownDevice.manufacturer = 'Amazon';
      knownDevice.model = 'Echo';
      knownDevice.name = name;

      await knownDevice.save();
    }
  }
});

DeviceCapabilityEvents.onButtonPressed(async (event) => {
  const device = await event.getDevice();
  await sendSimpleEventSource(device.id);
});

DeviceCapabilityEvents.onDoorbellRing(createBackgroundTransaction('alexa:doorbell-press', async (event) => {
  await sendDoorbellPress(event.deviceId);
}));

nowAndSetCron(
  createBackgroundTransaction('alexa:discovery-sync', syncDiscovery),
  '0 0 * * *'
);
