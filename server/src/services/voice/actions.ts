import dayjs, { Dayjs } from '../../dayjs';
import logger from '../../logger';
import { Device, Log, Room, Stay } from '../../models';
import type { CapabilityType, ElectricVehicleInstance, MediaType, PlaybackAction, TelevisionInstance } from '../../models/capabilities';
import { formatDuration, normalise } from './intents';
import { cancelTimers, runningTimers, startTimer } from './timers';

export interface FoundDevices {
  devices: Device[];
  targets: string[];
  missing: string[];
}

const TV_WORDS = /^(?:tv|telly|television)$/;

function startsWithWords(text: string, words: string): boolean {
  return `${text} `.startsWith(`${words} `);
}

function matchDevices(devices: Device[], rooms: Room[], target: string, satelliteRoom: Room | undefined): Device[] {
  const spokenName = normalise(target);
  const room = rooms.find((candidate) => normalise(candidate.name) === spokenName);
  const matchesByName = devices.filter((device) => startsWithWords(normalise(device.name), spokenName)
    || (TV_WORDS.test(spokenName) && device.hasCapabilityType('TELEVISION')));

  if (TV_WORDS.test(spokenName) && satelliteRoom !== undefined) {
    const tvsInHere = matchesByName.filter((device) => device.roomId === satelliteRoom.id);

    if (tvsInHere.length > 0) {
      return tvsInHere;
    }
  }

  return matchesByName.length > 0 ? matchesByName : devices.filter((device) => room !== undefined && device.roomId === room.id);
}

export async function findDevices(satellite: Device, capability: CapabilityType, targets: string[]): Promise<FoundDevices> {
  const [devices, rooms] = await Promise.all([Device.findByCapabilityType(capability), Room.findAll()]);
  const satelliteRoom = rooms.find((room) => room.id === satellite.roomId);
  const chosen = new Set<Device>();
  const missing: string[] = [];

  if (targets.length === 0 && satelliteRoom !== undefined) {
    matchDevices(devices, rooms, satelliteRoom.name, satelliteRoom).forEach((device) => chosen.add(device));
  }

  for (const target of targets) {
    const matches = matchDevices(devices, rooms, target, satelliteRoom);

    if (matches.length === 0) {
      missing.push(target);
    }

    matches.forEach((device) => chosen.add(device));
  }

  return { devices: [...chosen], targets, missing };
}

function confirm({ devices, targets, missing }: FoundDevices, kind: string, done = 'OK.'): string {
  if (devices.length === 0) {
    return targets.length === 0 ? `I couldn't find any ${kind} in here.` : `I couldn't find ${missing.join(' or ')}.`;
  }

  return missing.length === 0 ? done : `${done.slice(0, -1)}, but I couldn't find ${missing.join(' or ')}.`;
}

function spokenDegrees(degrees: number): string {
  return `${Math.round(degrees * 2) / 2} degrees`;
}

export async function setLights(lights: FoundDevices, isOn: boolean): Promise<string> {
  await Promise.all(lights.devices.map((light) => light.getCapabilityInstance('LIGHT').setIsOn(isOn)));

  return confirm(lights, 'lights');
}

export async function setBrightness(lights: FoundDevices, brightness: number, relative: boolean): Promise<string> {
  await Promise.all(lights.devices.map(async (light) => {
    const capability = light.getCapabilityInstance('LIGHT');
    const level = relative ? await capability.getBrightness() + brightness : brightness;

    await capability.setBrightness(Math.max(1, Math.min(100, Math.round(level))));
  }));

  return confirm(lights, 'lights');
}

export async function setSwitches(switches: FoundDevices, isOn: boolean): Promise<string> {
  const results = await Promise.allSettled(switches.devices.map((device) => device.getCapabilityInstance('SWITCH').setIsOn(isOn)));
  const unreachable: string[] = [];

  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      logger.error(result.reason);
      unreachable.push(switches.devices[i].name);
    }
  });

  if (unreachable.length > 0) {
    return `I couldn't reach the ${unreachable.join(' or the ')}.`;
  }

  return confirm(switches, 'switches');
}

async function withSwitchedOnTv(tvs: FoundDevices, change: (tv: TelevisionInstance) => Promise<void>): Promise<string> {
  const [tv] = tvs.devices;

  if (tv === undefined) {
    return confirm(tvs, 'TVs');
  }

  if (!await tv.getCapabilityInstance('SWITCH').getIsOn()) {
    return "The TV's off.";
  }

  try {
    await change(tv.getCapabilityInstance('TELEVISION'));
  } catch (error) {
    logger.error(error);

    return "I couldn't reach the TV.";
  }

  return 'OK.';
}

export function setTelevisionVolume(tvs: FoundDevices, volume: number, relative: boolean): Promise<string> {
  return withSwitchedOnTv(tvs, async (tv) => {
    const level = relative ? await tv.getVolume() + volume : volume;

    await tv.setVolume(Math.max(0, Math.min(100, Math.round(level))));
  });
}

export function setTelevisionMuted(tvs: FoundDevices, isMuted: boolean): Promise<string> {
  return withSwitchedOnTv(tvs, (tv) => tv.setIsMuted(isMuted));
}

export async function setTelevisionSource(satellite: Device, tvs: FoundDevices, source: string): Promise<string> {
  const [tv] = tvs.devices;

  if (tv === undefined) {
    return confirm(tvs, 'TVs');
  }

  const capability = tv.getCapabilityInstance('TELEVISION');
  const match = capability.getAvailableSources().find(({ label }) => normalise(label) === normalise(source));

  if (match === undefined) {
    return `I don't know a channel called ${source}.`;
  }

  // Not awaited: waking the TV and waiting for it to take key presses runs past the proxy's wait for a reply.
  capability.setCurrentSource(match.label)
    .catch((error) => {
      logger.error(error);

      return satellite.getCapabilityInstance('SPEAKER').emitSound([{ text: `Sorry, I couldn't put ${match.label} on.` }]);
    })
    .catch((error) => logger.error(error));

  return match.kind === 'guide' ? 'Opening the TV guide.' : `Putting ${match.label} on.`;
}

export async function describeTemperature(sensors: FoundDevices): Promise<string> {
  if (sensors.devices.length === 0) {
    return confirm(sensors, 'temperature sensors');
  }

  // A thermostat measures the room itself; other sensors can be in a corner of it, like an en-suite.
  const sensor = sensors.devices.find((device) => device.hasCapabilityType('THERMOSTAT')) ?? sensors.devices[0];
  const reading = await sensor.getCapabilityInstance('TEMPERATURE_SENSOR').getCurrentTemperatureEvent();

  if (reading === null) {
    return "I don't have a temperature for there yet.";
  }

  const room = sensor.roomId === null ? null : await Room.findByPk(sensor.roomId);
  const sentence = `It's ${Math.round(reading.value)} degrees ${inRoom(room?.name ?? sensor.name)}`;

  if (!sensor.hasCapabilityType('THERMOSTAT')) {
    return `${sentence}.`;
  }

  const heatingTarget = await sensor.getCapabilityInstance('THERMOSTAT').getTargetTemperature();

  return heatingTarget === 0 ? `${sentence}, and the heating's off.` : `${sentence}, and the heating's set to ${spokenDegrees(heatingTarget)}.`;
}

export async function setHeating(thermostats: FoundDevices, degrees: number, relative: boolean): Promise<string> {
  const changes = await Promise.all(thermostats.devices.map(async (thermostat) => {
    const capability = thermostat.getCapabilityInstance('THERMOSTAT');
    const target = relative ? await capability.getTargetTemperature() + degrees : degrees;

    return { capability, target: Math.round(target * 2) / 2 };
  }));

  await Promise.all(changes.map(({ capability, target }) => capability.setTargetTemperatureUntilNextScheduledChange(target)));

  const setTo = new Set(changes.map(({ target }) => target));
  const done = setTo.size === 1 ? `Heating set to ${spokenDegrees([...setTo][0])} until the next scheduled change.` : 'OK.';

  return confirm(thermostats, 'heating controls', done);
}

export async function preheatOven(ovens: FoundDevices): Promise<string> {
  const [oven] = ovens.devices;

  if (oven === undefined) {
    return confirm(ovens, 'ovens');
  }

  const capability = oven.getCapabilityInstance('OVEN');
  const name = oven.name.toLowerCase();

  if (await capability.getIsOn()) {
    return `The ${name}'s already on.`;
  }

  await capability.setIsOn(true);

  return `Preheating the ${name}.`;
}

export function getSatelliteId(satellite: Device): string {
  return satellite.getCapabilityInstance('SPEAKER').providerDevice.providerId;
}

export async function setTimer(satellite: Device, seconds: number, name: string | null): Promise<string> {
  await startTimer(getSatelliteId(satellite), seconds, name);

  if (name === null) {
    return `Timer set for ${formatDuration(seconds)}.`;
  }

  return `${name[0].toUpperCase()}${name.slice(1)} timer set for ${formatDuration(seconds)}.`;
}

export async function cancelAllTimers(satellite: Device): Promise<string> {
  const cancelled = await cancelTimers(getSatelliteId(satellite));

  return cancelled === 0 ? "There aren't any timers." : 'Cancelled.';
}

export function describeTimers(satellite: Device): string {
  const timers = runningTimers(getSatelliteId(satellite));

  if (timers.length === 0) {
    return "There aren't any timers.";
  }

  return timers
    .map(({ name, secondsLeft }) => `${formatDuration(secondsLeft)} left${name === null ? '' : ` on ${name}`}`)
    .join(', ') + '.';
}

export async function goingOut(eta: Dayjs | null): Promise<string> {
  const stay = new Stay();

  stay.eta = eta?.toDate() ?? null;
  await stay.save();

  return eta === null ? 'OK, see you later.' : `OK, see you at ${eta.format('h:mm a')}.`;
}

async function changeCarClimate(change: (ev: ElectricVehicleInstance) => Promise<void>, confirmation: string, failure: string): Promise<string> {
  const [car] = await Device.findByCapabilityType('ELECTRIC_VEHICLE');

  if (car === undefined) {
    throw new Error('No electric vehicle device found');
  }

  // Not awaited: the car takes ~35s to act, longer than the proxy waits for a reply.
  change(car.getCapabilityInstance('ELECTRIC_VEHICLE')).catch((error) => {
    logger.error(error);

    return Log.notify({ severity: 'warning', devices: [car], message: failure });
  });

  return confirmation;
}

export function carClimate(action: 'preheat' | 'precool' | 'stop'): Promise<string> {
  switch (action) {
    case 'preheat':
      return changeCarClimate((ev) => ev.setIsPreheating(true), 'Warming up the car.', "The voice assistant couldn't start preheating the car");
    case 'precool':
      return changeCarClimate((ev) => ev.setIsPrecooling(true), 'Cooling down the car.', "The voice assistant couldn't start precooling the car");
    case 'stop':
      return changeCarClimate(async (ev) => {
        if (await ev.getIsPrecooling()) {
          await ev.setIsPrecooling(false);
        } else {
          await ev.setIsPreheating(false);
        }
      }, "Turning off the car's climate control.", "The voice assistant couldn't stop the car's climate control");
  }
}

async function roomName(roomId: number | null): Promise<string | undefined> {
  return roomId === null ? undefined : (await Room.findAll()).find((room) => room.id === roomId)?.name;
}

function inRoom(room: string): string {
  return /'s\b/.test(room) ? `in ${room}` : `in the ${room}`;
}

async function mediaPlayer(satellite: Device, place: string | null): Promise<Device | string> {
  const { devices: [player] } = await findDevices(satellite, 'MEDIA_PLAYER', place === null ? [] : [place]);

  if (player !== undefined) {
    return player;
  }

  const target = place ?? await roomName(satellite.roomId);

  return target === undefined ? "I don't know which room I'm in." : `There's nothing to play music on ${inRoom(target)}.`;
}

export async function playMusic(satellite: Device, query: string, type: MediaType, account: string | null, place: string | null, signal?: AbortSignal): Promise<string> {
  const player = await mediaPlayer(satellite, place);

  if (typeof player === 'string') {
    return player;
  }

  const capability = player.getCapabilityInstance('MEDIA_PLAYER');
  const accountName = account === null ? null : capability.getAccounts().find((candidate) => normalise(candidate) === normalise(account));

  if (accountName === undefined) {
    return `I don't know a Spotify account called ${account}.`;
  }

  const result = await capability.searchMedia(query, type, accountName, signal);

  if (result === null) {
    return `I couldn't find ${query}.`;
  }

  await capability.playMedia(result.uri);

  const playerRoom = await roomName(player.roomId);
  const where = place === null || playerRoom === undefined ? '' : ` ${inRoom(playerRoom)}`;

  return result.artists.length === 0 ? `Playing ${result.name}${where}.` : `Playing ${result.name} by ${result.artists.join(' and ')}${where}.`;
}

export async function controlMusic(satellite: Device, action: PlaybackAction, place: string | null): Promise<string> {
  const player = await mediaPlayer(satellite, place);

  if (typeof player === 'string') {
    return player;
  }

  await player.getCapabilityInstance('MEDIA_PLAYER').controlPlayback(action);

  return 'OK.';
}

export async function setMusicVolume(satellite: Device, volume: number, relative: boolean, place: string | null): Promise<string> {
  const player = await mediaPlayer(satellite, place);

  if (typeof player === 'string') {
    return player;
  }

  const capability = player.getCapabilityInstance('MEDIA_PLAYER');
  let level = volume;

  if (relative) {
    const current = await capability.getVolumeEvent();

    if (current === null) {
      return "I don't know how loud it is now.";
    }

    level += current.value;
  }

  await capability.setVolume(Math.max(0, Math.min(100, Math.round(level))));

  return 'OK.';
}

export async function describeHome(satellite: Device): Promise<string> {
  const [lights, switches, televisions, ovens, thermostats, sensors, mediaPlayers, rooms] = await Promise.all([
    Device.findByCapabilityType('LIGHT'),
    Device.findByCapabilityType('SWITCH'),
    Device.findByCapabilityType('TELEVISION'),
    Device.findByCapabilityType('OVEN'),
    Device.findByCapabilityType('THERMOSTAT'),
    Device.findByCapabilityType('TEMPERATURE_SENSOR'),
    Device.findByCapabilityType('MEDIA_PLAYER'),
    Room.findAll(),
  ]);
  const nameOf = (roomId: number | null) => rooms.find((room) => room.id === roomId)?.name;
  const withRooms = (devices: Device[]) => devices.map((device) => (nameOf(device.roomId) === undefined ? device.name : `${device.name} (${nameOf(device.roomId)})`)).join(', ');
  const roomsOf = (devices: Device[]) => [...new Set(devices.map((device) => nameOf(device.roomId)).filter((room) => room !== undefined))].join(', ');
  const musicPlaces = [...new Set(mediaPlayers.map((player) => nameOf(player.roomId) ?? player.name))].join(', ');
  const here = nameOf(satellite.roomId);
  const [defaultAccount, ...otherAccounts] = [...new Set(mediaPlayers.flatMap((player) => player.getCapabilityInstance('MEDIA_PLAYER').getAccounts()))];

  return [
    here === undefined ? "The speaker you're talking through isn't in a room." : `The speaker you're talking through is in the ${here}.`,
    `Rooms: ${rooms.map((room) => room.name).join(', ')}.`,
    `Lights: ${withRooms(lights)}.`,
    `Switches: ${withRooms(switches)}.`,
    ...televisions.map((tv) => {
      const channels = tv.getCapabilityInstance('TELEVISION').getAvailableSources().map(({ label }) => label);

      return `TV: ${withRooms([tv])}${channels.length === 0 ? '' : `, with channels ${channels.join(', ')}`}.`;
    }),
    `Ovens: ${withRooms(ovens)}.`,
    `Rooms with heating controls: ${roomsOf(thermostats)}.`,
    `Rooms with temperature sensors: ${roomsOf(sensors)}.`,
    `Places music can play: ${musicPlaces}.`,
    defaultAccount === undefined ? 'There are no Spotify accounts.' : `Spotify accounts: ${defaultAccount} (the default)${otherAccounts.map((name) => `, ${name}`).join('')}.`,
    `It's ${dayjs().format('dddd D MMMM YYYY, HH:mm')}.`,
  ].join('\n');
}
