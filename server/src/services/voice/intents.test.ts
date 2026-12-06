import { formatDuration, parseDuration, parseIntent, toAnnouncements } from './intents';

describe('parseIntent', () => {
  it.each([
    ['Turn the lights on.', { type: 'lights', isOn: true, target: null }],
    ['Turn off the lights please', { type: 'lights', isOn: false, target: null }],
    ['Lights off', { type: 'lights', isOn: false, target: null }],
    ['Turn off the playroom lights.', { type: 'lights', isOn: false, target: 'playroom' }],
    ['Switch on the lamp', { type: 'lights', isOn: true, target: 'lamp' }],
    ['Turn the hallway light off', { type: 'lights', isOn: false, target: 'hallway' }],
    ['Set a timer for 10 minutes.', { type: 'set_timer', seconds: 600, name: null }],
    ['Set a 5 minute timer', { type: 'set_timer', seconds: 300, name: null }],
    ['Set a pasta timer for 12 minutes', { type: 'set_timer', seconds: 720, name: 'pasta' }],
    ['Start a timer for an hour and a half', { type: 'set_timer', seconds: 5400, name: null }],
    ['Set a timer for half an hour', { type: 'set_timer', seconds: 1800, name: null }],
    ['Set a timer for 1 hour and 20 minutes', { type: 'set_timer', seconds: 4800, name: null }],
    ['Set a timer', { type: 'set_timer', seconds: null, name: null }],
    ['Cancel the timer', { type: 'cancel_timers' }],
    ['Stop all the timers', { type: 'cancel_timers' }],
    ['How long is left on the timer?', { type: 'timers_remaining' }],
    ["What's the weather like tomorrow?", { type: 'weather', day: 'tomorrow' }],
    ['What is the weather', { type: 'weather', day: 'today' }],
    ['Is it going to rain?', { type: 'weather', day: 'today' }],
    ["What's the time?", { type: 'time' }],
    ['What time is it', { type: 'time' }],
    ['What day is it today?', { type: 'date' }],
    ["What's the date", { type: 'date' }],
    ["I'm going out", { type: 'going_out', backIn: null, backAt: null }],
    ["We're going out for 2 hours", { type: 'going_out', backIn: 7200, backAt: null }],
    ["I'm going out until 5 pm", { type: 'going_out', backIn: null, backAt: { hour: 5, minute: 0, meridiem: 'pm' } }],
    ["I'm heading out, back at 6:30", { type: 'going_out', backIn: null, backAt: { hour: 6, minute: 30, meridiem: null } }],
    ['Preheat the car', { type: 'car_climate', action: 'preheat' }],
    ['Warm up the car please', { type: 'car_climate', action: 'preheat' }],
    ['Cool down the car', { type: 'car_climate', action: 'precool' }],
    ["Turn the car's heating off", { type: 'car_climate', action: 'stop' }],
    ['Stop the car climate', { type: 'car_climate', action: 'stop' }],
  ])('%s', (text, intent) => {
    expect(parseIntent(text)).toEqual(intent);
  });

  it.each([
    'Tell me a joke',
    'Play some relaxing jazz in the dining room',
  ])('%s is not understood', (text) => {
    expect(parseIntent(text)).toBeNull();
  });
});

describe('parseDuration', () => {
  it('reads number words', () => {
    expect(parseDuration('ten minutes')).toBe(600);
    expect(parseDuration('a minute and thirty seconds')).toBe(90);
  });

  it('returns null without a duration', () => {
    expect(parseDuration('pasta')).toBeNull();
  });
});

describe('formatDuration', () => {
  it.each([
    [45, '45 seconds'],
    [60, '1 minute'],
    [600, '10 minutes'],
    [3600, '1 hour'],
    [5430, '1 hour, 30 minutes and 30 seconds'],
    [0, '0 seconds'],
  ])('%d', (seconds, spoken) => {
    expect(formatDuration(seconds)).toBe(spoken);
  });
});

describe('toAnnouncements', () => {
  it('turns Alexa soundbank sounds into ours and keeps the text in order', () => {
    expect(toAnnouncements([
      '<audio src="soundbank://soundlibrary/alarms/back_up_beeps/back_up_beeps_09"/>',
      'The alarm is on.',
      'You must identify yourself',
      '<audio src="soundbank://soundlibrary/alarms/car_alarms/car_alarms_02"/>',
    ])).toEqual([
      { sound: 'beeps' },
      { text: 'The alarm is on. You must identify yourself' },
      { sound: 'siren' },
    ]);
  });

  it('drops sounds it has no equivalent for, and other tags', () => {
    expect(toAnnouncements(['<audio src="soundbank://soundlibrary/animals/dog"/>', 'Hello <break time="1s"/> there'])).toEqual([
      { text: 'Hello there' },
    ]);
  });
});
