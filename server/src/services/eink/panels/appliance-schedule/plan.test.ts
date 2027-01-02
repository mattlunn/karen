import dayjs, { fromLondonWallClock } from '../../../../dayjs';
import { PriceSlot } from '../../../../helpers/prices';
import { planAppliances, Machine, PlanAppliancesOptions } from './plan';

const washer: Machine = { cycleMinutes: 160, delayMinHours: 3, delayMaxHours: 24 };
const dryer: Machine = { cycleMinutes: 80, delayMinHours: 3, delayMaxHours: 24 };

function at(time: string, day = 12): Date {
  return fromLondonWallClock(`2027-01-${day} ${time}:00`).toDate();
}

// Cheap 23:00-06:00 every night.
function buildSlots(): PriceSlot[] {
  const slots: PriceSlot[] = [];

  for (let start = dayjs(at('00:00', 10)); start.isBefore(at('00:00', 16)); start = start.add(30, 'minute')) {
    const isCheap = start.hour() >= 23 || start.hour() < 6;

    slots.push({ start: start.toDate(), end: start.add(30, 'minute').toDate(), pence: isCheap ? 6.66 : 35.92, isEstimated: false });
  }

  return slots;
}

function plan(now: Date, overrides: Partial<PlanAppliancesOptions> = {}) {
  return planAppliances({
    slots: buildSlots(), now, washer, dryer, washBeforeDryFinishBy: '21:30', latestWasherRun: null, ...overrides,
  })!;
}

describe('planAppliances - wash', () => {
  it.each([
    ['10:00', 20, at('06:00', 13)],
    ['17:30', 12, at('05:30', 13)],
    ['23:30', 6, at('05:30', 13)],
    ['01:00', 5, at('06:00')],
  ])('set at %s, finishes as late as it can in the cheap window', (time, dialHours, finishesAt) => {
    expect(plan(at(time)).wash).toEqual({ setAt: at(time), dialHours, finishesAt });
  });

  it('runs the following night once this one is too close to set', () => {
    expect(plan(at('03:30')).wash).toMatchObject({ dialHours: 24, finishesAt: at('03:30', 13) });
  });

  it('keeps the whole hour when rendered just after it', () => {
    expect(plan(new Date(at('20:00').getTime() + 50)).wash.dialHours).toBe(10);
  });

  it('waits for the cheap window when the dial cannot reach its end', () => {
    expect(plan(at('14:00'), { washer: { ...washer, delayMaxHours: 12 } }).wash.finishesAt).toEqual(at('02:00', 13));
    expect(plan(at('10:00'), { washer: { ...washer, delayMaxHours: 12 } })).toBeNull();
  });
});

describe('planAppliances - wash then dry', () => {
  it('finishes the wash by the configured time, and sets the dryer from then', () => {
    expect(plan(at('17:30')).washThenDry).toEqual({
      wash: { status: 'TO_SET', setAt: at('17:30'), dialHours: 4, finishesAt: at('21:30') },
      dry: { setAt: at('21:30'), dialHours: 3, finishesAt: at('00:30', 13) },
    });
  });

  it('can still be set at the last moment, but not after it', () => {
    expect(plan(at('18:30')).washThenDry.wash).toMatchObject({ status: 'TO_SET', dialHours: 3 });
    expect(plan(at('19:00')).washThenDry).toEqual({
      wash: { status: 'TOO_LATE', lastSetAt: at('18:30') },
      dry: { setAt: at('19:00'), dialHours: 6, finishesAt: at('01:00', 13) },
    });
  });

  it('sets the dryer from when a running wash should finish', () => {
    expect(plan(at('20:00'), { latestWasherRun: { start: at('18:50'), end: null } }).washThenDry).toEqual({
      wash: { status: 'RUNNING', finishesAt: at('21:30') },
      dry: { setAt: at('21:30'), dialHours: 3, finishesAt: at('00:30', 13) },
    });
  });

  it('sets the dryer from now once the wash has finished', () => {
    expect(plan(at('21:30'), { latestWasherRun: { start: at('18:47'), end: at('21:27') } }).washThenDry).toEqual({
      wash: { status: 'FINISHED', finishedAt: at('21:27') },
      dry: { setAt: at('21:30'), dialHours: 3, finishesAt: at('00:30', 13) },
    });
  });

  it.each([
    [at('23:30'), 0, at('00:50', 13)],
    [at('04:30', 13), 0, at('05:50', 13)],
    [at('05:00', 13), 20, at('01:00', 14)],
  ])('only starts the dryer straight away if it fits in the cheap window (%s)', (now, dialHours, finishesAt) => {
    expect(plan(now, { latestWasherRun: { start: at('15:00'), end: at('17:40') } }).washThenDry.dry).toEqual({ setAt: now, dialHours, finishesAt });
  });

  it('ignores an overnight wash, and one from the day before', () => {
    expect(plan(at('09:00'), { latestWasherRun: { start: at('03:20'), end: at('06:10') } }).washThenDry.wash.status).toBe('TO_SET');
    expect(plan(at('09:00'), { latestWasherRun: { start: at('18:47', 11), end: at('21:27', 11) } }).washThenDry.wash.status).toBe('TO_SET');
  });
});

describe('planAppliances - cheap window', () => {
  it('is the current one until it ends, then the next', () => {
    expect(plan(at('05:30')).cheapWindow).toEqual({ start: at('23:00', 11), end: at('06:00') });
    expect(plan(at('06:00')).cheapWindow).toEqual({ start: at('23:00'), end: at('06:00', 13) });
  });

  it('returns null without prices', () => {
    expect(plan(at('10:00'), { slots: [] })).toBeNull();
  });
});
