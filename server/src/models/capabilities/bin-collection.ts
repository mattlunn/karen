import { BinCollectionBaseInstance } from './capabilities.gen';
import config from '../../config';
import dayjs, { Dayjs } from '../../dayjs';
import { buildRruleString, isOccurrenceDay, getNextOccurrence } from '../../helpers/recurrence';

interface BinItemConfig {
  id: string;
  name: string;
  color: string;
  anchorDate: string;
  intervalWeeks: number;
}

interface Override {
  originalDate: string;
  newDate: string;
}

export interface BinScheduleData {
  rrule: string;
  until: string;
  exdates: string[];
  overrides: Override[];
}

export class BinCollectionInstance extends BinCollectionBaseInstance {
  #getBinItem(): BinItemConfig {
    const bin = config.bins.items.find(b => b.id === this.providerDevice.providerId);

    if (!bin) {
      throw new Error(`No bin config for providerId ${this.providerDevice.providerId}`);
    }

    return bin;
  }

  #getRelevantOverrides(): Override[] {
    const bin = this.#getBinItem();
    return config.bins.overrides.filter(o =>
      isOccurrenceDay(bin.anchorDate, bin.intervalWeeks, o.originalDate) && o.originalDate <= config.bins.until
    );
  }

  getColor(): string {
    return this.#getBinItem().color;
  }

  getScheduleData(): BinScheduleData {
    const bin = this.#getBinItem();
    const overrides = this.#getRelevantOverrides();

    return {
      rrule: buildRruleString(bin.anchorDate, bin.intervalWeeks, config.bins.until),
      until: config.bins.until,
      exdates: overrides.map(o => o.originalDate),
      overrides,
    };
  }

  getNextCollectionDate(after: Date = new Date()): { date: Date; isOverride: boolean } | null {
    const bin = this.#getBinItem();
    const afterDay = dayjs(after);
    const overrides = this.#getRelevantOverrides();

    // Find the next regular occurrence that hasn't been overridden
    const exdateSet = new Set(overrides.map(o => o.originalDate));
    let nextRegular: Dayjs | null = getNextOccurrence(bin.anchorDate, bin.intervalWeeks, afterDay);

    while (exdateSet.has(nextRegular.format('YYYY-MM-DD'))) {
      nextRegular = nextRegular.add(bin.intervalWeeks * 7, 'day');
    }

    if (nextRegular.isAfter(config.bins.until, 'day')) {
      nextRegular = null;
    }

    // Check if there's an override date that comes sooner
    const soonestOverride = overrides
      .map(o => dayjs(o.newDate))
      .filter(d => d.isSameOrAfter(afterDay, 'day'))
      .sort((a, b) => a.diff(b))[0];

    if (soonestOverride && (nextRegular === null || soonestOverride.isBefore(nextRegular, 'day'))) {
      return { date: soonestOverride.toDate(), isOverride: true };
    }

    if (nextRegular === null) {
      return null;
    }

    return { date: nextRegular.toDate(), isOverride: false };
  }

  getOverrideForOriginalDate(date: Date): string | null {
    const dateStr = dayjs(date).format('YYYY-MM-DD');
    const overrides = this.#getRelevantOverrides();
    const override = overrides.find(o => o.originalDate === dateStr);

    return override?.newDate ?? null;
  }

}
