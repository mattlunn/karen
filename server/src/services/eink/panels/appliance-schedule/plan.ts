import dayjs, { fromLondonWallClock } from '../../../../dayjs';
import { PriceSlot, SlotBlock, SLOT_MINUTES, groupIntoBlocks, startOfSlot } from '../../../../helpers/prices';

export interface Machine {
  cycleMinutes: number;
  delayMinHours: number;
  delayMaxHours: number;
}

export interface WasherRun {
  start: Date;
  end: Date | null;
}

export interface DialSetting {
  setAt: Date;
  // 0 is no delay: start straight away.
  dialHours: number;
  finishesAt: Date;
}

export type WashBeforeDryStep =
  | ({ status: 'TO_SET' } & DialSetting)
  | { status: 'RUNNING'; finishesAt: Date }
  | { status: 'FINISHED'; finishedAt: Date }
  | { status: 'TOO_LATE'; lastSetAt: Date };

export interface AppliancePlan {
  cheapWindow: SlotBlock;
  wash: DialSetting;
  washThenDry: {
    wash: WashBeforeDryStep;
    dry: DialSetting;
  };
}

export interface PlanAppliancesOptions {
  slots: PriceSlot[];
  now: Date;
  washer: Machine;
  dryer: Machine;
  washBeforeDryFinishBy: string;
  latestWasherRun: WasherRun | null;
}

function findCheapWindows(slots: PriceSlot[]): SlotBlock[] {
  const cheapest = Math.min(...slots.map(s => s.pence));

  return groupIntoBlocks(slots.filter(s => s.pence === cheapest), SLOT_MINUTES);
}

// The dials count down in whole hours to when the cycle finishes, not when it starts.
function latestDialFinishingBy(machine: Machine, setAt: Date, finishBy: Date): DialSetting | null {
  const dialHours = Math.min(machine.delayMaxHours, Math.floor(dayjs(finishBy).diff(setAt, 'hour', true)));

  if (dialHours < machine.delayMinHours || dialHours * 60 < machine.cycleMinutes) {
    return null;
  }

  return { setAt, dialHours, finishesAt: dayjs(setAt).add(dialHours, 'hour').toDate() };
}

function finishesAfter(machine: Machine, setAt: Date, dialHours: number): Date {
  if (dialHours === 0) {
    return dayjs(setAt).add(machine.cycleMinutes, 'minute').toDate();
  }

  return dayjs(setAt).add(dialHours, 'hour').toDate();
}

function startOfCycle(machine: Machine, finishesAt: Date): Date {
  return dayjs(finishesAt).subtract(machine.cycleMinutes, 'minute').toDate();
}

// Clean washing shouldn't sit in the washer, so this finishes as late in the window as it can.
function planLatestCheapRun(machine: Machine, setAt: Date, cheapWindows: SlotBlock[]): DialSetting | null {
  for (const window of cheapWindows) {
    const setting = latestDialFinishingBy(machine, setAt, window.end);

    if (setting !== null && startOfCycle(machine, setting.finishesAt) >= window.start) {
      return setting;
    }
  }

  return null;
}

// Wet washing shouldn't sit waiting to be dried, so this starts as early in the window as it can.
function planEarliestCheapRun(machine: Machine, setAt: Date, cheapWindows: SlotBlock[]): DialSetting | null {
  const dials = [0];

  for (let hours = machine.delayMinHours; hours <= machine.delayMaxHours; hours++) {
    dials.push(hours);
  }

  for (const dialHours of dials) {
    const finishesAt = finishesAfter(machine, setAt, dialHours);
    const start = startOfCycle(machine, finishesAt);

    if (start >= setAt && cheapWindows.some(w => start >= w.start && finishesAt <= w.end)) {
      return { setAt, dialHours, finishesAt };
    }
  }

  return null;
}

function planWashBeforeDry(options: PlanAppliancesOptions, setAt: Date, cheapWindows: SlotBlock[]): WashBeforeDryStep {
  const { now, washer, washBeforeDryFinishBy, latestWasherRun } = options;
  const previousWindow = cheapWindows.filter(w => w.end <= now).at(-1);

  // A wash started before the last cheap window ended was the overnight one.
  if (latestWasherRun !== null && previousWindow !== undefined && latestWasherRun.start >= previousWindow.end) {
    if (latestWasherRun.end !== null) {
      return { status: 'FINISHED', finishedAt: latestWasherRun.end };
    }

    const expectedEnd = dayjs(latestWasherRun.start).add(washer.cycleMinutes, 'minute').toDate();

    return { status: 'RUNNING', finishesAt: new Date(Math.max(expectedEnd.getTime(), now.getTime())) };
  }

  const finishBy = fromLondonWallClock(`${dayjs(now).format('YYYY-MM-DD')} ${washBeforeDryFinishBy}:00`);
  const setting = latestDialFinishingBy(washer, setAt, finishBy.toDate());

  if (setting === null) {
    return { status: 'TOO_LATE', lastSetAt: finishBy.subtract(washer.delayMinHours, 'hour').toDate() };
  }

  return { status: 'TO_SET', ...setting };
}

function getDryerLoadTime(wash: WashBeforeDryStep, setAt: Date): Date {
  switch (wash.status) {
    case 'TO_SET':
    case 'RUNNING':
      return wash.finishesAt;
    case 'FINISHED':
    case 'TOO_LATE':
      return setAt;
  }
}

/**
 * `slots` must reach back past the end of the previous cheap window, and
 * forward past the end of the one after next. Returns null when they hold no
 * cheap window either machine can be set for.
 */
export function planAppliances(options: PlanAppliancesOptions): AppliancePlan | null {
  const { slots, now, washer, dryer } = options;
  // A render a few milliseconds past the hour would otherwise lose a whole hour off the dial.
  const setAt = startOfSlot(now);
  const cheapWindows = findCheapWindows(slots);
  const cheapWindow = cheapWindows.find(w => w.end > now);
  const wash = planLatestCheapRun(washer, setAt, cheapWindows);
  const washBeforeDry = planWashBeforeDry(options, setAt, cheapWindows);
  const dry = planEarliestCheapRun(dryer, getDryerLoadTime(washBeforeDry, setAt), cheapWindows);

  if (cheapWindow === undefined || wash === null || dry === null) {
    return null;
  }

  return { cheapWindow, wash, washThenDry: { wash: washBeforeDry, dry } };
}
