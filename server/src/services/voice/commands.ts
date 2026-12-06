import dayjs from '../../dayjs';
import logger from '../../logger';
import { Device, Log } from '../../models';
import { cancelAllTimers, describeTimers, findLights, setLights, setTimer } from './actions';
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

async function answer(satellite: Device, text: string, intent: Intent | null): Promise<Answer> {
  switch (intent?.type) {
    case 'lights': {
      const targets = intent.target === null ? [] : [intent.target];

      // "Turn the car's heating off" also fits the lights pattern; anything that isn't a light or room is Claude's.
      if ((await findLights(satellite, targets)).missing.length > 0) {
        return claude(satellite, text, true);
      }

      return local(setLights(satellite, intent.isOn, targets));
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
