import { z } from 'zod';
import { Log, type StringEvent } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import state from '../state';

export const parameters = z.object({
  audience: z.enum(['all', 'admins'])
});

function toFaultCodes(faultSlots: string): string[] {
  return faultSlots.split(';').filter(slot => slot !== '-').map(code => `F.${code.padStart(3, '0')}`);
}

export default function ({ audience }: z.infer<typeof parameters>) {
  function handleFaultChange(reporter: string, alertedKey: string) {
    return createBackgroundTransaction(`automations:${alertedKey}`, async (event: StringEvent) => {
      const codes = toFaultCodes(event.value);
      const alertedCodes = state.get<string[]>(alertedKey);

      if (codes.length > 0) {
        state.set(alertedKey, codes);

        await Log.notify({
          severity: 'warning',
          audience,
          devices: [await event.getDevice()],
          message: `${reporter} has reported fault ${codes.join(', ')}.`
        });
      } else if (alertedCodes !== undefined) {
        state.delete(alertedKey);

        await Log.notify({
          severity: 'notice',
          audience,
          devices: [await event.getDevice()],
          message: `✅ ${reporter}'s fault ${alertedCodes.join(', ')} has cleared.`
        });
      }
    });
  }

  DeviceCapabilityEvents.onHeatPumpHeatPumpCurrentErrorChanged(handleFaultChange('The heat pump', 'heat-pump-fault.heat-pump'));
  DeviceCapabilityEvents.onHeatPumpControllerCurrentErrorChanged(handleFaultChange('The heating controller', 'heat-pump-fault.controller'));
}
