import { z } from 'zod';
import { Log, type StringEvent } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import state from '../state';

export const parameters = z.object({
  audience: z.enum(['all', 'admins'])
});

const ALERTED_FAULT_KEY = 'heat-pump-fault.alerted';

function toVaillantFaultCode(code: string): string {
  return `F.${code.padStart(3, '0')}`;
}

export default function ({ audience }: z.infer<typeof parameters>) {
  DeviceCapabilityEvents.onHeatPumpCurrentErrorChanged(createBackgroundTransaction('automations:heat-pump-fault', async (event: StringEvent) => {
    const alertedFault = state.get<string>(ALERTED_FAULT_KEY);

    if (event.value !== '-') {
      state.set(ALERTED_FAULT_KEY, event.value);

      await Log.notify({
        severity: 'warning',
        audience,
        devices: [await event.getDevice()],
        message: `The heat pump has reported fault ${toVaillantFaultCode(event.value)}.`
      });
    } else if (alertedFault !== undefined) {
      state.delete(ALERTED_FAULT_KEY);

      await Log.notify({
        severity: 'notice',
        audience,
        devices: [await event.getDevice()],
        message: `✅ The heat pump's fault ${toVaillantFaultCode(alertedFault)} has cleared.`
      });
    }
  }));
}
