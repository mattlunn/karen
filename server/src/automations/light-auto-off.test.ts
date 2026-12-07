const mockLights: Record<string, { isOn: boolean }> = {};
const mockSetIsOn = jest.fn(async (name: string, isOn: boolean) => {
  mockLights[name].isOn = isOn;
});

function mockDevice(name: string) {
  return {
    name,
    getLightCapability: () => ({
      getIsOn: async () => mockLights[name].isOn,
      setIsOn: (isOn: boolean) => mockSetIsOn(name, isOn)
    })
  };
}

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ error: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Device: { findByNameOrError: async (name: string) => mockDevice(name) },
  Log: { notify: jest.fn() }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: { onLightIsOnChanged: jest.fn() }
}));

import lightAutoOff from './light-auto-off';

describe('light-auto-off', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('turns off a light that was on when the automation started, after the delay', async () => {
    mockLights['On Light'] = { isOn: true };

    lightAutoOff({ lights: [{ lightName: 'On Light', offDelayMinutes: 15 }] });

    await jest.advanceTimersByTimeAsync(14 * 60 * 1000);
    expect(mockLights['On Light'].isOn).toBe(true);

    await jest.advanceTimersByTimeAsync(60 * 1000);
    expect(mockLights['On Light'].isOn).toBe(false);
  });

  it('does nothing to a light that was off when the automation started', async () => {
    mockLights['Off Light'] = { isOn: false };

    lightAutoOff({ lights: [{ lightName: 'Off Light', offDelayMinutes: 15 }] });

    await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
    expect(mockSetIsOn).not.toHaveBeenCalledWith('Off Light', expect.anything());
  });
});
