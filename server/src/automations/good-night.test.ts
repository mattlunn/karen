type PressEvent = { start: Date; getCapabilityInstance: () => { providerInstanceName: string } };

const mockOn: Record<string, boolean> = {};
const mockBroken = new Set<string>();
const mockHandlers: { pressed?: (event: PressEvent) => Promise<void> } = {};
const mockNotify = jest.fn();
const mockEmitSound = jest.fn();

function mockDevice(name: string) {
  const toggle = {
    getIsOn: async () => mockOn[name],
    setIsOn: async (isOn: boolean) => {
      if (mockBroken.has(name)) {
        throw new Error('No response');
      }

      mockOn[name] = isOn;
    }
  };

  return { name, getCapabilityInstance: (type: string) => (type === 'SPEAKER' ? { emitSound: mockEmitSound } : toggle) };
}

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ error: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Device: {
    findByNameOrError: async (name: string) => mockDevice(name),
    findByCapabilityType: async () => ['Light A', 'Light B', 'Light C'].map(mockDevice)
  },
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onButtonPressed: (_filter: unknown, handler: (event: PressEvent) => Promise<void>) => {
      mockHandlers.pressed = handler;
    }
  }
}));

import goodNight from './good-night';

function press(buttonName = 'Switch 1') {
  return mockHandlers.pressed!({ start: new Date(), getCapabilityInstance: () => ({ providerInstanceName: buttonName }) });
}

async function pressTwice(gapMs: number, buttonName?: string) {
  const first = press(buttonName);

  await jest.advanceTimersByTimeAsync(gapMs);

  const second = press(buttonName);

  await jest.advanceTimersByTimeAsync(5000);
  await Promise.all([first, second]);
}

describe('good-night', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-01-10T22:30:00Z') });
    jest.clearAllMocks();
    mockBroken.clear();
    Object.assign(mockOn, { 'Light A': true, 'Light B': true, 'Light C': false, 'Switch A': true, 'Switch B': true });

    goodNight({ lightName: 'Light A', buttonName: 'Switch 1', switchNames: ['Switch A'], speakerName: 'Speaker', start: '21:00', end: '03:00 + 1d' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('turns off every light and the configured switches, then plays the sound', async () => {
    await pressTwice(400);

    expect(mockOn).toEqual({ 'Light A': false, 'Light B': false, 'Light C': false, 'Switch A': false, 'Switch B': true });
    expect(mockEmitSound).toHaveBeenCalledWith([{ sound: 'good-night' }]);
  });

  it('runs after midnight', async () => {
    jest.setSystemTime(new Date('2026-01-11T01:00:00Z'));
    await pressTwice(400);

    expect(mockOn['Light B']).toBe(false);
  });

  it.each([
    ['the presses are too far apart', () => pressTwice(2500)],
    ['a different button is pressed', () => pressTwice(400, 'Switch 2')],
    ['the light was off', () => {
      mockOn['Light A'] = false;
      return pressTwice(400);
    }],
    ['it is outside the configured hours', () => {
      jest.setSystemTime(new Date('2026-01-10T15:00:00Z'));
      return pressTwice(400);
    }]
  ])('does nothing when %s', async (_description, act) => {
    await act();

    expect(mockOn['Light B']).toBe(true);
    expect(mockEmitSound).not.toHaveBeenCalled();
  });

  it('waits for the dimmer to finish toggling before turning its light off', async () => {
    const first = press();

    await jest.advanceTimersByTimeAsync(400);

    const second = press();

    await jest.advanceTimersByTimeAsync(900);
    expect(mockOn['Light A']).toBe(true);

    await jest.advanceTimersByTimeAsync(5000);
    await Promise.all([first, second]);
    expect(mockOn['Light A']).toBe(false);
  });

  it('still turns off everything else when a device fails, and reports it', async () => {
    mockBroken.add('Light B');
    await pressTwice(400);

    expect(mockOn['Light A']).toBe(false);
    expect(mockOn['Switch A']).toBe(false);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      message: "🌙 Good night didn't work for Light B"
    }));
  });
});
