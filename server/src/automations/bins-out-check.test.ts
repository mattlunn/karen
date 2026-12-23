import type { Device } from '../models';

const mockNotify = jest.fn();
const mockAskYesOrNo = jest.fn();
const mockGetSnapshot = jest.fn();
const mockScheduled: Record<string, () => Promise<void>> = {};
let mockBins: Device[] = [];

jest.mock('../logger', () => ({ __esModule: true, default: { info: jest.fn(), error: jest.fn() } }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../helpers/schedule-daily', () => ({
  __esModule: true,
  default: (func: () => Promise<void>, time: string) => { mockScheduled[time] = func; }
}));
jest.mock('../services/bins/detection', () => ({
  cropImage: async () => Buffer.from('cropped'),
  askYesOrNo: (...args: unknown[]) => mockAskYesOrNo(...args)
}));
jest.mock('../models', () => ({
  Log: { notify: (...args: unknown[]) => mockNotify(...args) },
  Device: {
    findByCapabilityType: async () => mockBins,
    findByNameOrError: async () => ({ getCapabilityInstance: () => ({ getSnapshot: mockGetSnapshot }) })
  }
}));

function bin(name: string, collectionDate: Date): Device {
  return {
    name,
    getCapabilityInstance: () => ({ getNextCollectionDate: () => ({ date: collectionDate, isOverride: false }) })
  } as unknown as Device;
}

const validParameters = {
  cameraName: 'Camera',
  crop: { left: 0.1, top: 0.1, width: 0.5, height: 0.5 },
  question: 'Is there a bin?',
  checkTimes: ['18:00', '19:00']
};

describe('bins-out-check', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date(2026, 5, 2, 18, 0) });
    mockNotify.mockReset();
    mockAskYesOrNo.mockReset();
    mockGetSnapshot.mockReset().mockResolvedValue(Buffer.from('snapshot'));
    mockBins = [bin('Red', new Date(2026, 5, 3)), bin('Purple', new Date(2026, 5, 3)), bin('Orange', new Date(2026, 5, 10))];
    require('./bins-out-check').default(validParameters);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reminds with the cropped photo when the bins are not out', async () => {
    mockAskYesOrNo.mockResolvedValue(false);
    await mockScheduled['18:00']();

    expect(mockAskYesOrNo).toHaveBeenCalledWith(Buffer.from('cropped'), 'Is there a bin?');
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      devices: mockBins.slice(0, 2),
      message: "🗑️ The Red and Purple bins aren't out yet - collection tomorrow",
      image: Buffer.from('cropped')
    }));
  });

  it('stops checking for that collection once the bins are out', async () => {
    mockAskYesOrNo.mockResolvedValue(true);
    await mockScheduled['18:00']();
    await mockScheduled['19:00']();

    expect(mockAskYesOrNo).toHaveBeenCalledTimes(1);
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('words the reminder for a single bin', async () => {
    mockBins = [bin('Red', new Date(2026, 5, 3))];
    mockAskYesOrNo.mockResolvedValue(false);
    await mockScheduled['18:00']();

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: "🗑️ The Red bin isn't out yet - collection tomorrow" }));
  });

  it('does not look at the camera when nothing is due', async () => {
    mockBins = [bin('Orange', new Date(2026, 5, 10))];
    await mockScheduled['18:00']();

    expect(mockGetSnapshot).not.toHaveBeenCalled();
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('reminds without a photo when the camera is unavailable', async () => {
    mockGetSnapshot.mockRejectedValue(new Error('offline'));
    await mockScheduled['18:00']();

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      message: "🗑️ Couldn't check whether the Red and Purple bins are out - collection tomorrow",
      image: undefined
    }));
  });

  it('reminds with the photo when the question goes unanswered', async () => {
    mockAskYesOrNo.mockRejectedValue(new Error('overloaded'));
    await mockScheduled['18:00']();

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      message: "🗑️ Couldn't check whether the Red and Purple bins are out - collection tomorrow",
      image: Buffer.from('cropped')
    }));
  });

  it('rejects a crop that runs off the image', () => {
    const { parameters } = require('./bins-out-check');

    expect(parameters.safeParse(validParameters).success).toBe(true);
    expect(parameters.safeParse({ ...validParameters, crop: { left: 0.8, top: 0, width: 0.5, height: 1 } }).success).toBe(false);
  });
});
