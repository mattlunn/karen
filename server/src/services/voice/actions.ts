import dayjs, { Dayjs } from '../../dayjs';
import logger from '../../logger';
import { Device, Log, Room, Stay } from '../../models';
import { ElectricVehicleCapability } from '../../models/capabilities';
import { formatDuration, normalise } from './intents';
import { cancelTimers, runningTimers, startTimer } from './timers';

export async function findLights(satellite: Device, targets: string[]): Promise<{ lights: Device[]; missing: string[] }> {
  const [lights, rooms] = await Promise.all([Device.findByCapability('LIGHT'), Room.findAll()]);
  const chosen = new Set<Device>();
  const missing: string[] = [];

  if (targets.length === 0 && satellite.roomId !== null) {
    lights.filter((light) => light.roomId === satellite.roomId).forEach((light) => chosen.add(light));
  }

  for (const target of targets) {
    const room = rooms.find((candidate) => normalise(candidate.name) === normalise(target));
    const matches = lights.filter((light) => normalise(light.name) === normalise(target) || (room !== undefined && light.roomId === room.id));

    if (matches.length === 0) {
      missing.push(target);
    }

    matches.forEach((light) => chosen.add(light));
  }

  return { lights: [...chosen], missing };
}

export async function setLights(satellite: Device, isOn: boolean, targets: string[]): Promise<string> {
  const { lights, missing } = await findLights(satellite, targets);

  await Promise.all(lights.map((light) => light.getLightCapability().setIsOn(isOn)));

  if (lights.length === 0) {
    return targets.length === 0 ? "I couldn't find any lights in here." : `I couldn't find ${missing.join(' or ')}.`;
  }

  return missing.length === 0 ? 'OK.' : `OK, but I couldn't find ${missing.join(' or ')}.`;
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

export async function describeHome(satellite: Device): Promise<string> {
  const [lights, rooms] = await Promise.all([Device.findByCapability('LIGHT'), Room.findAll()]);
  const roomName = (roomId: number | null) => rooms.find((room) => room.id === roomId)?.name;
  const here = roomName(satellite.roomId);

  return [
    here === undefined ? "The speaker you're talking through isn't in a room." : `The speaker you're talking through is in the ${here}.`,
    `Rooms: ${rooms.map((room) => room.name).join(', ')}.`,
    `Lights: ${lights.map((light) => (roomName(light.roomId) === undefined ? light.name : `${light.name} (${roomName(light.roomId)})`)).join(', ')}.`,
    `It's ${dayjs().format('dddd D MMMM YYYY, HH:mm')}.`,
  ].join('\n');
}
