import dayjs from '../../dayjs';
import { ProviderDevice, NumericEvent } from '../../models';
import { DeviceCapabilityEvents } from '../../models/capabilities';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import durableTimer from '../../helpers/durable-timer';

// Above the washing machine's 6W standby, below the dishwasher's 8W drying phase.
const RUN_THRESHOLD_WATTS = 7;
const START_AFTER_MINUTES = 5;
const END_AFTER_MINUTES = 10;

const transitionTimer = durableTimer('shelly-appliance-run', async (providerDeviceId: string, { isRunning, since }: { isRunning: boolean; since: string }) => {
  const device = await ProviderDevice.findByPk(providerDeviceId);

  if (device === null) {
    throw new Error(`Shelly device ${providerDeviceId} not found`);
  }

  await device.getCapabilityInstance('APPLIANCE').setIsRunningState(isRunning, new Date(since), new Date());
});

// Power events only fire on change, so a timer surviving its full delay means power held steady on that side of the threshold.
export function watchApplianceRuns(): void {
  DeviceCapabilityEvents.onEnergyMonitorCurrentPowerChanged(createBackgroundTransaction('shelly:appliance-runs:power-changed', async (event: NumericEvent) => {
    const device = event.getCapabilityInstance().providerDevice;

    if (device.provider !== 'shelly' || !device.getCapabilityTypes().includes('APPLIANCE')) {
      return;
    }

    const deviceId = String(device.id);
    const latestRun = await device.getCapabilityInstance('APPLIANCE').getIsRunningEvent();
    const isRunning = latestRun !== null && latestRun.end === null;
    const isAboveThreshold = event.value >= RUN_THRESHOLD_WATTS;

    if (isAboveThreshold === isRunning) {
      transitionTimer.cancel(deviceId);
      return;
    }

    if (transitionTimer.isPending(deviceId)) {
      return;
    }

    const delayMinutes = isAboveThreshold ? START_AFTER_MINUTES : END_AFTER_MINUTES;

    transitionTimer.start(deviceId, dayjs.duration(delayMinutes, 'minute'), { isRunning: isAboveThreshold, since: event.start.toISOString() });
  }));
}
