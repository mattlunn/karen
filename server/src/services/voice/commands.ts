import config from '../../config';
import dayjs, { Dayjs } from '../../dayjs';
import logger from '../../logger';
import { Device, Log, Room, Stay } from '../../models';
import { ElectricVehicleCapability } from '../../models/capabilities';
import { ClockTime, formatDuration, normalise, parseIntent } from './intents';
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

function nextOccurrence({ hour, minute, meridiem }: ClockTime): Dayjs {
  const now = dayjs();
  let hour24 = hour;

  if (meridiem === 'am') {
    hour24 = hour % 12;
  } else if (meridiem === 'pm') {
    hour24 = (hour % 12) + 12;
  }

  let time = now.startOf('day').hour(hour24).minute(minute);

  while (time.isBefore(now)) {
    // Without am or pm, "back at 6" means whichever 6 o'clock comes next.
    time = meridiem === null && hour <= 12 ? time.add(12, 'hour') : time.add(1, 'day');
  }

  return time;
}

async function goingOut(backIn: number | null, backAt: ClockTime | null): Promise<string> {
  let eta: Dayjs | null = null;

  if (backIn !== null) {
    eta = dayjs().add(backIn, 'second');
  } else if (backAt !== null) {
    eta = nextOccurrence(backAt);
  }

  const stay = new Stay();

  stay.eta = eta?.toDate() ?? null;
  await stay.save();

  return eta === null ? 'OK, see you later.' : `OK, see you at ${eta.format('h:mm a')}.`;
}

async function changeCarClimate(change: (ev: ElectricVehicleCapability) => Promise<void>, confirmation: string, failure: string): Promise<string> {
  const [car] = await Device.findByCapability('ELECTRIC_VEHICLE');

  if (car === undefined) {
    return "I couldn't find the car.";
  }

  // Not awaited: the car takes ~35s to act, longer than the proxy waits for a reply.
  change(car.getElectricVehicleCapability()).catch((error) => {
    logger.error(error);

    return Log.notify({ severity: 'warning', devices: [car], message: failure });
  });

  return confirmation;
}

function carClimate(action: 'preheat' | 'precool' | 'stop'): Promise<string> {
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

export async function respondTo(satellite: Device, text: string): Promise<string> {
  const intent = parseIntent(text);

  switch (intent?.type) {
    case 'lights':
      return setLights(satellite, intent.isOn, intent.target);

    case 'going_out':
      return goingOut(intent.backIn, intent.backAt);

    case 'car_climate':
      return carClimate(intent.action);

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
