import { randomUUID } from 'crypto';
import dayjs, { Dayjs } from '../../dayjs';
import logger from '../../logger';
import { sendTimerEvent, TimerEvent } from './client';

interface Timer {
  id: string;
  name: string | null;
  totalSeconds: number;
  endsAt: Dayjs;
  timeout: NodeJS.Timeout;
}

export interface RunningTimer {
  name: string | null;
  secondsLeft: number;
}

const timersBySatellite = new Map<string, Map<string, Timer>>();

function timersFor(satelliteId: string): Map<string, Timer> {
  let timers = timersBySatellite.get(satelliteId);

  if (timers === undefined) {
    timers = new Map();
    timersBySatellite.set(satelliteId, timers);
  }

  return timers;
}

function secondsLeft(timer: Timer): number {
  return Math.max(0, Math.round(timer.endsAt.diff(dayjs(), 'second', true)));
}

async function notify(satelliteId: string, timer: Timer, event: TimerEvent): Promise<void> {
  try {
    await sendTimerEvent(satelliteId, timer.id, event, timer.name, timer.totalSeconds, secondsLeft(timer));
  } catch (e) {
    logger.error(e, `Couldn't send timer ${event} to voice satellite ${satelliteId}`);
  }
}

export async function startTimer(satelliteId: string, totalSeconds: number, name: string | null): Promise<void> {
  const timers = timersFor(satelliteId);
  const id = randomUUID();
  const timer: Timer = {
    id,
    name,
    totalSeconds,
    endsAt: dayjs().add(totalSeconds, 'second'),
    timeout: setTimeout(() => {
      timers.delete(id);
      void notify(satelliteId, timer, 'finished');
    }, totalSeconds * 1000),
  };

  timers.set(id, timer);
  await notify(satelliteId, timer, 'started');
}

export async function cancelTimers(satelliteId: string): Promise<number> {
  const timers = timersFor(satelliteId);
  const cancelled = [...timers.values()];

  timers.clear();

  await Promise.all(cancelled.map((timer) => {
    clearTimeout(timer.timeout);

    return notify(satelliteId, timer, 'cancelled');
  }));

  return cancelled.length;
}

export function runningTimers(satelliteId: string): RunningTimer[] {
  return [...timersFor(satelliteId).values()]
    .map((timer) => ({ name: timer.name, secondsLeft: secondsLeft(timer) }))
    .sort((a, b) => a.secondsLeft - b.secondsLeft);
}
