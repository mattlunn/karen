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

async function connectKasa(providerDevice: ProviderDevice): Promise<TpLinkPlug> {
  const plug = await client.getDevice({ host: providerDevice.providerId }) as Plug;

  return {
    model: plug.model,
    alias: plug.alias,
    getIsOn: () => plug.getPowerState(),
    setIsOn: async (isOn) => {
      await plug.setPowerState(isOn);
    }
  };
}

async function connectTapo(providerDevice: ProviderDevice): Promise<TpLinkPlug> {
  const hub = new Tapo({ user: config.tplink.tapo_email, pass: config.tplink.tapo_password });
  const plug = await hub.connect(providerDevice.providerId);

  return {
    model: plug.model!,
    alias: plug.last.info!.nickname,
    getIsOn: () => plug.getState(),
    setIsOn: async (isOn) => {
      await plug.setState(isOn);
    }
  };
}

async function connectByType(providerDevice: ProviderDevice): Promise<TpLinkPlug> {
  switch (providerDevice.meta.type) {
    case 'kasa':
      return connectKasa(providerDevice);
    case 'tapo':
      return connectTapo(providerDevice);
    default:
      throw new Error(`TPLink device ${providerDevice.id} has unknown meta.type ${JSON.stringify(providerDevice.meta.type)}`);
  }
}

function connect(providerDevice: ProviderDevice): Promise<TpLinkPlug | null> {
  return Promise.race([
    connectByType(providerDevice),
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
  const providerDevices = await ProviderDevice.findByProvider('tplink');

  for (const providerDevice of providerDevices) {
    const plug = await connect(providerDevice);

    if (plug === null) {
      await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false);
      continue;
    }

    await providerDevice.getCapabilityInstance('LIGHT').setIsOnState(await plug.getIsOn());
    await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(true);
  }
}, config.tplink.sync_cron);

ProviderDevice.registerProvider('tplink', {
  getCapabilityTypes() {
    return ['LIGHT', 'CONNECTIVITY'];
  },

  provideLightCapability() {
    return {
      setBrightness(providerDevice: ProviderDevice) {
        throw new Error('TPLink does not allow changing of brightness');
      },

      async setIsOn(providerDevice: ProviderDevice, isOn: boolean) {
        const plug = await connect(providerDevice);

        if (plug) {
          await plug.setIsOn(isOn);
          await providerDevice.getCapabilityInstance('LIGHT').setIsOnState(isOn);
        }
      }
    };
  },

  async synchronize() {
    const providerDevices = await ProviderDevice.findByProvider('tplink');

    for (const providerDevice of providerDevices) {
      const plug = await connect(providerDevice);

      if (plug === null) {
        logger.info(`TPLink device ${providerDevice.id} (${providerDevice.providerId}) is unreachable; not synchronizing it`);
        continue;
      }

      providerDevice.manufacturer = 'TP-Link';
      providerDevice.model = plug.model;

      await providerDevice.saveWithDevice(plug.alias);
    }
  }
});
