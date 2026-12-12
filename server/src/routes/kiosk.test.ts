jest.mock('../config', () => ({}));
jest.mock('../models', () => ({}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: { onLightIsOnChanged: jest.fn(), onDoorbellRing: jest.fn() }
}));
jest.mock('../services/s3', () => ({}));
jest.mock('../services/immich', () => ({}));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));

import { hasNamedPerson, pickRandomPhoto, toKioskPhoto } from './kiosk';

describe('toKioskPhoto', () => {
  it('keeps the local wall-clock time, dropping the misleading Z suffix', () => {
    const photo = toKioskPhoto({ id: 'a', localDateTime: '2026-04-04T08:52:10.123Z' }, 'Holiday', []);

    expect(photo.takenAtLocal).toBe('2026-04-04T08:52:10');
  });

  it('lists the first names of the named people, sorted and without duplicates', () => {
    const photo = toKioskPhoto({
      id: 'a',
      localDateTime: '2026-04-04T08:52:10.000Z',
      people: [{ name: 'Zara Smith' }, { name: '' }, { name: 'Alex Smith' }, { name: 'Alex Jones' }]
    }, 'Holiday', []);

    expect(photo.people).toEqual(['Alex', 'Zara']);
  });

  it('leaves out the hidden people', () => {
    const photo = toKioskPhoto({
      id: 'a',
      localDateTime: '2026-04-04T08:52:10.000Z',
      people: [{ name: 'Zara Smith' }, { name: 'Alex Smith' }]
    }, 'Holiday', ['Alex Smith']);

    expect(photo.people).toEqual(['Zara']);
  });

  it('treats a blank description as no description', () => {
    const photo = toKioskPhoto({
      id: 'a',
      localDateTime: '2026-04-04T08:52:10.000Z',
      exifInfo: { city: 'Springfield', state: null, country: null, description: '' }
    }, 'Holiday', []);

    expect(photo.description).toBeNull();
  });

  it.each([
    ['Springfield', 'Exampleshire', 'Examplestan', 'Springfield, Exampleshire, Examplestan'],
    ['Springfield', 'Springfield', 'Examplestan', 'Springfield, Examplestan'],
    ['Springfield', null, 'Springfield', 'Springfield'],
    [null, null, 'Examplestan', 'Examplestan'],
    [null, null, null, null]
  ])('describes %s / %s / %s as %s', (city, state, country, place) => {
    const photo = toKioskPhoto({
      id: 'a',
      localDateTime: '2026-04-04T08:52:10.000Z',
      exifInfo: { city, state, country, description: null }
    }, 'Holiday', []);

    expect(photo.place).toBe(place);
  });

  it('copes with an asset that has no people or EXIF data', () => {
    const photo = toKioskPhoto({ id: 'a', localDateTime: '2026-04-04T08:52:10.000Z', exifInfo: null }, 'Holiday', []);

    expect(photo).toEqual({ id: 'a', takenAtLocal: '2026-04-04T08:52:10', people: [], place: null, description: null, albumName: 'Holiday' });
  });
});

describe('hasNamedPerson', () => {
  it('is true when anyone in the photo has a name', () => {
    expect(hasNamedPerson({ id: 'a', localDateTime: '2026-04-04T08:52:10.000Z', people: [{ name: '' }, { name: 'Alex Smith' }] })).toBe(true);
  });

  it('is false for unnamed faces, or no people at all', () => {
    expect(hasNamedPerson({ id: 'a', localDateTime: '2026-04-04T08:52:10.000Z', people: [{ name: '' }] })).toBe(false);
    expect(hasNamedPerson({ id: 'a', localDateTime: '2026-04-04T08:52:10.000Z' })).toBe(false);
  });
});

describe('pickRandomPhoto', () => {
  const photo = (id: string) => ({ id, takenAtLocal: '2026-04-04T08:52:10', people: [], place: null, description: null, albumName: 'Holiday' });
  const pools = { withPeople: [photo('person-1'), photo('person-2')], withoutPeople: [photo('scenery-1'), photo('scenery-2')] };
  const sequence = (...values: number[]) => () => values.shift()!;

  it('picks from the photos without people when the first roll is under the percentage', () => {
    expect(pickRandomPhoto(pools, 20, sequence(0.19, 0.6))?.id).toBe('scenery-2');
  });

  it('picks from the photos with people otherwise', () => {
    expect(pickRandomPhoto(pools, 20, sequence(0.2, 0))?.id).toBe('person-1');
  });

  it('falls back to whichever pool has photos', () => {
    expect(pickRandomPhoto({ withPeople: [], withoutPeople: [photo('scenery-1')] }, 0, Math.random)?.id).toBe('scenery-1');
    expect(pickRandomPhoto({ withPeople: [photo('person-1')], withoutPeople: [] }, 100, Math.random)?.id).toBe('person-1');
  });

  it('returns null when there are no photos at all', () => {
    expect(pickRandomPhoto({ withPeople: [], withoutPeople: [] }, 20)).toBeNull();
  });
});
