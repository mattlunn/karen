import config from '../../config';
import dayjs from '../../dayjs';
import { Device, Room } from '../../models';
import { formatDuration, normalise, parseIntent } from './intents';
import { cancelTimers, runningTimers, startTimer } from './timers';
import { describeForecast, fetchForecast } from './weather';

async function findLights(satellite: Device, target: string | null): Promise<Device[]> {
  const lights = await Device.findByCapability('LIGHT');

  if (target === null) {
    return lights.filter((light) => light.roomId !== null && light.roomId === satellite.roomId);
  }

  const byName = lights.filter((light) => normalise(light.name) === target);

  if (byName.length > 0) {
    return byName;
  }

  const room = (await Room.findAll()).find((candidate) => normalise(candidate.name) === target);

  return room === undefined ? [] : lights.filter((light) => light.roomId === room.id);
}

async function setLights(satellite: Device, isOn: boolean, target: string | null): Promise<string> {
  const lights = await findLights(satellite, target);

  if (lights.length === 0) {
    return target === null ? "I couldn't find any lights in here." : `I couldn't find ${target}.`;
  }

  await Promise.all(lights.map((light) => light.getLightCapability().setIsOn(isOn)));

  return 'OK.';
}

function describeTimers(satelliteId: string): string {
  const timers = runningTimers(satelliteId);

  if (timers.length === 0) {
    return "There aren't any timers.";
  }

  return timers
    .map(({ name, secondsLeft }) => `${formatDuration(secondsLeft)} left${name === null ? '' : ` on ${name}`}`)
    .join(', ') + '.';
}

export async function respondTo(satellite: Device, text: string): Promise<string> {
  const intent = parseIntent(text);

  switch (intent?.type) {
    case 'lights':
      return setLights(satellite, intent.isOn, intent.target);

    case 'set_timer':
      if (intent.seconds === null) {
        return 'How long should the timer be?';
      }

      await startTimer(satellite.providerId, intent.seconds, intent.name);

      if (intent.name === null) {
        return `Timer set for ${formatDuration(intent.seconds)}.`;
      }

      return `${intent.name[0].toUpperCase()}${intent.name.slice(1)} timer set for ${formatDuration(intent.seconds)}.`;

    case 'cancel_timers': {
      const cancelled = await cancelTimers(satellite.providerId);

      return cancelled === 0 ? "There aren't any timers." : 'Cancelled.';
    }

    case 'timers_remaining':
      return describeTimers(satellite.providerId);

    case 'weather':
      return describeForecast(await fetchForecast(config.location.latitude, config.location.longitude), intent.day);

    case 'time':
      return `It's ${dayjs().format('h:mm a')}.`;

    case 'date':
      return `It's ${dayjs().format('dddd D MMMM')}.`;

    default:
      return "Sorry, I didn't catch that.";
  }
}
