import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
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
    state.set('alexa.refresh_token', 'xyz');

    expect(readFileSync(join(directory, 'tado.refresh_token'), 'utf8')).toBe('abc');
    expect(readFileSync(join(directory, 'alexa.refresh_token'), 'utf8')).toBe('xyz');
  });

  it('makes its files readable only by their owner', () => {
    const directory = join(tempDirectory(), 'state');

    new StateStore(directory).set('tado.refresh_token', 'abc');

    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(statSync(join(directory, 'tado.refresh_token')).mode & 0o777).toBe(0o600);
  });

  it('persists across instances', () => {
    const directory = tempDirectory();

    new StateStore(directory).set('alexa.refresh_token', 'xyz');

    expect(new StateStore(directory).get('alexa.refresh_token')).toBe('xyz');
  });

  it('deletes a key, and ignores deleting one that was never set', () => {
    const state = new StateStore(tempDirectory());

    state.set('tado.refresh_token', 'abc');
    state.delete('tado.refresh_token');
    state.delete('alexa.refresh_token');

    expect(state.get('tado.refresh_token')).toBeUndefined();
  });

  it('says whether a key has been set', () => {
    const state = new StateStore(tempDirectory());

    state.set('device-offline-alert.has-alerted.Device A', 'true');

    expect(state.has('device-offline-alert.has-alerted.Device A')).toBe(true);
    expect(state.has('device-offline-alert.has-alerted.Device B')).toBe(false);
  });

  it('getOrThrow names the missing key', () => {
    const state = new StateStore(tempDirectory());

    expect(() => state.getOrThrow('alexa.refresh_token')).toThrow('alexa.refresh_token has not been set');
  });

  it('escapes / and % in file names, keeping other characters readable', () => {
    const directory = tempDirectory();
    const state = new StateStore(directory);

    state.set('timer:light-off:Shed/Garage Light', 'a');
    state.set('timer:light-off:100% Light', 'b');
    state.set('timer:light-off:Literal %2F Light', 'c');

    expect(readdirSync(directory).sort()).toEqual([
      'timer:light-off:100%25 Light',
      'timer:light-off:Literal %252F Light',
      'timer:light-off:Shed%2FGarage Light'
    ]);

    expect(state.get('timer:light-off:Shed/Garage Light')).toBe('a');
    expect(state.get('timer:light-off:100% Light')).toBe('b');
    expect(state.get('timer:light-off:Literal %2F Light')).toBe('c');
  });

  it('lists the keys starting with a prefix', () => {
    const state = new StateStore(tempDirectory());

    state.set('timer:auto-relock:Lock/Gate A', '{}');
    state.set('timer:light-off:Light A', '{}');
    state.set('tado.refresh_token', 'abc');

    expect(state.keysStartingWith('timer:auto-relock:')).toEqual(['timer:auto-relock:Lock/Gate A']);
  });

  it('imports keys from a legacy file without overwriting ones already stored', () => {
    const directory = tempDirectory();
    const legacyFilePath = join(directory, 'state.json');
    const state = new StateStore(join(directory, 'state'));

    writeFileSync(legacyFilePath, JSON.stringify({ 'tado.refresh_token': 'old', 'alexa.refresh_token': 'xyz' }));
    state.set('tado.refresh_token', 'rotated');

    state.importMissingKeysFrom(legacyFilePath);

    expect(state.get('tado.refresh_token')).toBe('rotated');
    expect(state.get('alexa.refresh_token')).toBe('xyz');
  });

  it('ignores a legacy file that does not exist', () => {
    const directory = tempDirectory();
    const state = new StateStore(join(directory, 'state'));

    state.importMissingKeysFrom(join(directory, 'state.json'));

    expect(state.keysStartingWith('')).toEqual([]);
  });
});
