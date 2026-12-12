import { z } from 'zod';
import bus, { FIRST_USER_HOME } from '../bus';
import { Device, Stay } from '../models';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { DeviceCapabilityEvents } from '../models/capabilities';
import logger from '../logger';

const greetings: ((name: string) => string)[] = [
  (name) => `<voice name="Mizuki"><lang xml:lang="ja-JP">こんにちは ${name}</lang></voice>. That's hello, in Japanese!'`,
  (name) => `<voice name="Nicole"><lang xml:lang="en-AU">G'day ${name}. Pop a shrimp on the barbi and lets crack open a Fosters</lang></voice>. That's how Australians say Hello!`,
  (name) => `<voice name="Marlene"><lang xml:lang="de-DE">Hallo ${name}</lang></voice>. That's how ze Germans say hello!`,
  (name) => `<voice name="Carla"><lang xml:lang="it-IT">Ciao ${name}</lang></voice>. That's how Italian's say hi!`,
  (name) => `<voice name="Camila"><lang xml:lang="pt-BR">Olá ${name}</lang></voice>. That's how the Portugese say hi!`,
  (name) => `<voice name="Lucia"><lang xml:lang="es-ES">Hola ${name}</lang></voice>. That's how the Spanish say hi!`,
  (name) => `<voice name="Geraint">Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch ${name}</voice>. <amazon:emotion name="excited" intensity="high">That's G, saying hello!</amazon:emotion>`
];

export const parameters = z.object({
  alexa_name: z.string(),
  greeting_window_minutes: z.number().positive()
});

export default async function ({
  alexa_name: alexaName,
  greeting_window_minutes: greetingWindowMinutes,
}: z.infer<typeof parameters>) {
  let unannouncedStay: Stay | null = null;

  DeviceCapabilityEvents.onMotionSensorHasMotionStart(createBackgroundTransaction('automations:greeting', async (event) => {
    const device = await event.getDevice();

    // Cameras see people approaching, before they're inside to hear the greeting.
    if (device.getCapabilities().includes('CAMERA')) {
      return;
    }

    if (unannouncedStay !== null) {
      const stay = unannouncedStay;
      unannouncedStay = null;

      const millisecondsSinceArrival = event.start.getTime() - stay.arrival!.getTime();
      if (millisecondsSinceArrival > greetingWindowMinutes * 60 * 1000) {
        logger.info(`Suppressing greeting for stay ${stay.id}: first motion at ${event.start.toISOString()} was ${Math.round(millisecondsSinceArrival / 1000 / 60)} minutes after arrival at ${stay.arrival!.toISOString()}, outside ${greetingWindowMinutes} minute window`);
        return;
      }

      const [alexa, user] = await Promise.all([
        Device.findByNameOrError(alexaName),
        stay.getUser()
      ]);

      await alexa.getSpeakerCapability().emitSound(greetings[Math.floor(Math.random() * greetings.length)](user.handle));
    }
  }));

  bus.on(FIRST_USER_HOME, (stay) => {
    unannouncedStay = stay;
  });
}