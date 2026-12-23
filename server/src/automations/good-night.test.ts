type PressEvent = { start: Date; getCapabilityInstance: () => { providerInstanceName: string } };

const mockOn: Record<string, boolean> = {};
const mockBroken = new Set<string>();
const mockUnreachable = new Set<string>();
const mockHandlers: { pressed?: (event: PressEvent) => Promise<void> } = {};
const mockNotify = jest.fn();
const mockEmitSound = jest.fn().mockResolvedValue(undefined);

function mockDevice(name: string) {
  const toggle = {
    getIsOn: async () => mockOn[name],
    setIsOn: (isOn: boolean) => {
      if (mockBroken.has(name)) {
        throw new Error('No response');
      }

      if (!mockUnreachable.has(name)) {
        mockOn[name] = isOn;
      }

      return Promise.resolve();
    }
  };

  return { name, getCapabilityInstance: (type: string) => (type === 'SPEAKER' ? { emitSound: mockEmitSound } : toggle) };
}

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

  await jest.advanceTimersByTimeAsync(15000);
  await Promise.all([first, second]);
}

describe('good-night', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockBroken.clear();
    mockUnreachable.clear();
    Object.assign(mockOn, { 'Light A': true, 'Light B': true, 'Light C': false, 'Switch A': true, 'Switch B': true });

    goodNight({ lightName: 'Light A', buttonName: 'Switch 1', switchNames: ['Switch A'], speakerName: 'Speaker' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('turns off every light and the configured switches, then plays the sound', async () => {
    await pressTwice(400);

    expect(mockOn).toEqual({ 'Light A': false, 'Light B': false, 'Light C': false, 'Switch A': false, 'Switch B': true });
    expect(mockEmitSound.mock.calls).toEqual([[[{ sound: 'good-night' }]]]);
  });

  it.each([
    ['the presses are too far apart', () => pressTwice(2500)],
    ['a different button is pressed', () => pressTwice(400, 'Switch 2')],
    ['the light was off', () => {
      mockOn['Light A'] = false;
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

    await jest.advanceTimersByTimeAsync(15000);
    await Promise.all([first, second]);
    expect(mockOn['Light A']).toBe(false);
  });

  it.each([
    ['rejects the command', mockBroken],
    ['accepts the command but stays on', mockUnreachable]
  ])('turns off everything else and says so when a device %s', async (_description, failures) => {
    failures.add('Light B');
    await pressTwice(400);

    expect(mockOn['Light A']).toBe(false);
    expect(mockOn['Switch A']).toBe(false);
    expect(mockEmitSound).toHaveBeenLastCalledWith([{ text: "I couldn't turn off Light B." }]);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      message: "🌙 I couldn't turn off Light B"
    }));
  });
});
