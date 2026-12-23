import { ProviderDevice } from '../../models';
import { TelevisionSource } from '../../models/capabilities';
import config from '../../config';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import BraviaClient from './client';

export type SonySource =
  | { label: string; kind: 'channel'; number: number }
  | { label: string; kind: 'guide' };

function configFor(providerDevice: ProviderDevice) {
  return config.sony_bravia.devices.find(e => e.host === providerDevice.providerId);
}

export function sourcesFor(providerDevice: ProviderDevice): SonySource[] {
  const entry = configFor(providerDevice);

  if (!entry) {
    throw new Error(`No sony-bravia config entry for device ${providerDevice.providerId}`);
  }

  const channels: SonySource[] = entry.channels.map(c => ({
    label: c.label,
    kind: 'channel' as const,
    number: c.number,
  }));

  return [{ label: 'TV Guide', kind: 'guide' }, ...channels];
}

function clientFor(providerDevice: ProviderDevice): BraviaClient {
  const entry = configFor(providerDevice);

  if (!entry) {
    throw new Error(`No sony-bravia config entry for device ${providerDevice.providerId}`);
  }

  return new BraviaClient(entry.host, entry.psk, config.sony_bravia.connect_timeout_milliseconds);
}

function findSource(providerDevice: ProviderDevice, label: string): SonySource | undefined {
  const target = label.toLowerCase();

  for (const source of sourcesFor(providerDevice)) {
    if (source.label.toLowerCase() === target) {
      return source;
    }

    if (source.kind === 'channel' && String(source.number) === label) {
      return source;
    }
  }

  return undefined;
}

ProviderDevice.registerProvider('sony-bravia', {
  getCapabilityTypes() {
    return ['SWITCH', 'TELEVISION', 'CONNECTIVITY'];
  },

  provideSwitchCapability() {
    return {
      async setIsOn(providerDevice: ProviderDevice, isOn: boolean) {
        await clientFor(providerDevice).setIsOn(isOn);
        await providerDevice.getCapabilityInstance('SWITCH').setIsOnState(isOn);
      },
    };
  },

  provideTelevisionCapability() {
    return {
      async setVolume(providerDevice: ProviderDevice, volume: number) {
        await clientFor(providerDevice).setVolume(volume);
      },

      async setIsMuted(providerDevice: ProviderDevice, mute: boolean) {
        await clientFor(providerDevice).setMute(mute);
      },

      async setCurrentSource(providerDevice: ProviderDevice, label: string) {
        const source = findSource(providerDevice, label);

        if (!source) {
          throw new Error(`Unknown TV source "${label}" for device ${providerDevice.id}`);
        }

        const client = clientFor(providerDevice);
        await client.wakeAndWaitUntilReady();

        if (source.kind === 'guide') {
          // Selecting the second channel puts the first in the guide's top row.
          const [, secondChannel] = sourcesFor(providerDevice).filter((s) => s.kind === 'channel');

          await client.showTvGuide(secondChannel.number);
        } else {
          await client.switchToChannel(source.number);
        }
      },
      
      getAvailableSources(providerDevice: ProviderDevice): TelevisionSource[] {
        return sourcesFor(providerDevice).map(s => ({ label: s.label, kind: s.kind }));
      },
    };
  },

  async synchronize() {
    for (const entry of config.sony_bravia.devices) {
      const providerDevice = await ProviderDevice.findOrBuildByProviderId('sony-bravia', entry.host);

      providerDevice.manufacturer = 'Sony';
      providerDevice.model = 'Bravia';

      await providerDevice.saveWithDevice(entry.name);
    }
  }
});

async function pollDevice(providerDevice: ProviderDevice) {
  const client = clientFor(providerDevice);
  const tv = providerDevice.getCapabilityInstance('TELEVISION');
  const sw = providerDevice.getCapabilityInstance('SWITCH');
  const isOn = await client.getIsOn();

  await sw.setIsOnState(isOn);

  if (isOn) {
    const volume = await client.getVolumeInformation();

    await tv.setVolumeState(volume.volume);
    await tv.setIsMutedState(volume.mute);
  }
}

nowAndSetCron(createBackgroundTransaction('sony-bravia:poll', async () => {
  const providerDevices = await ProviderDevice.findByProvider('sony-bravia');

  await Promise.all(providerDevices.map(async providerDevice => {
    try {
      await pollDevice(providerDevice);
      await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(true);
    } catch {
      // A poll failure while the TV is off/unreachable is expected, not
      // exceptional — setIsConnectedState(false) is the meaningful signal
      // here, so don't also propagate the error and spam the background
      // transaction with a failure on every single poll interval.
      await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false);
    }
  }));
}), config.sony_bravia.poll_cron);
