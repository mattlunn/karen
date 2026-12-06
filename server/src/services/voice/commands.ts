import dayjs from '../../dayjs';
import type { Device } from '../../models';
import { cancelAllTimers, describeTimers, findLights, setLights, setTimer } from './actions';
import { askClaude } from './claude';
import { parseIntent } from './intents';

export async function respondTo(satellite: Device, text: string): Promise<string> {
  const intent = parseIntent(text);

  switch (intent?.type) {
    case 'lights': {
      const targets = intent.target === null ? [] : [intent.target];

      // "Turn the car's heating off" also fits the lights pattern; anything that isn't a light or room is Claude's.
      if ((await findLights(satellite, targets)).missing.length > 0) {
        return askClaude(text, satellite);
      }

      return setLights(satellite, intent.isOn, targets);
    }

    case 'set_timer':
      return intent.seconds === null ? 'How long should the timer be?' : setTimer(satellite, intent.seconds, intent.name);

    case 'cancel_timers':
      return cancelAllTimers(satellite);

    case 'timers_remaining':
      return describeTimers(satellite);

    case 'time':
      return `It's ${dayjs().format('h:mm a')}.`;

    case 'date':
      return `It's ${dayjs().format('dddd D MMMM')}.`;

    default:
      return askClaude(text, satellite);
  }
}
