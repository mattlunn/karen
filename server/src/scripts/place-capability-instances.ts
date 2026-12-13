import fs from 'fs';
import path from 'path';
import { Sequelize, QueryTypes } from 'sequelize';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import config from '../config';

// Writes apply.sql and rollback.sql for a change to which devices show which capability instances.
// It only reads the database; someone runs the SQL.
//
//   npm run place-capability-instances -- --out <dir> \
//     --create-device "Second Appliance" \
//     --place 12:"Second Appliance" --unplace 12:34 \
//     --delete-device 34
//
// A device is given by id, or by the name of a device this run creates.

const argv = yargs(hideBin(process.argv))
  .option('out', { type: 'string', demandOption: true })
  .option('database-url', { type: 'string', describe: 'mysql://user:password@host:port/database; defaults to app.json' })
  .option('create-device', { type: 'array', string: true, default: [] as string[], describe: 'name[:roomId]' })
  .option('place', { type: 'array', string: true, default: [] as string[], describe: 'capabilityInstanceId:device' })
  .option('unplace', { type: 'array', string: true, default: [] as string[], describe: 'capabilityInstanceId:device' })
  .option('delete-device', { type: 'array', number: true, default: [] as number[] })
  .strict()
  .parseSync();

type DeviceRow = { id: number; name: string; roomId: number | null; updatedAt: string; deletedAt: string | null };
type CapabilityInstanceRow = { id: number; type: string; providerInstanceId: string | null };
type PlacementRow = { deviceId: number; capabilityInstanceId: number; createdAt: string };
type DeviceRef = { id: number; name: string } | { id: null; name: string };

const sequelize = argv.databaseUrl
  ? new Sequelize(argv.databaseUrl, { logging: false })
  : new Sequelize(config.database.name, config.database.user, config.database.password, { host: config.database.host, dialect: 'mysql', logging: false });

const escape = (value: unknown) => sequelize.escape(value as string);

function variableFor(name: string): string {
  return `@device_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
}

function parsePair(pair: string): [number, string] {
  const separator = pair.indexOf(':');

  if (separator === -1) {
    throw new Error(`Expected capabilityInstanceId:device, got "${pair}"`);
  }

  return [Number(pair.slice(0, separator)), pair.slice(separator + 1)];
}

async function main() {
  const [devices, capabilityInstances, placements] = await Promise.all([
    sequelize.query<DeviceRow>('SELECT id, name, roomId, CAST(updatedAt AS CHAR) AS updatedAt, deletedAt FROM devices', { type: QueryTypes.SELECT }),
    sequelize.query<CapabilityInstanceRow>('SELECT id, type, providerInstanceId FROM capability_instances', { type: QueryTypes.SELECT }),
    sequelize.query<PlacementRow>('SELECT deviceId, capabilityInstanceId, CAST(createdAt AS CHAR) AS createdAt FROM device_capability_instances', { type: QueryTypes.SELECT })
  ]);

  const liveDevices = new Map(devices.filter(({ deletedAt }) => deletedAt === null).map((device) => [device.id, device]));
  const capabilityInstancesById = new Map(capabilityInstances.map((instance) => [instance.id, instance]));
  const createdDevices = argv.createDevice.map((spec) => {
    const [name, roomId] = spec.split(':');

    if (devices.some((device) => device.name === name)) {
      throw new Error(`A device called "${name}" already exists`);
    }

    return { name, roomId: roomId === undefined ? null : Number(roomId) };
  });

  function resolveDevice(ref: string): DeviceRef {
    const created = createdDevices.find(({ name }) => name === ref);

    if (created) {
      return { id: null, name: created.name };
    }

    const device = liveDevices.get(Number(ref));

    if (!device) {
      throw new Error(`No live device ${ref}`);
    }

    return device;
  }

  function resolveCapabilityInstance(id: number): CapabilityInstanceRow {
    const instance = capabilityInstancesById.get(id);

    if (!instance) {
      throw new Error(`No capability instance ${id}`);
    }

    return instance;
  }

  const sqlDeviceId = (device: DeviceRef) => device.id === null ? variableFor(device.name) : String(device.id);
  const deviceKey = (device: DeviceRef) => device.id === null ? device.name : String(device.id);
  const after = new Map<string, Set<number>>([...liveDevices.values()].map((device) => [
    String(device.id),
    new Set(placements.filter(({ deviceId }) => deviceId === device.id).map(({ capabilityInstanceId }) => capabilityInstanceId))
  ]));

  for (const { name } of createdDevices) {
    after.set(name, new Set());
  }

  const apply: string[] = [];
  const rollbackVariables: string[] = [];
  const rollback: string[] = [];
  const touchedDevices = new Set<string>();

  for (const { name, roomId } of createdDevices) {
    apply.push(`INSERT INTO devices (name, roomId, createdAt, updatedAt) VALUES (${escape(name)}, ${escape(roomId)}, NOW(3), NOW(3));`);
    apply.push(`SET ${variableFor(name)} = LAST_INSERT_ID();`);
    rollbackVariables.push(`SET ${variableFor(name)} = (SELECT id FROM devices WHERE name = ${escape(name)});`);
    rollback.unshift(`DELETE FROM devices WHERE name = ${escape(name)};`);
  }

  for (const [capabilityInstanceId, ref] of argv.place.map(parsePair)) {
    const device = resolveDevice(ref);
    const instance = resolveCapabilityInstance(capabilityInstanceId);

    if (after.get(deviceKey(device))!.has(instance.id)) {
      throw new Error(`Capability instance ${instance.id} is already shown on ${device.name}`);
    }

    after.get(deviceKey(device))!.add(instance.id);
    touchedDevices.add(deviceKey(device));
    apply.push(`INSERT INTO device_capability_instances (deviceId, capabilityInstanceId, createdAt) VALUES (${sqlDeviceId(device)}, ${instance.id}, NOW(3));`);
    rollback.unshift(`DELETE FROM device_capability_instances WHERE deviceId = ${sqlDeviceId(device)} AND capabilityInstanceId = ${instance.id};`);
  }

  for (const [capabilityInstanceId, ref] of argv.unplace.map(parsePair)) {
    const device = resolveDevice(ref);
    const placement = placements.find((row) => row.deviceId === device.id && row.capabilityInstanceId === capabilityInstanceId);

    if (!placement) {
      throw new Error(`Capability instance ${capabilityInstanceId} isn't shown on ${device.name}`);
    }

    after.get(deviceKey(device))!.delete(capabilityInstanceId);
    apply.push(`DELETE FROM device_capability_instances WHERE deviceId = ${placement.deviceId} AND capabilityInstanceId = ${placement.capabilityInstanceId};`);
    rollback.unshift(`INSERT INTO device_capability_instances (deviceId, capabilityInstanceId, createdAt) VALUES (${placement.deviceId}, ${placement.capabilityInstanceId}, ${escape(placement.createdAt)});`);
  }

  for (const id of argv.deleteDevice) {
    const device = liveDevices.get(id);

    if (!device) {
      throw new Error(`No live device ${id}`);
    }

    if (after.get(String(id))!.size > 0) {
      throw new Error(`${device.name} would still show capability instances ${[...after.get(String(id))!].join(', ')}; unplace them first`);
    }

    after.delete(String(id));
    apply.push(`UPDATE devices SET deletedAt = NOW(3), updatedAt = NOW(3) WHERE id = ${id};`);
    rollback.unshift(`UPDATE devices SET deletedAt = NULL, updatedAt = ${escape(device.updatedAt)} WHERE id = ${id};`);
  }

  const placedAfter = new Set([...after.values()].flatMap((ids) => [...ids]));
  const touched = new Set([...argv.place, ...argv.unplace].map((pair) => parsePair(pair)[0]));

  for (const id of touched) {
    if (!placedAfter.has(id)) {
      console.warn(`Warning: capability instance ${id} won't be shown on any device`);
    }
  }

  for (const key of touchedDevices) {
    const types = [...after.get(key)!].map((id) => resolveCapabilityInstance(id).type);
    const duplicated = [...new Set(types.filter((type, i) => types.indexOf(type) !== i))];

    if (duplicated.length > 0) {
      console.warn(`Warning: device ${key} will show several ${duplicated.join(', ')} capabilities, so its singular accessors for them throw`);
    }
  }

  fs.mkdirSync(argv.out, { recursive: true });
  fs.writeFileSync(path.join(argv.out, 'apply.sql'), ['START TRANSACTION;', ...apply, 'COMMIT;', ''].join('\n'));
  fs.writeFileSync(path.join(argv.out, 'rollback.sql'), ['START TRANSACTION;', ...rollbackVariables, ...rollback, 'COMMIT;', ''].join('\n'));

  console.log(`Wrote ${path.join(argv.out, 'apply.sql')} and rollback.sql (${apply.length} statements)`);
}

main()
  .then(() => sequelize.close())
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await sequelize.close();
    process.exit(1);
  });
