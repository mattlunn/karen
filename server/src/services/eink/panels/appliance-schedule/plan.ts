import dayjs from '../../../../dayjs';
import { PriceSlot, startOfSlot } from '../../../../helpers/prices';

export interface ApplianceProfile {
  id: string;
  label: string;
  // For a composed profile (e.g. wash then dry), the whole sequence, not just the settable leg.
  fullElapsedDuration: number;
  // The settable leg's own duration - its dial has no idea what runs after it.
  dialCycleMinutes: number;
  powerProfileKwh: number[];
  delayMinHours: number;
  delayMaxHours: number;
}

const EQUALLY_CHEAP_TOLERANCE_PENCE = 1;
const BAND_DEVIATION_FROM_BASELINE = 0.25;

export type PriceBand = 'cheap' | 'standard' | 'peak';

export interface PriceWindow {
  start: Date;
  end: Date;
  band: PriceBand;
}

export interface DelayOption {
  // 0 means start now, without a delay.
  dialHours: number;
  start: Date;
  end: Date;
  costPence: number;
}

export interface CheapWindowPlan {
  window: PriceWindow;
  equallyCheapOptions: DelayOption[];
  pctVsBaseline: number;
}

export interface PeakWindowPlan {
  window: PriceWindow;
  avoidDialHours: number[];
}

export interface RowPlan {
  nowPctVsBaseline: number;
  cheap: CheapWindowPlan[];
  peak: PeakWindowPlan[];
}

function bandOf(pence: number, baselinePencePerKwh: number): PriceBand {
  if (pence <= baselinePencePerKwh * (1 - BAND_DEVIATION_FROM_BASELINE)) {
    return 'cheap';
  }

  if (pence >= baselinePencePerKwh * (1 + BAND_DEVIATION_FROM_BASELINE)) {
    return 'peak';
  }

  return 'standard';
}

// A cheap window straddling the end of the view is kept whole rather than cut short.
export function priceWindows(slots: PriceSlot[], now: Date, viewHours: number, baselinePencePerKwh: number): PriceWindow[] {
  const viewEnd = dayjs(now).add(viewHours, 'hour').toDate();
  const windows: PriceWindow[] = [];
  const pool = slots
    .filter(s => s.end > now)
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  for (const slot of pool) {
    const band = bandOf(slot.pence, baselinePencePerKwh);
    const last = windows.at(-1);

    if (last && last.band === band && last.end.getTime() === slot.start.getTime()) {
      last.end = slot.end;
      continue;
    }

    if (slot.start >= viewEnd) {
      break;
    }

    windows.push({ start: slot.start < now ? now : slot.start, end: slot.end, band });
  }

  const last = windows.at(-1);

  if (last && last.band !== 'cheap' && last.end > viewEnd) {
    last.end = viewEnd;
  }

  return windows;
}

// Sums profile.powerProfileKwh against pool from startIndex, or null if it overruns pool or hits a gap.
function costOfWindow(pool: PriceSlot[], startIndex: number, profile: ApplianceProfile): number | null {
  const len = profile.powerProfileKwh.length;

  if (startIndex < 0 || startIndex + len > pool.length) {
    return null;
  }

  let pence = 0;

  for (let i = 0; i < len; i++) {
    const slot = pool[startIndex + i];

    if (i > 0 && slot.start.getTime() !== pool[startIndex + i - 1].end.getTime()) {
      return null;
    }

    pence += profile.powerProfileKwh[i] * slot.pence;
  }

  return pence;
}

interface CostedOption extends DelayOption {
  slots: PriceSlot[];
}

function pctVsBaseline(costPence: number, baselineCostPence: number): number {
  return Math.round((costPence - baselineCostPence) / Math.abs(baselineCostPence) * 100);
}

export interface PlanApplianceOptions {
  slots: PriceSlot[];
  windows: PriceWindow[];
  now: Date;
  profile: ApplianceProfile;
  baselinePencePerKwh: number;
}

/**
 * Plans one appliance against the price windows. Returns null when the cycle
 * can't even be costed starting immediately - the "no price data" case, where
 * the row has nothing to show rather than a guess.
 */
export function planAppliance(options: PlanApplianceOptions): RowPlan | null {
  const { slots, windows, now, profile, baselinePencePerKwh } = options;
  const pool = slots
    .filter(s => s.end > now)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const costNow = costOfWindow(pool, 0, profile);

  if (costNow === null) {
    return null;
  }

  const viewEnd = windows.at(-1)?.end ?? now;
  const baselineCostPence = profile.powerProfileKwh.reduce((sum, kwh) => sum + kwh, 0) * baselinePencePerKwh;
  // An option belongs to the cheap window its heaviest slot falls in.
  const heaviestSlotIndex = profile.powerProfileKwh.indexOf(Math.max(...profile.powerProfileKwh));
  const dials = [0];

  for (let dial = profile.delayMinHours; dial <= profile.delayMaxHours; dial++) {
    dials.push(dial);
  }

  const costed: CostedOption[] = [];

  for (const dialHours of dials) {
    const start = dialHours === 0 ? now : dayjs(now).add(dialHours, 'hour').subtract(profile.dialCycleMinutes, 'minute').toDate();
    const end = dayjs(start).add(profile.fullElapsedDuration, 'minute').toDate();
    const startIndex = dialHours === 0 ? 0 : pool.findIndex(s => s.start.getTime() === startOfSlot(start).getTime());
    const costPence = costOfWindow(pool, startIndex, profile);

    if (start < now || end > viewEnd || costPence === null) {
      continue;
    }

    costed.push({ dialHours, start, end, costPence, slots: pool.slice(startIndex, startIndex + profile.powerProfileKwh.length) });
  }

  const cheap: CheapWindowPlan[] = [];

  for (const window of windows.filter(w => w.band === 'cheap')) {
    const windowStart = startOfSlot(window.start);
    const candidates = costed.filter(o => o.slots[heaviestSlotIndex].start >= windowStart && o.slots[heaviestSlotIndex].start < window.end);

    if (candidates.length === 0) {
      continue;
    }

    const cheapestPence = Math.min(...candidates.map(o => o.costPence));
    const equallyCheap = candidates
      .filter(o => o.costPence <= cheapestPence + EQUALLY_CHEAP_TOLERANCE_PENCE)
      .map(o => ({ dialHours: o.dialHours, start: o.start, end: o.end, costPence: o.costPence }));

    cheap.push({ window, equallyCheapOptions: equallyCheap, pctVsBaseline: pctVsBaseline(cheapestPence, baselineCostPence) });
  }

  const recommendedDials = new Set(cheap.flatMap(c => c.equallyCheapOptions.map(o => o.dialHours)));
  const peak: PeakWindowPlan[] = [];

  for (const window of windows.filter(w => w.band === 'peak')) {
    const windowStart = startOfSlot(window.start);
    const avoidDialHours = costed
      .filter(o => !recommendedDials.has(o.dialHours))
      .filter(o => o.slots.some((s, i) => profile.powerProfileKwh[i] > 0 && s.start >= windowStart && s.start < window.end))
      .map(o => o.dialHours);

    if (avoidDialHours.length > 0) {
      peak.push({ window, avoidDialHours });
    }
  }

  return { nowPctVsBaseline: pctVsBaseline(costNow, baselineCostPence), cheap, peak };
}

/**
 * Merges appliance profiles end-to-end (e.g. wash then dry) into one profile
 * for costing. dialCycleMinutes/delayMinHours/delayMaxHours come from the
 * first profile only - the downstream leg has no dial of its own.
 */
export function composeProfiles(id: string, label: string, profiles: ApplianceProfile[], transferGapMinutes: number): ApplianceProfile {
  const [first, ...rest] = profiles;
  const gapSlots = Math.round(transferGapMinutes / 30);
  const powerProfileKwh = [...first.powerProfileKwh];

  for (const profile of rest) {
    powerProfileKwh.push(...Array(gapSlots).fill(0), ...profile.powerProfileKwh);
  }

  return {
    id,
    label,
    fullElapsedDuration: profiles.reduce((sum, p) => sum + p.fullElapsedDuration, 0) + transferGapMinutes * (profiles.length - 1),
    dialCycleMinutes: first.dialCycleMinutes,
    powerProfileKwh,
    delayMinHours: first.delayMinHours,
    delayMaxHours: first.delayMaxHours,
  };
}
