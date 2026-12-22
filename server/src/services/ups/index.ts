import { ProviderDevice } from '../../models';
import config from '../../config';
import logger from '../../logger';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import { listVariables } from './nut-client';
import { toNumberOrNull, smoothRuntimeMinutes } from './variables';

const PROVIDER_ID = 'ups';

function fetchVariables() {
  return listVariables(config.ups.host, config.ups.port, config.ups.ups_name, config.ups.connect_timeout_milliseconds);
}

async function storeVariables(providerDevice: ProviderDevice, variables: Record<string, string>): Promise<void> {
  const ups = providerDevice.getCapabilityInstance('UNINTERRUPTIBLE_POWER_SUPPLY');
  const flags = (variables['ups.status'] ?? '').split(' ');
  const batteryPercentage = toNumberOrNull(variables['battery.charge']);
  const runtimeSeconds = toNumberOrNull(variables['battery.runtime']);

  await ups.setNeedsBatteryReplacementState(flags.includes('RB'));

  if (batteryPercentage !== null) {
    await providerDevice.getCapabilityInstance('BATTERY_LEVEL_INDICATOR').setBatteryPercentageState(batteryPercentage);
  }

  if (runtimeSeconds !== null) {
    const storedRuntime = await ups.getRuntimeRemainingMinutesEvent();

    await ups.setRuntimeRemainingMinutesState(smoothRuntimeMinutes(storedRuntime?.value ?? null, Math.round(runtimeSeconds / 60), config.ups.runtime_change_threshold_percentage));
  }

  // Last, so that the ups automation's on-battery notification reads this poll's runtime.
  await ups.setIsOnBatteryState(flags.includes('OB'));
}

ProviderDevice.registerProvider('ups', {
  getCapabilityTypes() {
    return ['UNINTERRUPTIBLE_POWER_SUPPLY', 'BATTERY_LEVEL_INDICATOR', 'CONNECTIVITY'];
  },

  async synchronize() {
    const providerDevice = await ProviderDevice.findOrBuildByProviderId('ups', PROVIDER_ID);

    // Saved before reading the UPS, so the poll has a device to mark offline when the NAS can't be reached.
    await providerDevice.saveWithDevice('UPS');

    const variables = await fetchVariables();

    providerDevice.manufacturer = variables['device.mfr'] ?? variables['ups.mfr'] ?? providerDevice.manufacturer;
    providerDevice.model = variables['device.model'] ?? variables['ups.model'] ?? providerDevice.model;

    await providerDevice.save();
  }
});

nowAndSetCron(createBackgroundTransaction('ups:poll', async () => {
  const providerDevice = await ProviderDevice.findByProviderId('ups', PROVIDER_ID);

  // synchronize() creates it, and may not have finished on the first run after startup.
  if (providerDevice === null) {
    return;
  }

  let variables: Record<string, string>;

  try {
    variables = await fetchVariables();
  } catch (e) {
    logger.warn({ err: e }, 'Unable to read the UPS from its NUT server');
    await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false);
    return;
  }

  await storeVariables(providerDevice, variables);
  await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(true);
}), config.ups.poll_cron);
