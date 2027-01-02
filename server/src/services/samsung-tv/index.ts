import { ProviderDevice } from '../../models';
import config from '../../config';
import logger from '../../logger';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import SamsungTvClient from './client';

function clientFor(providerDevice: ProviderDevice): SamsungTvClient {
  const entry = config.samsung_tv.devices.find(({ mac }) => mac === providerDevice.providerId);

  if (!entry) {
    throw new Error(`No samsung_tv config entry for device ${providerDevice.providerId}`);
  }

  return new SamsungTvClient(
    entry.host,
    entry.mac,
    config.samsung_tv.wake_on_lan_host,
    config.samsung_tv.connect_timeout_milliseconds,
    (providerDevice.meta.token as string | undefined) ?? null
  );
}

ProviderDevice.registerProvider('samsung-tv', {
  getCapabilityTypes() {
    return ['SWITCH', 'TELEVISION'];
  },

  provideSwitchCapability() {
    return {
      async setIsOn(providerDevice: ProviderDevice, isOn: boolean) {
        const client = clientFor(providerDevice);

        try {
          await client.setIsOn(isOn);
        } finally {
          if (client.token !== null && client.token !== providerDevice.meta.token) {
            providerDevice.meta.token = client.token;
            await providerDevice.save();
          }
        }

        await providerDevice.getCapabilityInstance('SWITCH').setIsOnState(isOn);
      },
    };
  },

  provideTelevisionCapability() {
    return {
      async setVolume(providerDevice: ProviderDevice, volume: number) {
        await clientFor(providerDevice).setVolume(volume);
      },

      async setIsMuted(providerDevice: ProviderDevice, isMuted: boolean) {
        await clientFor(providerDevice).setIsMuted(isMuted);
      },

      async setCurrentSource(providerDevice: ProviderDevice, label: string) {
        throw new Error(`Unknown TV source "${label}" for device ${providerDevice.id}`);
      },

      getAvailableSources() {
        return [];
      },
    };
  },

  async synchronize() {
    for (const entry of config.samsung_tv.devices) {
      const providerDevice = await ProviderDevice.findOrBuildByProviderId('samsung-tv', entry.mac);

      providerDevice.manufacturer = 'Samsung';
      providerDevice.model = entry.model;

      await providerDevice.saveWithDevice(entry.name);
    }
  }
});

async function pollDevice(providerDevice: ProviderDevice) {
  const client = clientFor(providerDevice);
  const tv = providerDevice.getCapabilityInstance('TELEVISION');
  const isOn = await client.getIsOn();

  await providerDevice.getCapabilityInstance('SWITCH').setIsOnState(isOn);

  if (isOn) {
    const [volume, isMuted] = await Promise.all([client.getVolume(), client.getIsMuted()]);

    await tv.setVolumeState(volume);
    await tv.setIsMutedState(isMuted);
  }
}

nowAndSetCron(createBackgroundTransaction('samsung-tv:poll', async () => {
  const providerDevices = await ProviderDevice.findByProvider('samsung-tv');

  await Promise.all(providerDevices.map(async (providerDevice) => {
    try {
      await pollDevice(providerDevice);
    } catch (e) {
      logger.error(e, `Failed to poll Samsung TV ${providerDevice.providerId}`);
    }
  }));
}), config.samsung_tv.poll_cron);
