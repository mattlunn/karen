import config, { type TariffConfig } from '../config';
import dayjs from '../dayjs';

export interface TariffPeriod {
  baseUrl: string;
  tariffCode: string;
  start: Date;
  end: Date | null; // null for the last tariff listed
}

export function toTariffPeriods(tariffs: readonly TariffConfig[]): TariffPeriod[] {
  const starts = tariffs.map(({ starts_on }) => dayjs.tz(`${starts_on} 00:00`, 'Europe/London').toDate());

  if (starts.some((start, i) => i > 0 && start <= starts[i - 1])) {
    throw new Error('kraken.tariffs must be in starts_on order');
  }

  return tariffs.map(({ base_url, tariff_code }, i) => ({
    baseUrl: base_url,
    tariffCode: tariff_code,
    start: starts[i],
    end: starts[i + 1] ?? null,
  }));
}

export function getTariffPeriods(): TariffPeriod[] {
  return toTariffPeriods(config.kraken.tariffs);
}

export function findCurrentTariffStart(periods: TariffPeriod[], now: Date): Date {
  const current = periods.findLast(({ start }) => start <= now);

  if (current === undefined) {
    throw new Error('No tariff in kraken.tariffs has started yet');
  }

  return current.start;
}

// Averaging across tariffs would blend unrelated rate structures, so per-device
// unit prices and totals only cover the tariff the house is on now.
export function getCurrentTariffStart(): Date {
  return findCurrentTariffStart(getTariffPeriods(), new Date());
}
