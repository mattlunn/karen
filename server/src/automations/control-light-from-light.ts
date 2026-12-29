import { z } from 'zod';
import { Device } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';

export const parameters = z.object({
  controlName: z.string(),
  lightNames: z.array(z.string()).min(1),
  syncBrightness: z.boolean().optional()
});

export default function ({ controlName, lightNames, syncBrightness }: z.infer<typeof parameters>) {
  // Re-read rather than trust the event, so rapid changes that resolve out of order still converge on the control's current state.
  async function syncLights() {
    const control = (await Device.findByNameOrError(controlName)).getCapabilityInstance('LIGHT');
    const [isOn, brightness] = await Promise.all([control.getIsOn(), control.getBrightness()]);

    await Promise.all(lightNames.map(async (lightName) => {
      const light = (await Device.findByNameOrError(lightName)).getCapabilityInstance('LIGHT');

      if (isOn && syncBrightness) {
        // Sent unconditionally, as the light's reported brightness lags behind while it fades.
        await light.setBrightness(brightness);
      } else if (await light.getIsOn() !== isOn) {
        await light.setIsOn(isOn);
      }
    }));
  }

  DeviceCapabilityEvents.onLightIsOnChanged(
    device => device.name === controlName,
    createBackgroundTransaction('automations:control-light-from-light:control-changed', syncLights)
  );

  if (syncBrightness) {
    DeviceCapabilityEvents.onLightBrightnessChanged(
      device => device.name === controlName,
      createBackgroundTransaction('automations:control-light-from-light:brightness-changed', syncLights)
    );
  }
}
