type Handler = () => Promise<void>;

const mockLight = { isOn: true, brightness: 50 };
const mockButton = { isHeld: false };
const mockHandlers: { pressed?: Handler; held?: Handler } = {};

jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Device: {
    findByNameOrError: async () => ({
      getCapabilityInstance: (type: string) => ({
        LIGHT: {
          getIsOn: async () => mockLight.isOn,
          getBrightness: async () => mockLight.brightness,
          setIsOn: async (isOn: boolean) => {
            mockLight.isOn = isOn;
          },
          setBrightness: async (brightness: number) => {
            Object.assign(mockLight, { isOn: true, brightness });
          }
        },
        BUTTON: { getIsHeld: async () => mockButton.isHeld }
      })[type]
    })
  }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onButtonPressed: (_filter: unknown, handler: Handler) => {
      mockHandlers.pressed = handler;
    },
    onButtonIsHeldStart: (_filter: unknown, handler: Handler) => {
      mockHandlers.held = handler;
    }
  }
}));

async function hold(milliseconds: number) {
  mockButton.isHeld = true;

  const fade = mockHandlers.held!();

  await jest.advanceTimersByTimeAsync(milliseconds);
  mockButton.isHeld = false;
  await jest.advanceTimersByTimeAsync(1000);
  await fade;
}

describe('control-light-from-button', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    Object.assign(mockLight, { isOn: true, brightness: 50 });

    jest.isolateModules(() => {
      require('./control-light-from-button').default({ buttonName: 'Button', lightName: 'Light' });
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('toggles the light when pressed', async () => {
    await mockHandlers.pressed!();
    expect(mockLight.isOn).toBe(false);

    await mockHandlers.pressed!();
    expect(mockLight.isOn).toBe(true);
  });

  it('fades until the button is released, reversing on each hold', async () => {
    await hold(900);
    expect(mockLight.brightness).toBe(70);

    await hold(400);
    expect(mockLight.brightness).toBe(60);
  });

  it('fades down from full brightness, and stops at the minimum', async () => {
    mockLight.brightness = 100;

    await hold(30000);
    expect(mockLight).toEqual({ isOn: true, brightness: 5 });
  });

  it('fades up from the minimum, and stops at full brightness', async () => {
    mockLight.brightness = 5;

    await hold(30000);
    expect(mockLight.brightness).toBe(100);
  });

  it('fades up from nothing when the light is off', async () => {
    mockLight.isOn = false;

    await hold(400);
    expect(mockLight).toEqual({ isOn: true, brightness: 10 });
  });
});

export {};
