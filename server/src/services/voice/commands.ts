import dayjs from '../../dayjs';
import logger from '../../logger';
import { Device, Log } from '../../models';
import type { CapabilityType } from '../../models/capabilities';
import { cancelAllTimers, describeTemperature, describeTimers, findDevices, FoundDevices, getSatelliteId, preheatOven, setBrightness, setHeating, setLights, setSwitches, setTimer } from './actions';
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

async function local(speech: string | Promise<string>): Promise<Answer> {
  return { speech: await speech, handledBy: 'local', outcome: 'answered' };
}

async function fallThroughToClaude(satellite: Device, text: string): Promise<Answer> {
  return { ...await askClaude(text, satellite), handledBy: 'claude', localFellThrough: true };
}

type DeviceAction = (found: FoundDevices) => Promise<string>;

// Tries each capability in order, and leaves the command to Claude if every one is missing a target.
async function localOrClaude(satellite: Device, text: string, targets: string[], actions: Partial<Record<CapabilityType, DeviceAction>>): Promise<Answer> {
  for (const [capability, act] of Object.entries(actions) as [CapabilityType, DeviceAction][]) {
    const found = await findDevices(satellite, capability, targets);

    if (found.missing.length === 0) {
      return local(act(found));
    }
  }

  return fallThroughToClaude(satellite, text);
}

// Each pattern also fits things that aren't in the house, like "turn the car's heating off", which are Claude's.
async function answer(satellite: Device, text: string, intent: Intent | null): Promise<Answer> {
  switch (intent?.type) {
    case 'on_off':
      return localOrClaude(satellite, text, intent.targets, {
        LIGHT: (found) => setLights(found, intent.isOn),
        SWITCH: (found) => setSwitches(found, intent.isOn),
      });

    case 'tv_on_off': {
      const tvs = await findDevices(satellite, 'TELEVISION', intent.targets);

      if (tvs.devices.length === 0) {
        return fallThroughToClaude(satellite, text);
      }

      return local(setSwitches(tvs, intent.isOn));
    }

    case 'brightness':
      return localOrClaude(satellite, text, intent.targets, { LIGHT: (found) => setBrightness(found, intent.level, false) });

    case 'temperature':
      return localOrClaude(satellite, text, intent.targets, { TEMPERATURE_SENSOR: describeTemperature });

    case 'set_heating':
      return localOrClaude(satellite, text, intent.targets, { THERMOSTAT: (found) => setHeating(found, intent.degrees, false) });

    case 'preheat':
      return localOrClaude(satellite, text, intent.targets, { OVEN: preheatOven });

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
      return { ...await askClaude(text, satellite), handledBy: 'claude', localFellThrough: false };
  }
}

export async function respondTo(satellite: Device, text: string): Promise<string> {
  const startedAt = dayjs();
  const intent = parseIntent(text);
  const context = { satellite: getSatelliteId(satellite), text, localIntent: intent?.type ?? null };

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
