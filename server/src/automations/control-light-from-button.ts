import { z } from 'zod';
import { Device } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import sleep from '../helpers/sleep';

const MIN_BRIGHTNESS = 5;
const MAX_BRIGHTNESS = 100;
const FADE_STEP = 5;
const FADE_INTERVAL_MS = 250;

export const parameters = z.object({
  buttonName: z.string(),
  lightName: z.string(),
});

export default function ({ buttonName, lightName }: z.infer<typeof parameters>) {
  let isFadingUp = false;

  DeviceCapabilityEvents.onButtonPressed(
    device => device.name === buttonName,
    createBackgroundTransaction('automations:control-light-from-button:pressed', async () => {
      const light = (await Device.findByNameOrError(lightName)).getCapabilityInstance('LIGHT');

      await light.setIsOn(!await light.getIsOn());
    })
  );

  DeviceCapabilityEvents.onButtonIsHeldStart(
    device => device.name === buttonName,
    createBackgroundTransaction('automations:control-light-from-button:held', async () => {
      const button = (await Device.findByNameOrError(buttonName)).getCapabilityInstance('BUTTON');
      const light = (await Device.findByNameOrError(lightName)).getCapabilityInstance('LIGHT');
      let brightness = await light.getIsOn() ? await light.getBrightness() : 0;

      if (brightness <= MIN_BRIGHTNESS) {
        isFadingUp = true;
      } else if (brightness >= MAX_BRIGHTNESS) {
        isFadingUp = false;
      } else {
        isFadingUp = !isFadingUp;
      }

      const target = isFadingUp ? MAX_BRIGHTNESS : MIN_BRIGHTNESS;

      while (brightness !== target && await button.getIsHeld()) {
        brightness = isFadingUp ? Math.min(brightness + FADE_STEP, target) : Math.max(brightness - FADE_STEP, target);

        await light.setBrightness(brightness);
        await sleep(FADE_INTERVAL_MS);
      }
    })
  );
}
