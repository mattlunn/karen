const mockScheduled: Record<string, () => Promise<void>> = {};
const mockBusHandlers: Record<string, () => Promise<void>> = {};
let mockBedroomLightOff: () => Promise<void>;
let mockBedroomLightFilter: (device: { name: string }) => boolean;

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

let mockOutsideTemperature: { value: number } | null;
let mockIsSomeoneHome: boolean;

const mockHeatPump = {
  name: 'Outdoor Unit',
  getCapabilityInstance: () => ({
    getOutsideTemperatureEvent: async () => mockOutsideTemperature
  })
};

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ warn: jest.fn() }));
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
  Device: { findByNameOrError: async (name: string) => (name === 'Outdoor Unit' ? mockHeatPump : mockBlanket) },
  Log: { notify: jest.fn() },
  Stay: { checkIfSomeoneHomeAt: async () => mockIsSomeoneHome }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onLightIsOnEnd: (filter: typeof mockBedroomLightFilter, handler: () => Promise<void>) => {
      mockBedroomLightFilter = filter;
      mockBedroomLightOff = handler;
    }
  }
}));

import electricBlanket from './electric-blanket';

electricBlanket({
  blanketName: 'Blanket',
  bedroomLightName: 'Bedroom Light',
  heatPumpName: 'Outdoor Unit',
  onTime: '21:30',
  latestOffTime: '01:00',
  maxOutsideTemperature: 10
});

describe('electric-mockBlanket', () => {
  beforeEach(async () => {
    mockBlanket.isOn = false;
    mockIsSomeoneHome = true;
    mockOutsideTemperature = { value: 5 };

    // Clear any wait for the bedroom light left by a previous test.
    await mockScheduled['01:00']();
  });

  it('only listens to the bedroom light', () => {
    expect(mockBedroomLightFilter({ name: 'Bedroom Light' })).toBe(true);
    expect(mockBedroomLightFilter({ name: 'Hallway Light' })).toBe(false);
  });

  it('turns on when someone is home and it is cold outside', async () => {
    await mockScheduled['21:30']();

    expect(mockBlanket.isOn).toBe(true);
  });

  it.each([
    ['nobody is home', () => { mockIsSomeoneHome = false; }],
    ['it is at the threshold outside', () => { mockOutsideTemperature = { value: 10 }; }],
    ['there is no outside temperature', () => { mockOutsideTemperature = null; }]
  ])('stays off when %s', async (_, arrange) => {
    arrange();

    await mockScheduled['21:30']();

    expect(mockBlanket.isOn).toBe(false);
  });

  it('turns off when the bedroom light is next turned off', async () => {
    await mockScheduled['21:30']();
    await mockBedroomLightOff();

    expect(mockBlanket.isOn).toBe(false);
  });

  it('ignores the bedroom light when the automation did not turn the mockBlanket on', async () => {
    mockBlanket.isOn = true;

    await mockBedroomLightOff();

    expect(mockBlanket.isOn).toBe(true);
  });

  it('only acts on the first bedroom light off after turning on', async () => {
    await mockScheduled['21:30']();
    await mockBedroomLightOff();

    mockBlanket.isOn = true;

    await mockBedroomLightOff();

    expect(mockBlanket.isOn).toBe(true);
  });

  it('turns off at the latest off time regardless of the bedroom light', async () => {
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
