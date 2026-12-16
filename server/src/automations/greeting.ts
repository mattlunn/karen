import { z } from 'zod';
import bus, { FIRST_USER_HOME } from '../bus';
import { Device, Stay } from '../models';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { Announcement, DeviceCapabilityEvents } from '../models/capabilities';
import logger from '../logger';

const greetings: ((name: string) => Announcement[])[] = [
  (name) => [{ text: `你好 ${name}`, voice: 'zh_CN-huayan-medium' }, { text: "That's hello, in Mandarin!" }],
  (name) => [{ text: `Hallo ${name}`, voice: 'de_DE-kerstin-medium' }, { text: "That's how ze Germans say hello!" }],
  (name) => [{ text: `Ciao ${name}`, voice: 'it_IT-paola-medium' }, { text: "That's how Italians say hi!" }],
  (name) => [{ text: `Olá ${name}`, voice: 'pt_PT-tugão-medium' }, { text: "That's how the Portuguese say hi!" }],
  (name) => [{ text: `Hola ${name}`, voice: 'es_ES-davefx-medium' }, { text: "That's how the Spanish say hi!" }],
  (name) => [{ text: `Bonjour ${name}`, voice: 'fr_FR-siwis-medium' }, { text: "That's hello, in French!" }],
  (name) => [{ text: `Goedendag ${name}`, voice: 'nl_NL-mls-medium' }, { text: "That's how the Dutch say hello!" }],
  (name) => [{ text: `Hej ${name}`, voice: 'sv_SE-alma-medium' }, { text: "That's hi, in Swedish!" }],
  (name) => [{ text: `Γειά σου ${name}`, voice: 'el_GR-joy-medium' }, { text: "That's hello, in Greek!" }],
  (name) => [{ text: `नमस्ते ${name}`, voice: 'hi_IN-pratham-medium' }, { text: "That's namaste, hello in Hindi!" }],
  (name) => [{ text: `Jambo ${name}`, voice: 'sw_CD-lanfrica-medium' }, { text: "That's hello, in Swahili!" }],
  (name) => [{ text: `안녕하세요 ${name}`, voice: 'ko_KR-kss-medium' }, { text: "That's hello, in Korean!" }],
  (name) => [{ text: `Merhaba ${name}`, voice: 'tr_TR-dfki-medium' }, { text: "That's how the Turks say hello!" }],
  (name) => [{ text: `Cześć ${name}`, voice: 'pl_PL-darkman-medium' }, { text: "That's hi, in Polish!" }],
  (name) => [{ text: `Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch ${name}`, voice: 'cy_GB-gwryw_gogleddol-medium' }, { text: "That's G, saying hello!" }],
];

export const parameters = z.object({
  speaker_name: z.string(),
  greeting_window_minutes: z.number().positive()
});

export default async function ({
  speaker_name: speakerName,
  greeting_window_minutes: greetingWindowMinutes,
}: z.infer<typeof parameters>) {
  let unannouncedStay: Stay | null = null;

  DeviceCapabilityEvents.onMotionSensorHasMotionStart(createBackgroundTransaction('automations:greeting', async (event) => {
    const device = await event.getCapabilityInstance().getDevice();

    // Cameras see people approaching, before they're inside to hear the greeting.
    if (device.hasCapabilityType('CAMERA')) {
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

      const [speaker, user] = await Promise.all([
        Device.findByNameOrError(speakerName),
        stay.getUser()
      ]);

      await speaker.getCapabilityInstance('SPEAKER').emitSound(greetings[Math.floor(Math.random() * greetings.length)](user.handle));
    }
  }));

  bus.on(FIRST_USER_HOME, (stay) => {
    unannouncedStay = stay;
  });
}