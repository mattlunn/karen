import { cancelTimers, runningTimers, startTimer } from './timers';
import { sendTimerEvent } from './client';

jest.mock('./client', () => ({ sendTimerEvent: jest.fn() }));

const sendTimerEventMock = jest.mocked(sendTimerEvent);

beforeEach(() => {
  jest.useFakeTimers();
  sendTimerEventMock.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('timers', () => {
  it('tells the satellite when a timer starts and finishes', async () => {
    await startTimer('kitchen', 600, 'pasta');

    expect(sendTimerEventMock).toHaveBeenLastCalledWith('kitchen', expect.any(String), 'started', 'pasta', 600, 600);
    expect(runningTimers('kitchen')).toEqual([{ name: 'pasta', secondsLeft: 600 }]);

    jest.advanceTimersByTime(240 * 1000);

    expect(runningTimers('kitchen')).toEqual([{ name: 'pasta', secondsLeft: 360 }]);

    jest.advanceTimersByTime(360 * 1000);

    expect(sendTimerEventMock).toHaveBeenLastCalledWith('kitchen', expect.any(String), 'finished', 'pasta', 600, 0);
    expect(runningTimers('kitchen')).toEqual([]);
  });

  it('cancels every timer on a satellite, and only that satellite', async () => {
    await startTimer('kitchen', 60, null);
    await startTimer('kitchen', 120, null);
    await startTimer('office', 60, null);

    expect(await cancelTimers('kitchen')).toBe(2);
    expect(sendTimerEventMock.mock.calls.filter(([, , event]) => event === 'cancelled')).toHaveLength(2);
    expect(runningTimers('kitchen')).toEqual([]);
    expect(runningTimers('office')).toHaveLength(1);

    jest.advanceTimersByTime(120 * 1000);

    expect(sendTimerEventMock.mock.calls.filter(([, , event]) => event === 'finished')).toHaveLength(1);
  });

  it('keeps going when the satellite can\'t be told', async () => {
    sendTimerEventMock.mockRejectedValue(new Error('proxy down'));

    await expect(startTimer('garage', 30, null)).resolves.toBeUndefined();
    expect(runningTimers('garage')).toHaveLength(1);
  });
});
