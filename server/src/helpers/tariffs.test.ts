import { findCurrentTariffStart, toTariffPeriods } from './tariffs';

jest.mock('../config', () => ({ __esModule: true, default: {} }));

const FIRST = { base_url: 'https://first.example', tariff_code: 'E-1R-FIRST-A', starts_on: '2026-02-01' };
const SECOND = { base_url: 'https://second.example', tariff_code: 'E-1R-SECOND-A', starts_on: '2026-07-01' };

describe('toTariffPeriods', () => {
  it('ends each tariff where the next starts, at midnight in London', () => {
    expect(toTariffPeriods([FIRST, SECOND])).toEqual([
      { baseUrl: FIRST.base_url, tariffCode: FIRST.tariff_code, start: new Date('2026-02-01T00:00:00Z'), end: new Date('2026-06-30T23:00:00Z') },
      { baseUrl: SECOND.base_url, tariffCode: SECOND.tariff_code, start: new Date('2026-06-30T23:00:00Z'), end: null },
    ]);
  });

  it('rejects tariffs listed out of order', () => {
    expect(() => toTariffPeriods([SECOND, FIRST])).toThrow('starts_on order');
  });
});

describe('findCurrentTariffStart', () => {
  const periods = toTariffPeriods([FIRST, SECOND]);

  it.each([
    ['just before a switch', '2026-06-30T22:59:59Z', '2026-02-01T00:00:00Z'],
    ['at the moment of a switch', '2026-06-30T23:00:00Z', '2026-06-30T23:00:00Z'],
  ])('finds the tariff in force %s', (_, now, expected) => {
    expect(findCurrentTariffStart(periods, new Date(now))).toEqual(new Date(expected));
  });

  it('throws before the first tariff starts', () => {
    expect(() => findCurrentTariffStart(periods, new Date('2026-01-01T00:00:00Z'))).toThrow('has started yet');
  });
});
