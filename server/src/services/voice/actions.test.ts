import { Device, Room } from '../../models';
import { describeTemperatures, setBrightness, setHeating, setSwitches } from './actions';

jest.mock('../../config', () => ({ __esModule: true, default: { music_assistant: { players: [], spotify_accounts: [] } } }));
jest.mock('../music-assistant', () => ({}));
jest.mock('./timers', () => ({}));
jest.mock('../../models', () => ({ Device: { findByCapability: jest.fn() }, Room: { findAll: jest.fn() }, Log: {}, Stay: {} }));

interface FakeState {
  temperature?: number;
  heatingTarget?: number;
  brightness?: number;
}

const rooms = [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Bedroom' }, { id: 3, name: 'Hall' }];
const satellite = { roomId: 1 } as Device;

function fake(name: string, roomId: number | null, capabilities: string[], state: FakeState = {}) {
  const thermostat = {
    getTargetTemperature: jest.fn().mockResolvedValue(state.heatingTarget ?? 0),
    setTargetTemperatureUntilNextScheduledChange: jest.fn().mockResolvedValue(undefined),
  };
  const light = { getBrightness: jest.fn().mockResolvedValue(state.brightness ?? 0), setBrightness: jest.fn().mockResolvedValue(undefined) };
  const sw = { setIsOn: jest.fn().mockResolvedValue(undefined) };

  return {
    name,
    roomId,
    thermostat,
    light,
    sw,
    getCapabilities: () => capabilities,
    getTemperatureSensorCapability: () => ({
      getCurrentTemperatureEvent: jest.fn().mockResolvedValue(state.temperature === undefined ? null : { value: state.temperature }),
    }),
    getThermostatCapability: () => thermostat,
    getLightCapability: () => light,
    getSwitchCapability: () => sw,
  };
}

function inHouse(...devices: ReturnType<typeof fake>[]): void {
  jest.mocked(Device.findByCapability).mockImplementation(async (capability) => devices.filter((device) => device.getCapabilities().includes(capability)) as unknown as Device[]);
}

beforeEach(() => {
  jest.mocked(Room.findAll).mockResolvedValue(rooms as Room[]);
});

describe('describeTemperatures', () => {
  it("reads a room's thermostat rather than its other sensors, and says what the heating's set to", async () => {
    inHouse(
      fake('Bedroom Thermostat', 2, ['TEMPERATURE_SENSOR', 'THERMOSTAT'], { temperature: 19.4, heatingTarget: 20.5 }),
      fake('En-suite Sensor', 2, ['TEMPERATURE_SENSOR'], { temperature: 23 }),
    );

    expect(await describeTemperatures(satellite, ['bedroom'])).toBe("It's 19 degrees in the Bedroom, and the heating's set to 20.5 degrees.");
  });

  it('says when the heating is off', async () => {
    inHouse(fake('Kitchen Thermostat', 1, ['TEMPERATURE_SENSOR', 'THERMOSTAT'], { temperature: 18, heatingTarget: 0 }));

    expect(await describeTemperatures(satellite, [])).toBe("It's 18 degrees in the Kitchen, and the heating's off.");
  });

  it('averages the sensors in a room without a thermostat', async () => {
    inHouse(fake('Hall Sensor', 3, ['TEMPERATURE_SENSOR'], { temperature: 17 }), fake('Landing Sensor', 3, ['TEMPERATURE_SENSOR'], { temperature: 18 }));

    expect(await describeTemperatures(satellite, ['hall'])).toBe("It's 18 degrees in the Hall.");
  });

  it("doesn't make up a temperature for a sensor that hasn't reported one", async () => {
    inHouse(fake('Hall Sensor', 3, ['TEMPERATURE_SENSOR']));

    expect(await describeTemperatures(satellite, ['hall'])).toBe("I don't have a temperature for there yet.");
  });
});

describe('setHeating', () => {
  it('sets the heating until its next scheduled change', async () => {
    const thermostat = fake('Kitchen Thermostat', 1, ['THERMOSTAT'], { heatingTarget: 19 });

    inHouse(thermostat);

    expect(await setHeating(satellite, 1.4, true, [])).toBe('Heating set to 20.5 degrees until the next scheduled change.');
    expect(thermostat.thermostat.setTargetTemperatureUntilNextScheduledChange).toHaveBeenCalledWith(20.5);
  });

  it("refuses a temperature the heating can't be set to, and changes nothing", async () => {
    const thermostat = fake('Kitchen Thermostat', 1, ['THERMOSTAT']);

    inHouse(thermostat);

    expect(await setHeating(satellite, 30, false, [])).toBe('I can only set the heating between 5 and 25 degrees.');
    expect(thermostat.thermostat.setTargetTemperatureUntilNextScheduledChange).not.toHaveBeenCalled();
  });
});

describe('setBrightness', () => {
  it('keeps a relative change between 1 and 100 percent', async () => {
    const dim = fake('Lamp', 1, ['LIGHT'], { brightness: 10 });
    const bright = fake('Ceiling', 1, ['LIGHT'], { brightness: 90 });

    inHouse(dim, bright);

    expect(await setBrightness(satellite, -20, true, [])).toBe('OK.');
    expect(dim.light.setBrightness).toHaveBeenCalledWith(1);
    expect(bright.light.setBrightness).toHaveBeenCalledWith(70);
  });
});

describe('setSwitches', () => {
  it("switches what it can find, and says what it couldn't", async () => {
    const fireplace = fake('Fireplace', null, ['SWITCH']);

    inHouse(fireplace);

    expect(await setSwitches(satellite, true, ['fireplace', 'hot tub'])).toBe("OK, but I couldn't find hot tub.");
    expect(fireplace.sw.setIsOn).toHaveBeenCalledWith(true);
  });
});
