import { createStateDirectory, emptyStateDirectory, stopKaren } from '../../testing/fake-restart';
import dayjs from '../../dayjs';

const mockMotion: { event: { id: number; start: Date; end: null } | null } = { event: null };

const mockSetHasMotionState = jest.fn(async (hasMotion: boolean, at: Date) => {
  mockMotion.event = hasMotion ? { id: 1, start: mockMotion.event?.start ?? at, end: null } : null;

  return mockMotion.event;
});
const mockEnqueueWorkItem = jest.fn(async (..._args: unknown[]) => {});
const mockStateDirectory = createStateDirectory();

const mockCamera = {
  providerId: 'camera-a',
  getMotionSensorCapability: () => ({
    getHasMotionEvent: async () => mockMotion.event,
    setHasMotionState: mockSetHasMotionState
  })
};

jest.mock('../../state', () => {
  const { StateStore } = jest.requireActual('../../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../../config', () => ({
  __esModule: true,
  default: { synology: { length_of_motion_event_in_seconds: 30, maximum_length_of_event_in_seconds: 300 } }
}));
jest.mock('../../logger', () => ({ __esModule: true, default: { error: jest.fn(), warn: jest.fn() } }));
jest.mock('../../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../../helpers/set-cron', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../queue', () => ({ enqueueWorkItem: (...args: unknown[]) => mockEnqueueWorkItem(...args) }));
jest.mock('uuid', () => ({ v4: () => 'recording' }));
jest.mock('../s3', () => ({}));
jest.mock('./instance', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../models', () => ({
  Device: {
    findByProviderIdOrError: async () => mockCamera,
    registerProvider: jest.fn()
  }
}));

let onMotionDetected: (cameraId: string, start: ReturnType<typeof dayjs>) => Promise<void>;

function startKaren() {
  jest.isolateModules(() => {
    ({ onMotionDetected } = require('./index'));
  });
}

async function advanceSeconds(seconds: number) {
  await jest.advanceTimersByTimeAsync(seconds * 1000);
}

describe('synology motion', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    mockMotion.event = null;
    mockSetHasMotionState.mockClear();
    mockEnqueueWorkItem.mockClear();
    emptyStateDirectory(mockStateDirectory);
    startKaren();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('ends motion and captures the recording once the camera has gone quiet', async () => {
    await onMotionDetected('camera-a', dayjs());

    await advanceSeconds(29);
    expect(mockSetHasMotionState).not.toHaveBeenCalledWith(false, expect.anything());

    await advanceSeconds(1);
    expect(mockSetHasMotionState).toHaveBeenLastCalledWith(false, new Date('2026-12-12T08:00:30Z'));
    expect(mockEnqueueWorkItem).toHaveBeenCalledTimes(1);
  });

  it('keeps motion going while the camera keeps detecting it', async () => {
    await onMotionDetected('camera-a', dayjs());
    await advanceSeconds(20);
    await onMotionDetected('camera-a', dayjs());

    await advanceSeconds(10);
    expect(mockSetHasMotionState).not.toHaveBeenCalledWith(false, expect.anything());

    await advanceSeconds(20);
    expect(mockSetHasMotionState).toHaveBeenLastCalledWith(false, new Date('2026-12-12T08:00:50Z'));
  });

  it('still ends motion and captures the recording when Karen restarts in between', async () => {
    await onMotionDetected('camera-a', dayjs());
    await advanceSeconds(10);

    stopKaren();
    startKaren();

    await advanceSeconds(20);
    expect(mockSetHasMotionState).toHaveBeenLastCalledWith(false, new Date('2026-12-12T08:00:30Z'));
    expect(mockEnqueueWorkItem).toHaveBeenCalledTimes(1);
  });
});
