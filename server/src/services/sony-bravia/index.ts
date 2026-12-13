import { ProviderDevice } from '../../models';
import { TelevisionSource } from '../../models/capabilities';
import config from '../../config';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import BraviaClient from './client';

export type SonySource =
  | { label: string; kind: 'channel'; number: number }
  | { label: string; kind: 'guide' };

function configFor(device: ProviderDevice) {
  return config.sony_bravia.devices.find(e => e.host === device.providerId);
}

export function sourcesFor(device: ProviderDevice): SonySource[] {
  const entry = configFor(device);

  if (!entry) {
    throw new Error(`No sony-bravia config entry for device ${device.providerId}`);
  }

  const channels: SonySource[] = entry.channels.map(c => ({
    label: c.label,
    kind: 'channel' as const,
    number: c.number,
  }));

  return [{ label: 'TV Guide', kind: 'guide' }, ...channels];
}

function clientFor(device: ProviderDevice): BraviaClient {
  const entry = configFor(device);

  if (!entry) {
    throw new Error(`No sony-bravia config entry for device ${device.providerId}`);
  }

  return new BraviaClient(entry.host, entry.psk, config.sony_bravia.connect_timeout_milliseconds);
}

function findSource(device: ProviderDevice, label: string): SonySource | undefined {
  const target = label.toLowerCase();

  for (const source of sourcesFor(device)) {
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
      async setIsOn(device: ProviderDevice, isOn: boolean) {
        await clientFor(device).setIsOn(isOn);
        await device.getCapabilityInstance('SWITCH').setIsOnState(isOn);
      },
    };
  },

  provideTelevisionCapability() {
    return {
      async setVolume(device: ProviderDevice, volume: number) {
        await clientFor(device).setVolume(volume);
      },

      async setIsMuted(device: ProviderDevice, mute: boolean) {
        await clientFor(device).setMute(mute);
      },

      async setCurrentSource(device: ProviderDevice, label: string) {
        const source = findSource(device, label);

        if (!source) {
          throw new Error(`Unknown TV source "${label}" for device ${device.id}`);
        }

        const client = clientFor(device);
        await client.wakeAndWaitUntilReady();

        if (source.kind === 'guide') {
          await client.showTvGuide();
        } else {
          await client.switchToChannel(source.number);
        }
      },
      
      getAvailableSources(device: ProviderDevice): TelevisionSource[] {
        return sourcesFor(device).map(s => ({ label: s.label, kind: s.kind }));
      },
    };
  },

  async synchronize() {
    for (const entry of config.sony_bravia.devices) {
      const device = await ProviderDevice.findByProviderId('sony-bravia', entry.host) ?? ProviderDevice.build({
        provider: 'sony-bravia',
        providerId: entry.host,
        manufacturer: 'Sony',
        model: 'Bravia',
      });

      await device.saveWithDevice(entry.name);
    }
  }
});

async function pollDevice(device: ProviderDevice) {
  const client = clientFor(device);
  const tv = device.getCapabilityInstance('TELEVISION');
  const sw = device.getCapabilityInstance('SWITCH');
  const isOn = await client.getIsOn();

  await sw.setIsOnState(isOn);

  if (isOn) {
    const volume = await client.getVolumeInformation();

    await tv.setVolumeState(volume.volume);
    await tv.setIsMutedState(volume.mute);
  }
}

nowAndSetCron(createBackgroundTransaction('sony-bravia:poll', async () => {
  const devices = await ProviderDevice.findByProvider('sony-bravia');

  await Promise.all(devices.map(async device => {
    try {
      await pollDevice(device);
      await device.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(true);
    } catch {
      // A poll failure while the TV is off/unreachable is expected, not
      // exceptional — setIsConnectedState(false) is the meaningful signal
      // here, so don't also propagate the error and spam the background
      // transaction with a failure on every single poll interval.
      await device.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false);
    }
  }));
}), config.sony_bravia.poll_cron);
