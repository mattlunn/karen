import config from '../../config';
import dayjs, { Dayjs } from '../../dayjs';
import logger from '../../logger';
import { Device, Log, Room, Stay } from '../../models';
import type { Capability, ElectricVehicleCapability } from '../../models/capabilities';
import { controlQueue, MusicType, playMedia, searchMusic } from '../music-assistant';
import { formatDuration, normalise } from './intents';
import { cancelTimers, runningTimers, startTimer } from './timers';

// Tado's range for heating.
const MIN_HEATING = 5;
const MAX_HEATING = 25;

export async function findDevices(satellite: Device, capability: Capability, targets: string[]): Promise<{ devices: Device[]; missing: string[] }> {
  const [devices, rooms] = await Promise.all([Device.findByCapability(capability), Room.findAll()]);
  const chosen = new Set<Device>();
  const missing: string[] = [];

  if (targets.length === 0 && satellite.roomId !== null) {
    devices.filter((device) => device.roomId === satellite.roomId).forEach((device) => chosen.add(device));
  }

  for (const target of targets) {
    const room = rooms.find((candidate) => normalise(candidate.name) === normalise(target));
    const matches = devices.filter((device) => normalise(device.name) === normalise(target) || (room !== undefined && device.roomId === room.id));

    if (matches.length === 0) {
      missing.push(target);
    }

    matches.forEach((device) => chosen.add(device));
  }

  return { devices: [...chosen], missing };
}

function confirm(found: Device[], missing: string[], targets: string[], kind: string, done = 'OK.'): string {
  if (found.length === 0) {
    return targets.length === 0 ? `I couldn't find any ${kind} in here.` : `I couldn't find ${missing.join(' or ')}.`;
  }

  return missing.length === 0 ? done : `${done.slice(0, -1)}, but I couldn't find ${missing.join(' or ')}.`;
}

function spokenDegrees(degrees: number): string {
  return `${Math.round(degrees * 2) / 2} degrees`;
}

export async function setLights(satellite: Device, isOn: boolean, targets: string[]): Promise<string> {
  const { devices: lights, missing } = await findDevices(satellite, 'LIGHT', targets);

  await Promise.all(lights.map((light) => light.getLightCapability().setIsOn(isOn)));

  return confirm(lights, missing, targets, 'lights');
}

export async function setBrightness(satellite: Device, brightness: number, relative: boolean, targets: string[]): Promise<string> {
  const { devices: lights, missing } = await findDevices(satellite, 'LIGHT', targets);

  await Promise.all(lights.map(async (light) => {
    const capability = light.getLightCapability();
    const level = relative ? await capability.getBrightness() + brightness : brightness;

    await capability.setBrightness(Math.max(1, Math.min(100, Math.round(level))));
  }));

  return confirm(lights, missing, targets, 'lights');
}

export async function setSwitches(satellite: Device, isOn: boolean, targets: string[]): Promise<string> {
  const { devices: switches, missing } = await findDevices(satellite, 'SWITCH', targets);

  await Promise.all(switches.map((device) => device.getSwitchCapability().setIsOn(isOn)));

  return confirm(switches, missing, targets, 'switches');
}

async function describePlace(place: string, sensors: Device[]): Promise<string | null> {
  const thermostats = sensors.filter((sensor) => sensor.getCapabilities().includes('THERMOSTAT'));
  // A thermostat measures the room itself; other sensors can be in a corner of it, like an en-suite.
  const readings = await Promise.all((thermostats.length > 0 ? thermostats : sensors).map((sensor) => sensor.getTemperatureSensorCapability().getCurrentTemperatureEvent()));
  const temperatures = readings.filter((reading) => reading !== null).map((reading) => reading.value);

  if (temperatures.length === 0) {
    return null;
  }

  const average = temperatures.reduce((sum, temperature) => sum + temperature, 0) / temperatures.length;
  const heatingTargets = new Set(await Promise.all(thermostats.map((thermostat) => thermostat.getThermostatCapability().getTargetTemperature())));
  const sentence = `It's ${Math.round(average)} degrees ${inRoom(place)}`;

  if (heatingTargets.size !== 1) {
    return `${sentence}.`;
  }

  const [heatingTarget] = heatingTargets;

  return heatingTarget === 0 ? `${sentence}, and the heating's off.` : `${sentence}, and the heating's set to ${spokenDegrees(heatingTarget)}.`;
}

export async function describeTemperatures(satellite: Device, targets: string[]): Promise<string> {
  const [{ devices: sensors, missing }, rooms] = await Promise.all([findDevices(satellite, 'TEMPERATURE_SENSOR', targets), Room.findAll()]);
  const byPlace = new Map<string, Device[]>();

  for (const sensor of sensors) {
    const place = rooms.find((room) => room.id === sensor.roomId)?.name ?? sensor.name;

    byPlace.set(place, [...byPlace.get(place) ?? [], sensor]);
  }

  const sentences = (await Promise.all([...byPlace].map(([place, placeSensors]) => describePlace(place, placeSensors)))).filter((sentence) => sentence !== null);

  if (sensors.length > 0 && sentences.length === 0) {
    return "I don't have a temperature for there yet.";
  }

  return confirm(sensors, missing, targets, 'temperature sensors', sentences.join(' '));
}

export async function setHeating(satellite: Device, degrees: number, relative: boolean, targets: string[]): Promise<string> {
  const { devices: thermostats, missing } = await findDevices(satellite, 'THERMOSTAT', targets);
  const changes = await Promise.all(thermostats.map(async (thermostat) => {
    const capability = thermostat.getThermostatCapability();
    const target = relative ? await capability.getTargetTemperature() + degrees : degrees;

    return { capability, target: Math.round(target * 2) / 2 };
  }));

  if (changes.some(({ target }) => target < MIN_HEATING || target > MAX_HEATING)) {
    return `I can only set the heating between ${MIN_HEATING} and ${MAX_HEATING} degrees.`;
  }

  await Promise.all(changes.map(({ capability, target }) => capability.setTargetTemperatureUntilNextScheduledChange(target)));

  const setTo = new Set(changes.map(({ target }) => target));
  const done = setTo.size === 1 ? `Heating set to ${spokenDegrees([...setTo][0])} until the next scheduled change.` : 'OK.';

  return confirm(thermostats, missing, targets, 'heating controls', done);
}

export async function setTimer(satellite: Device, seconds: number, name: string | null): Promise<string> {
  await startTimer(satellite.providerId, seconds, name);

  if (name === null) {
    return `Timer set for ${formatDuration(seconds)}.`;
  }

  return `${name[0].toUpperCase()}${name.slice(1)} timer set for ${formatDuration(seconds)}.`;
}

export async function cancelAllTimers(satellite: Device): Promise<string> {
  const cancelled = await cancelTimers(satellite.providerId);

  return cancelled === 0 ? "There aren't any timers." : 'Cancelled.';
}

export function describeTimers(satellite: Device): string {
  const timers = runningTimers(satellite.providerId);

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

async function changeCarClimate(change: (ev: ElectricVehicleCapability) => Promise<void>, confirmation: string, failure: string): Promise<string> {
  const [car] = await Device.findByCapability('ELECTRIC_VEHICLE');

  if (car === undefined) {
    throw new Error('No electric vehicle device found');
  }

  // Not awaited: the car takes ~35s to act, longer than the proxy waits for a reply.
  change(car.getElectricVehicleCapability()).catch((error) => {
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

async function musicPlayer(satellite: Device, room: string | null): Promise<{ room: string; playerId: string } | string> {
  const target = room ?? await roomName(satellite.roomId);
  const player = config.music_assistant.players.find((candidate) => target !== undefined && normalise(candidate.room) === normalise(target));

  if (player === undefined) {
    return target === undefined ? "I don't know which room I'm in." : `There's nothing to play music on ${inRoom(target)}.`;
  }

  return { room: player.room, playerId: player.player_id };
}

export async function playMusic(satellite: Device, query: string, type: MusicType, account: string | null, room: string | null, signal?: AbortSignal): Promise<string> {
  const player = await musicPlayer(satellite, room);
  const spotify = account === null
    ? config.music_assistant.spotify_accounts[0]
    : config.music_assistant.spotify_accounts.find((candidate) => normalise(candidate.name) === normalise(account));

  if (typeof player === 'string') {
    return player;
  }

  if (spotify === undefined) {
    return `I don't know a Spotify account called ${account}.`;
  }

  const result = await searchMusic(spotify.provider, query, type, signal);

  if (result === null) {
    return `I couldn't find ${query}.`;
  }

  await playMedia(player.playerId, result.uri);

  const where = room === null ? '' : ` ${inRoom(player.room)}`;

  return result.artists.length === 0 ? `Playing ${result.name}${where}.` : `Playing ${result.name} by ${result.artists.join(' and ')}${where}.`;
}

export async function controlMusic(satellite: Device, action: 'pause' | 'resume' | 'stop' | 'next', room: string | null): Promise<string> {
  const player = await musicPlayer(satellite, room);

  if (typeof player === 'string') {
    return player;
  }

  await controlQueue(player.playerId, action);

  return 'OK.';
}

export async function describeHome(satellite: Device): Promise<string> {
  const [lights, switches, thermostats, sensors, rooms] = await Promise.all([
    Device.findByCapability('LIGHT'),
    Device.findByCapability('SWITCH'),
    Device.findByCapability('THERMOSTAT'),
    Device.findByCapability('TEMPERATURE_SENSOR'),
    Room.findAll(),
  ]);
  const nameOf = (roomId: number | null) => rooms.find((room) => room.id === roomId)?.name;
  const withRooms = (devices: Device[]) => devices.map((device) => (nameOf(device.roomId) === undefined ? device.name : `${device.name} (${nameOf(device.roomId)})`)).join(', ');
  const roomsOf = (devices: Device[]) => [...new Set(devices.map((device) => nameOf(device.roomId)).filter((room) => room !== undefined))].join(', ');
  const here = nameOf(satellite.roomId);
  const [defaultAccount, ...otherAccounts] = config.music_assistant.spotify_accounts.map((account) => account.name);

  return [
    here === undefined ? "The speaker you're talking through isn't in a room." : `The speaker you're talking through is in the ${here}.`,
    `Rooms: ${rooms.map((room) => room.name).join(', ')}.`,
    `Lights: ${withRooms(lights)}.`,
    `Switches: ${withRooms(switches)}.`,
    `Rooms with heating controls: ${roomsOf(thermostats)}.`,
    `Rooms with temperature sensors: ${roomsOf(sensors)}.`,
    `Rooms music can play in: ${config.music_assistant.players.map((player) => player.room).join(', ')}.`,
    `Spotify accounts: ${defaultAccount} (the default)${otherAccounts.map((name) => `, ${name}`).join('')}.`,
    `It's ${dayjs().format('dddd D MMMM YYYY, HH:mm')}.`,
  ].join('\n');
}
