import { toNumberOrNull } from './variables';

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
