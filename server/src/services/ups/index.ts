import { Device } from '../../models';
import config from '../../config';
import logger from '../../logger';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import { listVariables } from './nut-client';
import { toNumberOrNull, getCurrentPowerWatts } from './variables';

const PROVIDER_ID = 'ups';

function fetchVariables() {
  return listVariables(config.ups.host, config.ups.port, config.ups.ups_name, config.ups.connect_timeout_milliseconds);
}

async function storeVariables(device: Device, variables: Record<string, string>): Promise<void> {
  const ups = device.getUninterruptiblePowerSupplyCapability();
  const flags = (variables['ups.status'] ?? '').split(' ');
  const batteryPercentage = toNumberOrNull(variables['battery.charge']);
  const runtimeSeconds = toNumberOrNull(variables['battery.runtime']);
  const loadPercentage = toNumberOrNull(variables['ups.load']);
  const currentPower = getCurrentPowerWatts(variables);
  const selfTestResult = variables['ups.test.result'];
  const updates: Promise<unknown>[] = [
    ups.setIsOnBatteryState(flags.includes('OB')),
    ups.setNeedsBatteryReplacementState(flags.includes('RB')),
    device.getBatteryLowIndicatorCapability().setIsBatteryLowState(flags.includes('LB')),
  ];

  if (batteryPercentage !== null) {
    updates.push(device.getBatteryLevelIndicatorCapability().setBatteryPercentageState(batteryPercentage));
  }

  if (runtimeSeconds !== null) {
    updates.push(ups.setRuntimeRemainingMinutesState(Math.floor(runtimeSeconds / 60)));
  }

  if (loadPercentage !== null) {
    updates.push(ups.setLoadPercentageState(loadPercentage));
  }

  if (currentPower !== null) {
    updates.push(device.getEnergyMonitorCapability().setCurrentPowerState(currentPower));
  }

  if (selfTestResult !== undefined) {
    updates.push(ups.setSelfTestResultState(selfTestResult));
  }

  await Promise.all(updates);
}

Device.registerProvider('ups', {
  getCapabilities() {
    return ['UNINTERRUPTIBLE_POWER_SUPPLY', 'BATTERY_LEVEL_INDICATOR', 'BATTERY_LOW_INDICATOR', 'ENERGY_MONITOR', 'CONNECTIVITY'];
  },

  async synchronize() {
    const device = await Device.findByProviderId('ups', PROVIDER_ID) ?? Device.build({
      provider: 'ups',
      providerId: PROVIDER_ID,
      name: 'UPS',
    });

    try {
      const variables = await fetchVariables();

      device.manufacturer = variables['device.mfr'] ?? variables['ups.mfr'] ?? device.manufacturer;
      device.model = variables['device.model'] ?? variables['ups.model'] ?? device.model;
    } catch (e) {
      logger.warn({ err: e }, 'Unable to read the UPS from its NUT server; keeping its existing manufacturer and model');
    }

    await device.save();
  }
});

nowAndSetCron(createBackgroundTransaction('ups:poll', async () => {
  const device = await Device.findByProviderId('ups', PROVIDER_ID);

  // synchronize() creates it, and may not have finished on the first run after startup.
  if (device === null) {
    return;
  }

  let variables: Record<string, string>;

  try {
    variables = await fetchVariables();
  } catch (e) {
    logger.warn({ err: e }, 'Unable to read the UPS from its NUT server');
    await device.getConnectivityCapability().setIsConnectedState(false);
    return;
  }

  await storeVariables(device, variables);
  await device.getConnectivityCapability().setIsConnectedState(true);
}), config.ups.poll_cron);
