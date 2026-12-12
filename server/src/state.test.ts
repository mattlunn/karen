import { mkdtempSync, readdirSync, readFileSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { StateStore } from './state';

function tempDirectory() {
  return mkdtempSync(join(tmpdir(), 'karen-state-'));
}

describe('StateStore', () => {
  it('starts empty when there is no directory yet', () => {
    const state = new StateStore(join(tempDirectory(), 'state'));

    expect(state.get('tado.refresh_token')).toBeUndefined();
    expect(state.keysStartingWith('')).toEqual([]);
  });

  it('stores each key in its own file', () => {
    const directory = tempDirectory();
    const state = new StateStore(directory);

    state.set('tado.refresh_token', 'abc');
    state.set('homeconnect.refresh_token', 'xyz');

    expect(readFileSync(join(directory, 'tado.refresh_token'), 'utf8')).toBe('"abc"');
    expect(readFileSync(join(directory, 'homeconnect.refresh_token'), 'utf8')).toBe('"xyz"');
  });

  it('makes its files readable only by their owner', () => {
    const directory = join(tempDirectory(), 'state');

    new StateStore(directory).set('tado.refresh_token', 'abc');

    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(statSync(join(directory, 'tado.refresh_token')).mode & 0o777).toBe(0o600);
  });

  it('persists across instances', () => {
    const directory = tempDirectory();

    new StateStore(directory).set('homeconnect.refresh_token', 'xyz');

    expect(new StateStore(directory).get('homeconnect.refresh_token')).toBe('xyz');
  });

  it('deletes a key, and ignores deleting one that was never set', () => {
    const state = new StateStore(tempDirectory());

    state.set('tado.refresh_token', 'abc');
    state.delete('tado.refresh_token');
    state.delete('homeconnect.refresh_token');

    expect(state.get('tado.refresh_token')).toBeUndefined();
  });

  it('stores any JSON value', () => {
    const directory = tempDirectory();

    new StateStore(directory).set('flag', true);
    new StateStore(directory).set('timer', { fireAt: '2026-12-12T08:00:00.000Z', payload: [1, null] });

    expect(new StateStore(directory).get('flag')).toBe(true);
    expect(new StateStore(directory).get('timer')).toEqual({ fireAt: '2026-12-12T08:00:00.000Z', payload: [1, null] });
  });

  it('getOrThrow names the missing key', () => {
    const state = new StateStore(tempDirectory());

    expect(() => state.getOrThrow('homeconnect.refresh_token')).toThrow('homeconnect.refresh_token has not been set');
  });

  it('escapes / and % in file names, keeping other characters readable', () => {
    const directory = tempDirectory();
    const state = new StateStore(directory);

    state.set('timer.light-off.Shed/Garage Light', 'a');
    state.set('timer.light-off.100% Light', 'b');
    state.set('timer.light-off.Literal %2F Light', 'c');

    expect(readdirSync(directory).sort()).toEqual([
      'timer.light-off.100%25 Light',
      'timer.light-off.Literal %252F Light',
      'timer.light-off.Shed%2FGarage Light'
    ]);

    expect(state.get('timer.light-off.Shed/Garage Light')).toBe('a');
    expect(state.get('timer.light-off.100% Light')).toBe('b');
    expect(state.get('timer.light-off.Literal %2F Light')).toBe('c');
  });

  it('lists the keys starting with a prefix', () => {
    const state = new StateStore(tempDirectory());

    state.set('timer.auto-relock.Lock/Gate A', '{}');
    state.set('timer.light-off.Light A', '{}');
    state.set('tado.refresh_token', 'abc');

    expect(state.keysStartingWith('timer.auto-relock.')).toEqual(['timer.auto-relock.Lock/Gate A']);
  });
});
