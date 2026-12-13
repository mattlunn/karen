const mockNotify = jest.fn();
const mockHandlers: Record<string, (event: unknown) => Promise<void>> = {};

jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onUninterruptiblePowerSupplyIsOnBatteryStart: (handler: (event: unknown) => Promise<void>) => { mockHandlers.onBattery = handler; },
    onUninterruptiblePowerSupplyIsOnBatteryEnd: (handler: (event: unknown) => Promise<void>) => { mockHandlers.onMains = handler; },
    onUninterruptiblePowerSupplyNeedsBatteryReplacementStart: (handler: (event: unknown) => Promise<void>) => { mockHandlers.replaceBattery = handler; }
  }
}));

const ups = { name: 'UPS' };

describe('ups', () => {
  beforeEach(() => {
    mockNotify.mockReset();
    require('./ups').default({ audience: 'all' });
  });

  it('notifies when the UPS switches to battery', async () => {
    await mockHandlers.onBattery({ start: new Date(2026, 11, 13, 17, 5), getDevice: async () => ups });

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      audience: 'all',
      devices: [ups],
      message: 'The power is out. The UPS has been running on battery since 17:05.'
    }));
  });

  it('notifies when power comes back, with how long it was on battery', async () => {
    await mockHandlers.onMains({
      start: new Date(2026, 11, 13, 17, 5),
      end: new Date(2026, 11, 13, 17, 17),
      getDevice: async () => ups
    });

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'notice',
      message: 'The power is back. The UPS was on battery for 12 minutes.'
    }));
  });

  it('notifies when the battery needs replacing', async () => {
    await mockHandlers.replaceBattery({ start: new Date(), getDevice: async () => ups });

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      message: 'The UPS says its battery needs replacing.'
    }));
  });
});
