import { getCurrentPowerWatts, toNumberOrNull } from './variables';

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

describe('getCurrentPowerWatts', () => {
  it('uses the real power when the UPS reports it', () => {
    expect(getCurrentPowerWatts({ 'ups.realpower': '93', 'ups.load': '20', 'ups.realpower.nominal': '700' })).toBe(93);
  });

  it('works it out from the load and nominal power otherwise', () => {
    expect(getCurrentPowerWatts({ 'ups.load': '20', 'ups.realpower.nominal': '700' })).toBe(140);
  });

  it('is unknown without either', () => {
    expect(getCurrentPowerWatts({ 'ups.load': '20' })).toBeNull();
  });
});
