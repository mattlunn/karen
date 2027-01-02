import { formatDuration, parseDuration, parseIntent } from './intents';

describe('parseIntent', () => {
  it.each([
    ['Turn the lights on.', { type: 'on_off', isOn: true, targets: [] }],
    ['Turn off the lights please', { type: 'on_off', isOn: false, targets: [] }],
    ['Lights off', { type: 'on_off', isOn: false, targets: [] }],
    ['Turn off the playroom lights.', { type: 'on_off', isOn: false, targets: ['playroom'] }],
    ['Switch on the lamp', { type: 'on_off', isOn: true, targets: ['lamp'] }],
    ['Turn the hallway light off', { type: 'on_off', isOn: false, targets: ['hallway'] }],
    ['Turn on the fireplace', { type: 'on_off', isOn: true, targets: ['fireplace'] }],
    ['Turn the television off', { type: 'tv_on_off', isOn: false, targets: [] }],
    ['TV on', { type: 'tv_on_off', isOn: true, targets: [] }],
    ['Turn off the playroom telly', { type: 'tv_on_off', isOn: false, targets: ['playroom'] }],
    ['Set the lights to 50%', { type: 'brightness', level: 50, targets: [] }],
    ['Dim the playroom lights to 20 percent.', { type: 'brightness', level: 20, targets: ['playroom'] }],
    ['Turn the lamp up to 80%', { type: 'brightness', level: 80, targets: ['lamp'] }],
    ["What's the temperature in here?", { type: 'temperature', targets: [] }],
    ['What is the temperature in the playroom?', { type: 'temperature', targets: ['playroom'] }],
    ['How warm is it inside?', { type: 'temperature', targets: [] }],
    ['Set the heating to 20 degrees.', { type: 'set_heating', degrees: 20, targets: [] }],
    ['Set the playroom heating to 19.5', { type: 'set_heating', degrees: 19.5, targets: ['playroom'] }],
    ['Turn the thermostat in the playroom up to 21', { type: 'set_heating', degrees: 21, targets: ['playroom'] }],
    ['Preheat the oven.', { type: 'preheat', targets: ['oven'] }],
    ['Pre-heat oven', { type: 'preheat', targets: ['oven'] }],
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
    ["How long's left on the timer?", { type: 'timers_remaining' }],
    ['Alexa, what time is it?', { type: 'time' }],
    ["What's the time?", { type: 'time' }],
    ['What time is it', { type: 'time' }],
    ['What day is it today?', { type: 'date' }],
    ["What's the date", { type: 'date' }],
  ])('%s', (text, intent) => {
    expect(parseIntent(text)).toEqual(intent);
  });

  it.each([
    'Tell me a joke',
    "What's the weather like tomorrow?",
    'Play some relaxing jazz in the dining room',
    "What's the temperature?",
    'Dim the lights',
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
