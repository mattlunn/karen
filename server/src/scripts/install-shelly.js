import { createInterface } from 'readline/promises';
import { Device, Room } from '../models';
import '../services/shelly';
import { installWifiDevice, installDimmer, isSwitchOnlyDimmer, setUpWifiDevice, installBluSensor, installPresenceZones, installEnergyMeterChannels, installCapabilityType } from '../services/shelly/install';

const DEVICE_TYPES = [
  { label: 'Switch / Plug', kind: 'wifi' },
  { label: 'Dimmer', kind: 'dimmer' },
  { label: 'Fire alarm sensor', kind: 'wifi' },
  { label: 'Energy meter (power monitoring only)', kind: 'wifi' },
  { label: 'Presence sensor (motion, multi-zone)', kind: 'presence' },
  { label: 'Energy meter (CT clamps)', kind: 'energy-meter' },
  { label: 'BLU door/window sensor (via BLE gateway)', kind: 'blu', model: 'SBDW-002C' },
  { label: 'BLU RC Button 4 (via BLE gateway)', kind: 'blu', model: 'SBBT-104CUS' },
];

// installWifiDevice() ends with a reboot, so the device is briefly unreachable straight
// afterwards - retry until it's back up rather than surfacing a spurious connection error.
async function withRetries(fn, attempts = 10, delayMs = 3000) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts) {
        throw err;
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function askForRoomId(rl) {
  const rooms = await Room.findAll({ order: [['name', 'ASC']] });

  console.log('Which room is it in?');
  rooms.forEach((room) => console.log(`  ${room.id}) ${room.name}`));

  const roomId = Number(await rl.question('Room id: '));

  if (!rooms.some((room) => room.id === roomId)) {
    console.log('Not a valid room id');
    process.exit(1);
  }

  return roomId;
}

async function askForDimmerWiring(rl, ip) {
  if (await isSwitchOnlyDimmer(ip)) {
    console.log('Its button is detached, so it will be installed as just a wall switch');
    return 'switch';
  }

  const hasSwitch = await rl.question('Is a wall switch wired to it? (y/n): ');

  if (hasSwitch !== 'y' && hasSwitch !== 'n') {
    console.log('Not a valid choice');
    process.exit(1);
  }

  return hasSwitch === 'y' ? null : 'light';
}

async function askForDevice(rl) {
  const existingName = await rl.question('Name of the existing device to add it to (blank to create a new one): ');

  if (existingName === '') {
    return { name: await rl.question('Name: '), roomId: await askForRoomId(rl) };
  }

  const device = await Device.findByName(existingName);

  if (device === null) {
    console.log('No device has that name');
    process.exit(1);
  }

  return device;
}

async function main() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });

  try {
    console.log('What are you installing?');
    DEVICE_TYPES.forEach((type, i) => console.log(`  ${i + 1}) ${type.label}`));

    const choice = Number(await rl.question('> '));
    const type = DEVICE_TYPES[choice - 1];

    if (!type) {
      console.log('Not a valid choice');
      process.exit(1);
    }

    if (type.kind === 'wifi') {
      const ip = await rl.question('IP address: ');
      const name = await rl.question('Name: ');
      const roomId = await askForRoomId(rl);
      const device = await installWifiDevice(ip, name, roomId);

      console.log(`Installed ${device.model} ${device.providerId} as "${name}"`);

      if (device.model === 'SNPL-00112UK') {
        const capabilityType = await rl.question('Is this plug a Light or a Switch? (light/switch): ');

        if (capabilityType !== 'light' && capabilityType !== 'switch') {
          console.log('Not a valid choice');
          process.exit(1);
        }

        await installCapabilityType(device, capabilityType);
      }
    } else if (type.kind === 'dimmer') {
      const ip = await rl.question('IP address: ');
      const wiredTo = await askForDimmerWiring(rl, ip);
      const target = await askForDevice(rl);
      const device = await installDimmer(ip, wiredTo, target);

      console.log(`Installed ${device.model} ${device.providerId} as "${target.name}"`);
    } else if (type.kind === 'presence') {
      const ip = await rl.question('IP address: ');
      const name = await rl.question('Name: ');
      const roomId = await askForRoomId(rl);
      const device = await installWifiDevice(ip, name, roomId);

      console.log(`Installed ${device.model} ${device.providerId} as "${name}"`);
      console.log('Waiting for the device to come back online after reboot...');

      const withZones = await withRetries(() => installPresenceZones(ip));
      const zones = withZones.meta.zones;

      console.log(`Detected ${zones.length} zone(s) from the device: ${zones.map((zone) => zone.name).join(', ')}`);
    } else if (type.kind === 'energy-meter') {
      const ip = await rl.question('IP address: ');
      const roomId = await askForRoomId(rl);
      const { model, mqttId } = await setUpWifiDevice(ip);

      console.log(`Set up ${model} ${mqttId}`);
      console.log('Waiting for the device to come back online after reboot...');

      const channels = await withRetries(() => installEnergyMeterChannels(ip, roomId));

      console.log(`Installed ${channels.length} channel(s) from the device: ${channels.map((channel) => channel.providerId).join(', ')}`);
    } else if (type.kind === 'blu') {
      const ip = await rl.question('Gateway IP address: ');
      const mac = await rl.question('Device BLE MAC: ');
      const name = await rl.question('Name: ');
      const roomId = await askForRoomId(rl);
      const device = await installBluSensor(ip, mac, name, roomId, type.model);

      console.log(`Installed ${device.model} ${device.providerId} as "${name}"`);
    }
  } finally {
    rl.close();
  }
}

main().then(() => process.exit(0)).catch((err) => {
  console.log(err);
  process.exit(1);
});
