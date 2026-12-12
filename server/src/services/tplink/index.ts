import { Client, Plug } from 'tplink-smarthome-api';
import { Tapo } from 'tapo-lan';
import { Device } from '../../models';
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

async function connectKasa(device: Device): Promise<TpLinkPlug> {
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

async function connectTapo(device: Device): Promise<TpLinkPlug> {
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

async function connectByType(device: Device): Promise<TpLinkPlug> {
  switch (device.meta.type) {
    case 'kasa':
      return connectKasa(device);
    case 'tapo':
      return connectTapo(device);
    default:
      throw new Error(`TPLink device ${device.id} has unknown meta.type ${JSON.stringify(device.meta.type)}`);
  }
}

function connect(device: Device): Promise<TpLinkPlug | null> {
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
  const devices = await Device.findByProvider('tplink');

  for (const device of devices) {
    const plug = await connect(device);

    if (plug === null) {
      await device.getConnectivityCapability().setIsConnectedState(false);
      continue;
    }

    await device.getLightCapability().setIsOnState(await plug.getIsOn());
    await device.getConnectivityCapability().setIsConnectedState(true);
  }
}, config.tplink.sync_cron);

Device.registerProvider('tplink', {
  getCapabilities() {
    return ['LIGHT', 'CONNECTIVITY'];
  },

  provideLightCapability() {
    return {
      setBrightness(device: Device) {
        throw new Error('TPLink does not allow changing of brightness');
      },

      async setIsOn(device: Device, isOn: boolean) {
        const plug = await connect(device);

        if (plug) {
          await plug.setIsOn(isOn);
          await device.getLightCapability().setIsOnState(isOn);
        }
      }
    };
  },

  async synchronize() {
    const devices = await Device.findByProvider('tplink');

    for (const device of devices) {
      const plug = await connect(device);

      if (plug === null) {
        logger.info(`TPLink device ${device.id} (${device.providerId}) is unreachable; not synchronizing it`);
        continue;
      }

      device.manufacturer = 'TP-Link';
      device.model = plug.model;
      device.name = plug.alias;

      await device.save();
    }
  }
});
