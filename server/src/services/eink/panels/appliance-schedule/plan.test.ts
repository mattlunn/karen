import { PriceSlot } from '../../../../helpers/prices';
import { planAppliance, priceWindows, composeProfiles, ApplianceProfile, PriceWindow } from './plan';

const T0 = new Date('2026-01-01T00:00:00Z');
const BASELINE = 20;

function at(hours: number): Date {
  return new Date(T0.getTime() + hours * 60 * 60 * 1000);
}

// Two days of a three-rate tariff against a baseline of 20: 10 is cheap, 30 is peak.
function threeRateSlots(overrides: Record<number, number> = {}): PriceSlot[] {
  const slots: PriceSlot[] = [];

  for (let h = 0; h < 48; h += 0.5) {
    const hourOfDay = h % 24;
    const pence = (hourOfDay >= 4 && hourOfDay < 7) || (hourOfDay >= 13 && hourOfDay < 16) || hourOfDay >= 22
      ? 10
      : hourOfDay >= 16 && hourOfDay < 19 ? 30 : 20;

    slots.push({ start: at(h), end: at(h + 0.5), pence: overrides[h] ?? pence, isEstimated: false });
  }

  return slots;
}

function summarise(windows: PriceWindow[]) {
  return windows.map(w => [w.band, (w.start.getTime() - T0.getTime()) / 3_600_000, (w.end.getTime() - T0.getTime()) / 3_600_000]);
}

function plan(profile: ApplianceProfile, nowHours: number, slots = threeRateSlots()) {
  const now = at(nowHours);

  return planAppliance({ slots, windows: priceWindows(slots, now, 12, BASELINE), now, profile, baselinePencePerKwh: BASELINE });
}

function profileOf(powerProfileKwh: number[]): ApplianceProfile {
  const minutes = powerProfileKwh.length * 30;

  return { id: 't', label: 'T', fullElapsedDuration: minutes, dialCycleMinutes: minutes, powerProfileKwh, delayMinHours: 3, delayMaxHours: 12 };
}

describe('priceWindows', () => {
  it('groups contiguous slots by band, starting the first at now', () => {
    expect(summarise(priceWindows(threeRateSlots(), at(9), 12, BASELINE))).toEqual([
      ['standard', 9, 13],
      ['cheap', 13, 16],
      ['peak', 16, 19],
      ['standard', 19, 21],
    ]);
  });

  it('keeps a cheap window that straddles the end of the view whole', () => {
    expect(summarise(priceWindows(threeRateSlots(), at(11.25), 12, BASELINE)).at(-1)).toEqual(['cheap', 22, 24]);
  });
});

describe('planAppliance', () => {
  const dryer = profileOf([2, 1]);

  it('returns null when the cycle cannot even be costed starting now', () => {
    expect(planAppliance({ slots: [], windows: [], now: at(0), profile: dryer, baselinePencePerKwh: BASELINE })).toBeNull();
  });

  it('compares starting now against the baseline', () => {
    expect(plan(dryer, 13)!.nowPctVsBaseline).toBe(-50);
    expect(plan(dryer, 16)!.nowPctVsBaseline).toBe(50);
  });

  it('recommends every dial setting that runs entirely in a cheap window', () => {
    const { cheap } = plan(dryer, 10)!;

    expect(cheap).toHaveLength(1);
    expect(cheap[0].equallyCheapOptions.map(o => o.dialHours)).toEqual([4, 5, 6]);
    expect(cheap[0].pctVsBaseline).toBe(-50);
  });

  it('counts an option within a penny of the window\'s cheapest as equally cheap', () => {
    const slot = profileOf([1]);

    expect(plan(slot, 0, threeRateSlots({ 3.5: 9 }))!.cheap[0].equallyCheapOptions.map(o => o.dialHours)).toEqual([4, 5, 6, 7]);
    expect(plan(slot, 0, threeRateSlots({ 3.5: 9, 4.5: 11, 5.5: 11, 6.5: 11 }))!.cheap[0].equallyCheapOptions.map(o => o.dialHours)).toEqual([4]);
  });

  it('lists the dial settings whose run would draw power during a peak window', () => {
    expect(plan(dryer, 10)!.peak.map(p => p.avoidDialHours)).toEqual([[7, 8, 9]]);
  });

  it('never tells you to avoid a setting it also recommends', () => {
    const { cheap, peak } = plan(profileOf([2, 0.01, 0.01]), 10)!;

    expect(cheap[0].equallyCheapOptions.map(o => o.dialHours)).toContain(7);
    expect(peak[0].avoidDialHours).not.toContain(7);
  });

  it('places a composed run by its heaviest leg, not by when the dial finishes', () => {
    const washer = profileOf([1, 1]);
    const composed = composeProfiles('wash_then_dry', 'Wash → dry', [washer, profileOf([2, 1])], 0);

    expect(plan(composed, 0)!.cheap[0].equallyCheapOptions.map(o => o.dialHours)).toEqual([5, 6]);
  });

  it('drops options that would finish after the end of the view', () => {
    const composed = composeProfiles('wash_then_dry', 'Wash → dry', [profileOf([1, 1]), profileOf([2, 1])], 0);
    const { peak } = plan(composed, 5)!;

    expect(peak[0].avoidDialHours).toContain(11);
    expect(peak[0].avoidDialHours).not.toContain(12);
  });
});

describe('composeProfiles', () => {
  const washer: ApplianceProfile = {
    id: 'washing_machine', label: 'Washing machine', fullElapsedDuration: 130, dialCycleMinutes: 130, powerProfileKwh: [0.45, 0.2, 0.1, 0.1, 0.05], delayMinHours: 3, delayMaxHours: 12,
  };
  const dryer: ApplianceProfile = {
    id: 'tumble_dryer', label: 'Tumble dryer', fullElapsedDuration: 280, dialCycleMinutes: 280, powerProfileKwh: [0.55, 0.5, 0.5, 0.45, 0.4], delayMinHours: 3, delayMaxHours: 12,
  };

  it('concatenates the power profiles end to end with no gap', () => {
    const composed = composeProfiles('wash_then_dry', 'Wash → dry', [washer, dryer], 0);

    expect(composed.powerProfileKwh).toEqual([...washer.powerProfileKwh, ...dryer.powerProfileKwh]);
    expect(composed.fullElapsedDuration).toBe(410);
  });

  it('takes the delay range and dial duration from the first profile only, since only its delay is settable', () => {
    const composed = composeProfiles('wash_then_dry', 'Wash → dry', [washer, dryer], 0);

    expect(composed.delayMinHours).toBe(3);
    expect(composed.delayMaxHours).toBe(12);
    expect(composed.dialCycleMinutes).toBe(130); // the washer's own duration, not the combined 410
  });

  it('inserts a zero-power gap slot for a non-zero transfer gap', () => {
    const composed = composeProfiles('wash_then_dry', 'Wash → dry', [washer, dryer], 30);

    expect(composed.powerProfileKwh).toEqual([...washer.powerProfileKwh, 0, ...dryer.powerProfileKwh]);
    expect(composed.fullElapsedDuration).toBe(440);
  });
});
