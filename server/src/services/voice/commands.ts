import dayjs from '../../dayjs';
import logger from '../../logger';
import { Device, Log } from '../../models';
import type { Capability } from '../../models/capabilities';
import { cancelAllTimers, describeTemperatures, describeTimers, findDevices, setBrightness, setHeating, setLights, setSwitches, setTimer } from './actions';
import { askClaude } from './claude';
import { Intent, parseIntent } from './intents';

interface Answer {
  speech: string;
  handledBy: 'local' | 'claude';
  localFellThrough?: boolean;
  tools?: string[];
  spokenDirectly?: boolean;
  outcome: 'answered' | 'too_slow' | 'refused';
}

async function claude(satellite: Device, text: string, localFellThrough: boolean): Promise<Answer> {
  return { ...await askClaude(text, satellite), handledBy: 'claude', localFellThrough };
}

async function local(speech: string | Promise<string>): Promise<Answer> {
  return { speech: await speech, handledBy: 'local', outcome: 'answered' };
}

function targetsOf(target: string | null): string[] {
  return target === null ? [] : [target];
}

async function canFind(satellite: Device, capability: Capability, targets: string[]): Promise<boolean> {
  return (await findDevices(satellite, capability, targets)).missing.length === 0;
}

// Each pattern also fits things that aren't in the house, like "turn the car's heating off", which are Claude's.
async function answer(satellite: Device, text: string, intent: Intent | null): Promise<Answer> {
  switch (intent?.type) {
    case 'on_off': {
      const targets = targetsOf(intent.target);

      if (await canFind(satellite, 'LIGHT', targets)) {
        return local(setLights(satellite, intent.isOn, targets));
      }

      if (targets.length > 0 && await canFind(satellite, 'SWITCH', targets)) {
        return local(setSwitches(satellite, intent.isOn, targets));
      }

      return claude(satellite, text, true);
    }

    case 'brightness': {
      const targets = targetsOf(intent.target);

      return await canFind(satellite, 'LIGHT', targets) ? local(setBrightness(satellite, intent.level, false, targets)) : claude(satellite, text, true);
    }

    case 'temperature': {
      const rooms = targetsOf(intent.room);

      return await canFind(satellite, 'TEMPERATURE_SENSOR', rooms) ? local(describeTemperatures(satellite, rooms)) : claude(satellite, text, true);
    }

    case 'set_heating': {
      const rooms = targetsOf(intent.room);

      return await canFind(satellite, 'THERMOSTAT', rooms) ? local(setHeating(satellite, intent.degrees, false, rooms)) : claude(satellite, text, true);
    }

    case 'set_timer':
      return local(intent.seconds === null ? 'How long should the timer be?' : setTimer(satellite, intent.seconds, intent.name));

    case 'cancel_timers':
      return local(cancelAllTimers(satellite));

    case 'timers_remaining':
      return local(describeTimers(satellite));

    case 'time':
      return local(`It's ${dayjs().format('h:mm a')}.`);

    case 'date':
      return local(`It's ${dayjs().format('dddd D MMMM')}.`);

    default:
      return claude(satellite, text, false);
  }
}

export async function respondTo(satellite: Device, text: string): Promise<string> {
  const startedAt = dayjs();
  const intent = parseIntent(text);
  const context = { satellite: satellite.providerId, text, localIntent: intent?.type ?? null };

  try {
    const { speech, ...details } = await answer(satellite, text, intent);

    logger.info({ ...context, ...details, durationMs: dayjs().diff(startedAt) }, 'voice command');
    addToTimeline(satellite, `"${text}" → "${speech}"`);

    return speech;
  } catch (error) {
    logger.info({ ...context, outcome: 'error', durationMs: dayjs().diff(startedAt) }, 'voice command');
    addToTimeline(satellite, `"${text}" → failed`);

    throw error;
  }
}

function addToTimeline(satellite: Device, message: string): void {
  Log.notify({ severity: 'info', message, devices: [satellite] }).catch((error) => logger.error(error));
}
