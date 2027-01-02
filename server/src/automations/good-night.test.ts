type PressEvent = { start: Date; getCapabilityInstance: () => { providerInstanceName: string } };

const mockOn: Record<string, boolean> = {};
const mockDoors = { isLocked: true, isOpen: false, canLock: true };
const mockBroken = new Set<string>();
const mockUnreachable = new Set<string>();
const mockHandlers: { pressed?: (event: PressEvent) => Promise<void> } = {};
const mockNotify = jest.fn();
const mockSetIsOn = jest.fn();
const mockEmitSound = jest.fn().mockResolvedValue(undefined);

function mockDevice(name: string) {
  const toggle = {
    getIsOn: async () => mockOn[name],
    setIsOn: (isOn: boolean) => {
      mockSetIsOn(name, isOn);

      if (mockBroken.has(name)) {
        throw new Error('No response');
      }

      if (!mockUnreachable.has(name)) {
        mockOn[name] = isOn;
      }

      return Promise.resolve();
    }
  };

  const instances: Record<string, unknown> = {
    LIGHT: toggle,
    SWITCH: toggle,
    SPEAKER: { emitSound: mockEmitSound },
    CONTACT_SENSOR: { getIsOpen: async () => mockDoors.isOpen },
    LOCK: {
      getIsLocked: async () => mockDoors.isLocked,
      setIsLocked: async (isLocked: boolean) => {
        if (mockDoors.canLock) {
          mockDoors.isLocked = isLocked;
        }
      }
    }
  };

  return { id: name, name, getCapabilityInstance: (type: string) => instances[type] };
}

jest.mock('../logger', () => ({ error: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Device: {
    findByNameOrError: async (name: string) => mockDevice(name),
    findByCapabilityType: async (type: string) => {
      const names: Record<string, string[]> = {
        LIGHT: ['Light A', 'Light B', 'Light C'],
        LOCK: ['Door A'],
        CONTACT_SENSOR: ['Door B'],
        TELEVISION: ['TV A', 'TV B']
      };

      return names[type].map(mockDevice);
    }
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
    Object.assign(mockDoors, { isLocked: true, isOpen: false, canLock: true });
    Object.assign(mockOn, { 'Light A': true, 'Light B': true, 'Light C': false, 'Switch A': true, 'Switch B': true, 'TV A': true, 'TV B': false });

    goodNight({ lightName: 'Light A', buttonName: 'Switch 1', switchNames: ['Switch A'], speakerName: 'Speaker' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('turns off every light and TV and the configured switches, then plays the sound', async () => {
    await pressTwice(400);

    expect(mockOn).toEqual({ 'Light A': false, 'Light B': false, 'Light C': false, 'Switch A': false, 'Switch B': true, 'TV A': false, 'TV B': false });
    expect(mockEmitSound.mock.calls).toEqual([[[{ sound: 'good-night' }]]]);
  });

  it('turns a TV off once when it is also a configured switch', async () => {
    goodNight({ lightName: 'Light A', buttonName: 'Switch 1', switchNames: ['TV A'], speakerName: 'Speaker' });
    await pressTwice(400);

    expect(mockSetIsOn.mock.calls.filter(([name]) => name === 'TV A')).toEqual([['TV A', false]]);
  });

  it('says good night when the light was off', async () => {
    mockOn['Light A'] = false;
    await pressTwice(400);

    expect(mockOn['Light B']).toBe(false);
    expect(mockEmitSound).toHaveBeenCalledWith([{ sound: 'good-night' }]);
  });

  it.each([
    ['the presses are too far apart', () => pressTwice(2500)],
    ['a different button is pressed', () => pressTwice(400, 'Switch 2')]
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

  it('locks an unlocked door without speaking', async () => {
    mockDoors.isLocked = false;
    await pressTwice(400);

    expect(mockDoors.isLocked).toBe(true);
    expect(mockEmitSound.mock.calls).toEqual([[[{ sound: 'good-night' }]]]);
  });

  it.each([
    ['will not lock', { isLocked: false, canLock: false }, 'The Door A is not locked'],
    ['is open', { isOpen: true }, 'The Door B is open'],
    ['will not lock and another is open', { isLocked: false, canLock: false, isOpen: true }, 'The Door A is not locked. The Door B is open']
  ])('says so when a door %s', async (_description, doors, problem) => {
    Object.assign(mockDoors, doors);
    await pressTwice(400);

    expect(mockEmitSound).toHaveBeenLastCalledWith([{ text: `${problem}.` }]);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', message: `🌙 ${problem}` }));
  });
});
