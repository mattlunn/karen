import { Client, Plug } from 'tplink-smarthome-api';
import { Tapo } from 'tapo-lan';
import { ProviderDevice } from '../../models';
import config from '../../config';
import sleep from '../../helpers/sleep';
import newrelic from 'newrelic';
import logger from '../../logger';
import nowAndSetCron from '../../helpers/now-and-set-cron';

interface TpLinkPlug {
  model: string;
  alias: string;
  getIsOn(): Promise<boolean>;
  setIsOn(isOn: boolean): Promise<void>;
}

const client = new Client();

async function connectKasa(device: ProviderDevice): Promise<TpLinkPlug> {
  const plug = await client.getDevice({ host: device.providerId }) as Plug;

  return {
    model: plug.model,
    alias: plug.alias,
    getIsOn: () => plug.getPowerState(),
    setIsOn: async (isOn) => {
      await plug.setPowerState(isOn);
    }
  };
}

async function connectTapo(device: ProviderDevice): Promise<TpLinkPlug> {
  const hub = new Tapo({ user: config.tplink.tapo_email, pass: config.tplink.tapo_password });
  const plug = await hub.connect(device.providerId);

  return {
    model: plug.model!,
    alias: plug.last.info!.nickname,
    getIsOn: () => plug.getState(),
    setIsOn: async (isOn) => {
      await plug.setState(isOn);
    }
  };
}

async function connectByType(device: ProviderDevice): Promise<TpLinkPlug> {
  switch (device.meta.type) {
    case 'kasa':
      return connectKasa(device);
    case 'tapo':
      return connectTapo(device);
    default:
      throw new Error(`TPLink device ${device.id} has unknown meta.type ${JSON.stringify(device.meta.type)}`);
  }
}

function connect(device: ProviderDevice): Promise<TpLinkPlug | null> {
  return Promise.race([
    connectByType(device),
    sleep(Math.max(config.tplink.connect_timeout_milliseconds, 1)).then(() => null)
  ]).catch(e => {
    // A powered-off plug has no route on the network; the caller already
    // reflects that via setIsConnectedState(false), so it isn't worth noticing.
    if ((e as NodeJS.ErrnoException)?.code !== 'EHOSTUNREACH') {
      newrelic.noticeError(e);
    }

    return null;
  });
}

nowAndSetCron(async () => {
  const devices = await ProviderDevice.findByProvider('tplink');

  for (const device of devices) {
    const plug = await connect(device);

    if (plug === null) {
      await device.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false);
      continue;
    }

    await device.getCapabilityInstance('LIGHT').setIsOnState(await plug.getIsOn());
    await device.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(true);
  }
}, config.tplink.sync_cron);

ProviderDevice.registerProvider('tplink', {
  getCapabilityTypes() {
    return ['LIGHT', 'CONNECTIVITY'];
  },

  provideLightCapability() {
    return {
      setBrightness(device: ProviderDevice) {
        throw new Error('TPLink does not allow changing of brightness');
      },

      async setIsOn(device: ProviderDevice, isOn: boolean) {
        const plug = await connect(device);

        if (plug) {
          await plug.setIsOn(isOn);
          await device.getCapabilityInstance('LIGHT').setIsOnState(isOn);
        }
      }
    };
  },

  async synchronize() {
    const devices = await ProviderDevice.findByProvider('tplink');

    for (const device of devices) {
      const plug = await connect(device);

      if (plug === null) {
        logger.info(`TPLink device ${device.id} (${device.providerId}) is unreachable; not synchronizing it`);
        continue;
      }

      device.manufacturer = 'TP-Link';
      device.model = plug.model;

      await device.saveWithDevice(plug.alias);
    }
  }
});
