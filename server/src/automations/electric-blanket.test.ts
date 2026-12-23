const mockScheduled: Record<string, () => Promise<void>> = {};
const mockBusHandlers: Record<string, () => Promise<void>> = {};

const mockBlanket = {
  name: 'Blanket',
  isOn: false,
  getCapabilityInstance: () => ({
    getIsOn: async () => mockBlanket.isOn,
    setIsOn: jest.fn(async (isOn: boolean) => {
      mockBlanket.isOn = isOn;
    })
  })
};

let mockIsSomeoneHome: boolean;

jest.mock('../config', () => ({}));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../helpers/schedule-daily', () => ({
  __esModule: true,
  default: (func: () => Promise<void>, time: string) => {
    mockScheduled[time] = func;
  }
}));
jest.mock('../bus', () => ({
  __esModule: true,
  LAST_USER_LEAVES: 'LAST_USER_LEAVES',
  default: { on: (name: string, handler: () => Promise<void>) => { mockBusHandlers[name] = handler; } }
}));
jest.mock('../models', () => ({
  Device: { findByNameOrError: async () => mockBlanket },
  Log: { notify: jest.fn() },
  Stay: { checkIfSomeoneHomeAt: async () => mockIsSomeoneHome }
}));
import electricBlanket from './electric-blanket';

electricBlanket({
  blanketName: 'Blanket',
  onTime: '21:30',
  latestOffTime: '01:00',
  months: [11, 12, 1]
});

describe('electric-mockBlanket', () => {
  beforeEach(() => {
    mockBlanket.isOn = false;
    mockIsSomeoneHome = true;
    jest.useFakeTimers({ now: new Date('2026-12-15T21:30:00Z') });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    '2026-11-01T21:30:00Z',
    '2027-01-31T21:30:00Z'
  ])('turns on when someone is home in a configured month (%s)', async (now) => {
    jest.setSystemTime(new Date(now));

    await mockScheduled['21:30']();

    expect(mockBlanket.isOn).toBe(true);
  });

  it.each([
    '2026-10-31T21:30:00Z',
    '2027-02-01T21:30:00Z'
  ])('stays off outside the configured months (%s)', async (now) => {
    jest.setSystemTime(new Date(now));

    await mockScheduled['21:30']();

    expect(mockBlanket.isOn).toBe(false);
  });

  it('stays off when nobody is home', async () => {
    mockIsSomeoneHome = false;

    await mockScheduled['21:30']();

    expect(mockBlanket.isOn).toBe(false);
  });

  it('turns off at the latest off time', async () => {
    mockBlanket.isOn = true;

    await mockScheduled['01:00']();

    expect(mockBlanket.isOn).toBe(false);
  });

  it('turns off when everyone leaves', async () => {
    await mockScheduled['21:30']();
    await mockBusHandlers.LAST_USER_LEAVES();

    expect(mockBlanket.isOn).toBe(false);
  });
});
