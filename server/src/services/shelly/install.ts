import { Device, ProviderDevice } from '../../models';
import config from '../../config';
import DeviceClient from './client/device';
import Gen1DeviceClient from './client/gen1-device';
import Gen2PlusDeviceClient from './client/gen2plus-device';

// What's wired to a dimmer that has only one of the two.
export type DimmerWiring = 'light' | 'switch';

async function setUpWifiProviderDevice(ip: string): Promise<ProviderDevice> {
  const { model, mqttId } = await setUpWifiDevice(ip);
  const providerDevice = await ProviderDevice.findOrBuildByProviderId('shelly', mqttId);

  providerDevice.manufacturer = 'Shelly';
  providerDevice.model = model;

  delete providerDevice.meta.endpoint;

  return providerDevice;
}

export async function installWifiDevice(ip: string, name: string, roomId: number): Promise<ProviderDevice> {
  const providerDevice = await setUpWifiProviderDevice(ip);

  await providerDevice.saveWithDevice(name, roomId);

  return providerDevice;
}

// A detached button doesn't control the dimmer's own output, which is how a dimmer with only a switch wired to it is set up.
export async function isSwitchOnlyDimmer(ip: string): Promise<boolean> {
  const client = await DeviceClient.for(ip, config.shelly.user, config.shelly.password);

  if (!(client instanceof Gen1DeviceClient) || await client.getModel() !== 'SHDM-2') {
    throw new Error(`${ip} is expected to be a Shelly Dimmer 2`);
  }

  return client.isButtonDetached();
}

export async function installDimmer(ip: string, wiredTo: DimmerWiring | null, device: Device | { name: string; roomId: number }): Promise<ProviderDevice> {
  const providerDevice = await setUpWifiProviderDevice(ip);

  if (wiredTo === null) {
    delete providerDevice.meta.wiredTo;
  } else {
    providerDevice.meta.wiredTo = wiredTo;
  }

  if (device instanceof Device) {
    providerDevice.deviceId = device.id;

    await providerDevice.save();
    await providerDevice.syncCapabilityInstances();
  } else {
    await providerDevice.saveWithDevice(device.name, device.roomId);
  }

  return providerDevice;
}

// Puts the device on our MQTT broker, then reboots it.
export async function setUpWifiDevice(ip: string): Promise<{ model: string; mqttId: string }> {
  const client = await DeviceClient.for(ip, config.shelly.user, config.shelly.password);
  const model = await client.getModel();
  const mqttId = await client.getMqttId();

  await client.setCloudStatus(false);
  await client.setupAuthentication();

  await client.enableMqtt({
    id: mqttId,
    url: config.shelly.mqtt.url,
    user: config.shelly.mqtt.user,
    password: config.shelly.mqtt.password,
  });

  switch (model) {
    case 'SNPL-00112UK': {  // plug
      if (!(client instanceof Gen2PlusDeviceClient)) {
        throw new Error(`${model} is expected to be a Gen2+ device`);
      }

      await client.setLedMode('off');

      break;
    }
  }

  await client.reboot();

  return { model, mqttId };
}

// Onboards a BLU (Bluetooth) sensor that's already been paired locally (not just cloud relay)
// to a gateway device, e.g. via the Shelly app's Bluetooth settings for that gateway. `ip` is
// the gateway's own IP; `mac` is the sensor's BLE MAC.
export async function installBluSensor(ip: string, mac: string, name: string, roomId: number, model: 'SBDW-002C' | 'SBBT-104CUS'): Promise<ProviderDevice> {
  const client = await DeviceClient.for(ip, config.shelly.user, config.shelly.password);

  if (!(client instanceof Gen2PlusDeviceClient)) {
    throw new Error(`${ip} is expected to be a Gen2+ device to act as a BLE gateway`);
  }

  const gatewayProviderId = await client.getMqttId();
  const bthomeDevice = await client.getBTHomeDeviceFor(mac);

  if (bthomeDevice.id === null || Object.keys(bthomeDevice.sensors).length === 0) {
    throw new Error(`No known BTHome sensor objects found for ${mac} on ${ip}. Has it been paired locally to this gateway (not just cloud relay)?`);
  }

  // Button presses arrive as NotifyEvents from the gateway's `bthomedevice`, which it only
  // publishes over MQTT with rpc_ntf on.
  if (model === 'SBBT-104CUS') {
    await client.enableMqttRpcNotifications();
  }

  const providerDevice = await ProviderDevice.findOrBuildByProviderId('shelly', mac);

  providerDevice.manufacturer = 'Shelly';
  providerDevice.model = model;
  providerDevice.meta.gatewayProviderId = gatewayProviderId;
  providerDevice.meta.bthomeDeviceId = bthomeDevice.id;
  providerDevice.meta.sensors = bthomeDevice.sensors;

  await providerDevice.saveWithDevice(name, roomId);

  return providerDevice;
}

// Shelly Plus Plug UK is a generic relay with no way to tell from the hardware alone
// whether it's wired to a light or something else, so this is asked of a human at
// install time and stored rather than inferred.
export async function installCapabilityType(providerDevice: ProviderDevice, capabilityType: 'light' | 'switch'): Promise<ProviderDevice> {
  providerDevice.meta.capabilityType = capabilityType;

  await providerDevice.save();
  await providerDevice.syncCapabilityInstances();

  return providerDevice;
}

// Installs each CT clamp channel of an energy meter that's already been set up via setUpWifiDevice.
// The clamps measure separate appliances, so each channel is a provider device (and device) of its own.
export async function installEnergyMeterChannels(ip: string, roomId: number): Promise<ProviderDevice[]> {
  const client = await DeviceClient.for(ip, config.shelly.user, config.shelly.password);

  if (!(client instanceof Gen2PlusDeviceClient)) {
    throw new Error(`${ip} is expected to be a Gen2+ device`);
  }

  const model = await client.getModel();
  const mqttId = await client.getMqttId();
  const channels = await client.getEnergyMeterChannels() as { id: string; name: string | null }[];

  if (channels.length === 0) {
    throw new Error(`No energy meter channels found on ${ip}.`);
  }

  const unnamed = channels.filter((channel) => !channel.name);

  if (unnamed.length > 0) {
    throw new Error(`${unnamed.length} channel(s) on ${ip} have no name. Name each one after the appliance its clamp is around, in the Shelly app.`);
  }

  const providerDevices: ProviderDevice[] = [];

  for (const channel of channels) {
    const providerId = `${mqttId}:${channel.id}`;
    const providerDevice = await ProviderDevice.findOrBuildByProviderId('shelly', providerId);

    providerDevice.manufacturer = 'Shelly';
    providerDevice.model = model;

    await providerDevice.saveWithDevice(`${channel.name} Energy Monitor`, roomId);

    providerDevices.push(providerDevice);
  }

  return providerDevices;
}

// Records the zone layout for a Presence sensor that's already been installed via
// installWifiDevice. Zones are regions of one sensor's field of view rather than separate
// hardware, so they're stored as instances of this device's MOTION_SENSOR capability rather
// than as child devices. Read straight off the device's own config rather than asking a human
// to know/type the zone ids and names set up in the Shelly app.
export async function installPresenceZones(ip: string): Promise<ProviderDevice> {
  const client = await DeviceClient.for(ip, config.shelly.user, config.shelly.password);

  if (!(client instanceof Gen2PlusDeviceClient)) {
    throw new Error(`${ip} is expected to be a Gen2+ device`);
  }

  const mqttId = await client.getMqttId();
  const providerDevice = await ProviderDevice.findByProviderId('shelly', mqttId);

  if (!providerDevice) {
    throw new Error(`No device found for ${mqttId}. Install it via the WiFi/MQTT flow first.`);
  }

  const zones = await client.getPresenceZones();

  if (zones.length === 0) {
    throw new Error(`No presence zones are configured on ${ip}. Set them up in the Shelly app first.`);
  }

  providerDevice.meta.zones = zones;

  await providerDevice.save();
  await providerDevice.syncCapabilityInstances();

  return providerDevice;
}
