import { toNumberOrNull, smoothRuntimeMinutes } from './variables';

describe('toNumberOrNull', () => {
  it.each([
    [undefined, null],
    ['', null],
    ['abc', null],
    ['42', 42],
    ['12.5', 12.5]
  ])('reads %p as %p', (value, expected) => {
    expect(toNumberOrNull(value)).toBe(expected);
  });
});

describe('smoothRuntimeMinutes', () => {
  it.each([
    [null, 86, 86],
    [86, 80, 86],
    [86, 92, 86],
    [80, 92, 92],
    [90, 76, 76],
    [10, 9, 10],
    [10, 8, 8],
    [0, 3, 3]
  ])('with %p stored and %p reported, and a 15%% threshold, stores %p', (stored, reported, expected) => {
    expect(smoothRuntimeMinutes(stored, reported, 15)).toBe(expected);
  });
});
