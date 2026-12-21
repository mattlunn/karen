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

let mockRuntimeEvent: { value: number } | null = null;
const ups = {
  name: 'UPS',
  getCapabilityInstance: () => ({ getRuntimeRemainingMinutesEvent: async () => mockRuntimeEvent })
};
const upsInstance = { type: 'UNINTERRUPTIBLE_POWER_SUPPLY' };

describe('ups', () => {
  beforeEach(() => {
    mockNotify.mockReset();
    require('./ups').default({ audience: 'all' });
  });

  it('notifies when the UPS switches to battery, with how long the battery can last', async () => {
    mockRuntimeEvent = { value: 49 };
    await mockHandlers.onBattery({ start: new Date(2026, 11, 13, 17, 5), getCapabilityInstance: () => ({ getDevice: async () => ups }) });

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      audience: 'all',
      devices: [ups],
      message: 'The power has been out since 17:05. The UPS can provide power for 49 minutes at the current load.'
    }));
  });

  it('leaves the runtime out when the UPS has never reported one', async () => {
    mockRuntimeEvent = null;
    await mockHandlers.onBattery({ start: new Date(2026, 11, 13, 17, 5), getCapabilityInstance: () => ({ getDevice: async () => ups }) });

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      message: 'The power has been out since 17:05.'
    }));
  });

  it('notifies when power comes back, with how long it was on battery', async () => {
    await mockHandlers.onMains({
      start: new Date(2026, 11, 13, 17, 5),
      end: new Date(2026, 11, 13, 17, 17),
      getCapabilityInstance: () => upsInstance
    });

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'notice',
      capabilityInstances: [upsInstance],
      message: 'The power is back. The UPS was on battery for 12 minutes.'
    }));
  });

  it('notifies when the battery needs replacing', async () => {
    await mockHandlers.replaceBattery({ start: new Date(), getCapabilityInstance: () => upsInstance });

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      capabilityInstances: [upsInstance],
      message: 'The UPS says its battery needs replacing.'
    }));
  });
});
