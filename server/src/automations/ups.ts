import { z } from 'zod';
import dayjs from '../dayjs';
import { Log, type BooleanEvent } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { formatDuration } from '../helpers/date';

export const parameters = z.object({
  audience: z.enum(['all', 'admins'])
});

export default function ({ audience }: z.infer<typeof parameters>) {
  DeviceCapabilityEvents.onUninterruptiblePowerSupplyIsOnBatteryStart(createBackgroundTransaction('automations:ups:on-battery', async (event: BooleanEvent) => {
    const device = await event.getCapabilityInstance().getDevice();
    const runtime = await device.getCapabilityInstance('UNINTERRUPTIBLE_POWER_SUPPLY').getRuntimeRemainingMinutesEvent();
    const runtimeSentence = runtime === null ? '' : ` The UPS can provide power for ${formatDuration(runtime.value * 60)} at the current load.`;

    await Log.notify({
      severity: 'warning',
      audience,
      devices: [device],
      message: `The power has been out since ${dayjs(event.start).format('HH:mm')}.${runtimeSentence}`
    });
  }));

  DeviceCapabilityEvents.onUninterruptiblePowerSupplyIsOnBatteryEnd(createBackgroundTransaction('automations:ups:on-mains', async (event: BooleanEvent) => {
    const secondsOnBattery = dayjs(event.end!).diff(event.start, 'second');

    await Log.notify({
      severity: 'notice',
      audience,
      devices: [await event.getCapabilityInstance().getDevice()],
      message: `The power is back. The UPS was on battery for ${formatDuration(secondsOnBattery)}.`
    });
  }));

  DeviceCapabilityEvents.onUninterruptiblePowerSupplyNeedsBatteryReplacementStart(createBackgroundTransaction('automations:ups:replace-battery', async (event: BooleanEvent) => {
    await Log.notify({
      severity: 'warning',
      audience,
      devices: [await event.getCapabilityInstance().getDevice()],
      message: 'The UPS says its battery needs replacing.'
    });
  }));
}
