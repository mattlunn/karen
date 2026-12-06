import type { SoundName } from './sounds';

export type ClockTime = { hour: number; minute: number; meridiem: 'am' | 'pm' | null };

export type Intent =
  | { type: 'lights'; isOn: boolean; target: string | null }
  | { type: 'going_out'; backIn: number | null; backAt: ClockTime | null }
  | { type: 'car_climate'; action: 'preheat' | 'precool' | 'stop' }
  | { type: 'set_timer'; seconds: number | null; name: string | null }
  | { type: 'cancel_timers' }
  | { type: 'timers_remaining' }
  | { type: 'weather'; day: 'today' | 'tomorrow' }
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
    .replace(/[.,!?]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:please |can you |could you )+/, '')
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

function lightTarget(words: string): string | null {
  const target = words
    .replace(/^the /, '')
    .replace(/\s*\blights?$/, '')
    .trim();

  return target === '' ? null : target;
}

function parseLights(text: string): Intent | null {
  const onFirst = text.match(/^(?:turn|switch) (on|off) ?(.*)$/);

  if (onFirst) {
    return { type: 'lights', isOn: onFirst[1] === 'on', target: lightTarget(onFirst[2]) };
  }

  const onLast = text.match(/^(?:(?:turn|switch) )?(.*) (on|off)$/);

  if (onLast) {
    return { type: 'lights', isOn: onLast[2] === 'on', target: lightTarget(onLast[1]) };
  }

  return null;
}

function parseTimer(text: string): Intent | null {
  if (/^(?:cancel|stop|delete|clear)(?: the| my| all)?(?: the)? timers?$/.test(text)) {
    return { type: 'cancel_timers' };
  }

  if (/how (?:long|much time)(?: is| have i got)? left|how long on the timer/.test(text)) {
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

function parseClockTime(text: string): ClockTime | null {
  const time = text.match(/\b(\d{1,2})(?::(\d{2}))? ?(am|pm)?$/);

  if (!time) {
    return null;
  }

  return { hour: Number(time[1]), minute: Number(time[2] ?? 0), meridiem: (time[3] as 'am' | 'pm' | undefined) ?? null };
}

function parseGoingOut(text: string): Intent | null {
  const goingOut = text.match(/^(?:i'm|i am|we're|we are) (?:going out|heading out|off out)\b ?(.*)$/);

  if (!goingOut) {
    return null;
  }

  const [, rest] = goingOut;
  const until = rest.match(/(?:until|till|back (?:at|by)|home (?:at|by)) (.*)$/);

  return {
    type: 'going_out',
    backIn: until ? null : parseDuration(rest),
    backAt: until ? parseClockTime(until[1]) : null,
  };
}

function parseCarClimate(text: string): Intent | null {
  if (!/\bcar\b/.test(text)) {
    return null;
  }

  if (/\b(?:stop|turn off|switch off|cancel)\b|\boff$/.test(text)) {
    return { type: 'car_climate', action: 'stop' };
  }

  if (/\b(?:preheat|pre-heat|warm|heat|defrost)/.test(text)) {
    return { type: 'car_climate', action: 'preheat' };
  }

  if (/\b(?:precool|pre-cool|cool)/.test(text)) {
    return { type: 'car_climate', action: 'precool' };
  }

  return null;
}

export function parseIntent(spoken: string): Intent | null {
  const text = normalise(spoken);

  if (/\b(?:weather|forecast)\b|\b(?:is it|will it)(?: going to| gonna)? rain\b/.test(text)) {
    return { type: 'weather', day: /\btomorrow\b/.test(text) ? 'tomorrow' : 'today' };
  }

  if (/^what(?:'s| is) the time$|^what time is it$/.test(text)) {
    return { type: 'time' };
  }

  if (/^what(?:'s| is)(?: the)? date(?: today)?$|^what day is it(?: today)?$/.test(text)) {
    return { type: 'date' };
  }

  return parseCarClimate(text) ?? parseGoingOut(text) ?? parseTimer(text) ?? parseLights(text);
}

export type Announcement = { text: string } | { sound: SoundName };

// Alexa SSML from the automations: its soundbank sounds map onto ours, and any other tag is dropped.
function soundFor(segment: string): SoundName | null {
  const src = segment.match(/<audio src="([^"]*)"/)?.[1];

  if (src === undefined) {
    return null;
  }

  if (src.includes('car_alarm')) {
    return 'siren';
  }

  return src.includes('beeps') ? 'beeps' : null;
}

export function toAnnouncements(sound: string | string[]): Announcement[] {
  const announcements: Announcement[] = [];

  for (const segment of Array.isArray(sound) ? sound : [sound]) {
    const soundName = soundFor(segment);
    const text = segment.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const previous = announcements.at(-1);

    if (soundName !== null) {
      announcements.push({ sound: soundName });
    } else if (text !== '' && previous !== undefined && 'text' in previous) {
      previous.text = `${previous.text} ${text}`;
    } else if (text !== '') {
      announcements.push({ text });
    }
  }

  return announcements;
}
