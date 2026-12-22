import TuyaDevice from 'tuyapi';
import { ProviderDevice } from '../../models';
import config from '../../config';
import sleep from '../../helpers/sleep';
import logger from '../../logger';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';

// DP 1 ("switch") is the built-in heater, confirmed live against the real
// device on 2026-08-23. DP 10 ("light") is the flame-effect light, which
// toggles independently of the heater - that's the one being exposed here.
const SWITCH_DPS = 10;

function configFor(providerDevice: ProviderDevice) {
  const entry = config.tuya.devices.find(e => e.id === providerDevice.providerId);

  if (!entry) {
    throw new Error(`No tuya config entry for device ${providerDevice.providerId}`);
  }

  return entry;
}

async function withConnection<T>(providerDevice: ProviderDevice, fn: (client: TuyaDevice) => Promise<T>): Promise<T> {
  const entry = configFor(providerDevice);
  const client = new TuyaDevice({
    id: entry.id,
    key: entry.key,
    ip: entry.ip,
    version: entry.version,
  });

  // tuyapi emits 'error' on top of rejecting the pending call, and an unhandled
  // 'error' event crashes the process.
  client.on('error', (e: unknown) => {
    logger.debug(e, `tuya device ${providerDevice.providerId} emitted an error`);
  });

  try {
    return await Promise.race([
      client.connect().then(() => fn(client)),
      sleep(config.tuya.connect_timeout_milliseconds).then(() => {
        throw new Error(`Timed out talking to tuya device ${providerDevice.providerId}`);
      })
    ]);
  } finally {
    client.disconnect();
  }
}

ProviderDevice.registerProvider('tuya', {
  getCapabilityTypes() {
    return ['SWITCH', 'CONNECTIVITY'];
  },

  provideSwitchCapability() {
    return {
      async setIsOn(providerDevice: ProviderDevice, isOn: boolean) {
        await withConnection(providerDevice, client => client.set({ dps: SWITCH_DPS, set: isOn }));
        await providerDevice.getCapabilityInstance('SWITCH').setIsOnState(isOn);
      },
    };
  },

  async synchronize() {
    for (const entry of config.tuya.devices) {
      const providerDevice = await ProviderDevice.findOrBuildByProviderId('tuya', entry.id);

      providerDevice.manufacturer = 'Tuya';
      providerDevice.model = 'Onyx Avanti';

      await providerDevice.saveWithDevice(entry.name);
    }
  }
});

nowAndSetCron(createBackgroundTransaction('tuya:poll', async () => {
  const providerDevices = await ProviderDevice.findByProvider('tuya');

  await Promise.all(providerDevices.map(async providerDevice => {
    try {
      const isOn = await withConnection(providerDevice, client => client.get({ dps: SWITCH_DPS })) as boolean;

      await providerDevice.getCapabilityInstance('SWITCH').setIsOnState(isOn);
      await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(true);
    } catch (e) {
      // A poll failure while the device is off/unreachable is expected, not
      // exceptional, so don't rethrow and crash the poll loop - but log it
      // so the actual connectivity failure reason is visible.
      logger.error(e, `Failed to poll tuya device ${providerDevice.providerId}`);

      await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false);
    }
  }));
}), config.tuya.poll_cron);
