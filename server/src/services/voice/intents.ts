export type Intent =
  | { type: 'on_off'; isOn: boolean; targets: string[] }
  | { type: 'tv_on_off'; isOn: boolean; targets: string[] }
  | { type: 'brightness'; level: number; targets: string[] }
  | { type: 'temperature'; targets: string[] }
  | { type: 'set_heating'; degrees: number; targets: string[] }
  | { type: 'preheat'; targets: string[] }
  | { type: 'set_timer'; seconds: number | null; name: string | null }
  | { type: 'cancel_timers' }
  | { type: 'timers_remaining' }
  | { type: 'time' }
  | { type: 'date' };

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, fifty: 50,
  sixty: 60, ninety: 90,
};

const UNIT_SECONDS: Record<string, number> = {
  hour: 3600, hr: 3600, minute: 60, min: 60, second: 1, sec: 1,
};

const DURATION = new RegExp(
  `\\b(\\d+|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join('|')}) (hour|hr|minute|min|second|sec)s?( and a half)?\\b`,
  'g'
);

export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[,!?]|\.(?!\d)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:alexa |please |can you |could you )+/, '')
    .replace(/ please$/, '');
}

function withoutDurations(text: string): string {
  return text
    .replace(DURATION, ' ')
    .replace(/\bhalf an? hour\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseDuration(text: string): number | null {
  const halfHours = text.match(/\bhalf an? hour\b/g) ?? [];
  let seconds = halfHours.length * 1800;

  for (const [, amount, unit, andAHalf] of text.replace(/\bhalf an? hour\b/g, ' ').matchAll(DURATION)) {
    const unitSeconds = UNIT_SECONDS[unit];

    seconds += (NUMBER_WORDS[amount] ?? Number(amount)) * unitSeconds;

    if (andAHalf) {
      seconds += unitSeconds / 2;
    }
  }

  return seconds > 0 ? seconds : null;
}

export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.round(totalSeconds % 60);
  const parts = [
    [hours, 'hour'],
    [minutes, 'minute'],
    [seconds, 'second'],
  ] as const;
  const spoken = parts
    .filter(([amount]) => amount > 0)
    .map(([amount, unit]) => `${amount} ${unit}${amount === 1 ? '' : 's'}`);

  if (spoken.length === 0) {
    return '0 seconds';
  }

  return spoken.length === 1 ? spoken[0] : `${spoken.slice(0, -1).join(', ')} and ${spoken.at(-1)}`;
}

function deviceTargets(words: string): string[] {
  const target = words
    .replace(/^the /, '')
    .replace(/\s*\blights?$/, '')
    .trim();

  return target === '' ? [] : [target];
}

function onOffIntent(isOn: boolean, words: string): Intent {
  const tv = words.match(/^(?:the )?(?:(.+) )?(?:tv|telly|television)$/);

  if (tv === null) {
    return { type: 'on_off', isOn, targets: deviceTargets(words) };
  }

  return { type: 'tv_on_off', isOn, targets: deviceTargets(tv[1] ?? '') };
}

function parseOnOff(text: string): Intent | null {
  const onFirst = text.match(/^(?:turn|switch) (on|off) ?(.*)$/);

  if (onFirst) {
    return onOffIntent(onFirst[1] === 'on', onFirst[2]);
  }

  const onLast = text.match(/^(?:(?:turn|switch) )?(.*) (on|off)$/);

  if (onLast) {
    return onOffIntent(onLast[2] === 'on', onLast[1]);
  }

  return null;
}

function parseBrightness(text: string): Intent | null {
  const brightness = text.match(/^(?:set|dim|turn|put) (.*?)(?: up| down)? (?:to|at) (\d+)(?: ?%| percent)$/);

  return brightness === null ? null : { type: 'brightness', level: Number(brightness[2]), targets: deviceTargets(brightness[1]) };
}

function parseHeating(text: string): Intent | null {
  const temperature = text.match(/^(?:what(?:'s| is) the temperature|how (?:warm|hot|cold) is it) (?:in here|inside|in (?:the )?(.+))$/);

  if (temperature) {
    return { type: 'temperature', targets: temperature[1] === undefined ? [] : [temperature[1]] };
  }

  const heating = text.match(/^(?:set|turn|put) (?:the )?(?:(.+?) )?(?:heating|thermostat|temperature)(?: in (?:the )?(.+?))?(?: up| down)? to (\d+(?:\.5)?)(?: degrees)?$/);

  if (heating === null) {
    return null;
  }

  const room = heating[1] ?? heating[2];

  return { type: 'set_heating', degrees: Number(heating[3]), targets: room === undefined ? [] : [room] };
}

function parseTimer(text: string): Intent | null {
  if (/^(?:cancel|stop|delete|clear)(?: the| my| all)?(?: the)? timers?$/.test(text)) {
    return { type: 'cancel_timers' };
  }

  if (/how (?:long|much time)(?:'s| is| have i got)? left|how long on the timer/.test(text)) {
    return { type: 'timers_remaining' };
  }

  const set = text.match(/^(?:set|start)(?: me)?(?: an?)? ?(.*?) ?timers?(?: for (.*))?$/);

  if (!set) {
    return null;
  }

  const [, before, after = ''] = set;
  const name = withoutDurations(before).replace(/^(?:an?|the)\b ?/, '');

  return {
    type: 'set_timer',
    seconds: parseDuration(`${before} ${after}`),
    name: name === '' ? null : name,
  };
}

export function parseIntent(spoken: string): Intent | null {
  const text = normalise(spoken);

  if (/^what(?:'s| is) the time$|^what time is it$/.test(text)) {
    return { type: 'time' };
  }

  if (/^what(?:'s| is)(?: the)? date(?: today)?$|^what day is it(?: today)?$/.test(text)) {
    return { type: 'date' };
  }

  const preheat = text.match(/^pre-?heat (?:the )?(.+)$/);

  if (preheat) {
    return { type: 'preheat', targets: [preheat[1]] };
  }

  return parseTimer(text) ?? parseBrightness(text) ?? parseHeating(text) ?? parseOnOff(text);
}
