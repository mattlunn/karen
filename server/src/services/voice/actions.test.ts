import { Device, Room } from '../../models';
import { describeHome, describeTemperature, findDevices, playMusic, preheatOven, setBrightness, setHeating, setMusicVolume, setSwitches, setTelevisionSource, setTelevisionVolume } from './actions';

jest.mock('../../logger', () => ({ __esModule: true, default: { error: jest.fn() } }));
jest.mock('../../config', () => ({ __esModule: true, default: {} }));
jest.mock('./timers', () => ({}));
jest.mock('../../models', () => ({ Device: { findByCapabilityType: jest.fn() }, Room: { findAll: jest.fn(), findByPk: jest.fn() }, Log: {}, Stay: {} }));

interface FakeState {
  temperature?: number;
  heatingTarget?: number;
  brightness?: number;
  volume?: number | null;
  ovenIsOn?: boolean;
  isOn?: boolean;
  tvVolume?: number;
  unreachable?: boolean;
}

const rooms = [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Bedroom' }, { id: 3, name: 'Hall' }];
const satellite = { roomId: 1 } as Device;

function fake(name: string, roomId: number | null, capabilities: string[], state: FakeState = {}) {
  const thermostat = {
    getTargetTemperature: jest.fn().mockResolvedValue(state.heatingTarget ?? 0),
    setTargetTemperatureUntilNextScheduledChange: jest.fn().mockResolvedValue(undefined),
  };
  const light = { getBrightness: jest.fn().mockResolvedValue(state.brightness ?? 0), setBrightness: jest.fn().mockResolvedValue(undefined) };
  const sw = {
    getIsOn: jest.fn().mockResolvedValue(state.isOn ?? false),
    setIsOn: state.unreachable ? jest.fn().mockRejectedValue(new Error('EHOSTUNREACH')) : jest.fn().mockResolvedValue(undefined),
  };
  const television = {
    getVolume: jest.fn().mockResolvedValue(state.tvVolume ?? 0),
    setVolume: jest.fn().mockResolvedValue(undefined),
    getAvailableSources: () => [{ label: 'TV Guide', kind: 'guide' }, { label: 'BBC ONE', kind: 'channel' }],
    setCurrentSource: jest.fn().mockResolvedValue(undefined),
  };
  const oven = {
    getIsOn: jest.fn().mockResolvedValue(state.ovenIsOn ?? false),
    setIsOn: jest.fn().mockResolvedValue(undefined),
  };
  const mediaPlayer = {
    getVolumeEvent: jest.fn().mockResolvedValue(state.volume === undefined || state.volume === null ? null : { value: state.volume }),
    setVolume: jest.fn().mockResolvedValue(undefined),
    getAccounts: () => ['Alex', 'Sam'],
    searchMedia: jest.fn().mockResolvedValue({ name: 'Song', artists: ['Band'], uri: 'media://song' }),
    playMedia: jest.fn().mockResolvedValue(undefined),
  };

  return {
    name,
    roomId,
    thermostat,
    light,
    sw,
    oven,
    mediaPlayer,
    television,
    hasCapabilityType: (type: string) => capabilities.includes(type),
    getCapabilityInstance: (type: string) => ({
      TEMPERATURE_SENSOR: {
        getCurrentTemperatureEvent: jest.fn().mockResolvedValue(state.temperature === undefined ? null : { value: state.temperature }),
      },
      THERMOSTAT: thermostat,
      LIGHT: light,
      SWITCH: sw,
      OVEN: oven,
      MEDIA_PLAYER: mediaPlayer,
      TELEVISION: television,
    })[type],
  };
}

function inHouse(...devices: ReturnType<typeof fake>[]): void {
  jest.mocked(Device.findByCapabilityType).mockImplementation(async (capability) => devices.filter((device) => device.hasCapabilityType(capability)) as unknown as Device[]);
}

beforeEach(() => {
  jest.mocked(Room.findAll).mockResolvedValue(rooms as Room[]);
  jest.mocked(Room.findByPk).mockImplementation(async (id) => (rooms.find((room) => room.id === id) ?? null) as Room | null);
});

describe('findDevices', () => {
  const main = fake('Bedroom Light', 2, ['LIGHT']);
  const closet = fake('Closet Light', 2, ['LIGHT']);
  const pantry = fake('Pantry Light', 1, ['LIGHT']);
  const lamp = fake('Floor Lamp', 3, ['LIGHT']);
  const lantern = fake('Lantern', 3, ['LIGHT']);

  it.each([
    ['only the light named after a room, not the others in it', 'bedroom', [main]],
    ['a light by its full name', 'Closet Light', [closet]],
    ["a light named after somewhere that isn't a room", 'pantry', [pantry]],
    ['every light in a room without one named after it', 'hall', [lamp, lantern]],
  ])('finds %s', async (_, target, expected) => {
    inHouse(main, closet, pantry, lamp, lantern);

    expect(await findDevices(satellite, 'LIGHT', [target])).toEqual({ devices: expected, targets: [target], missing: [] });
  });

  it("finds only the light named after the speaker's room when no place is named", async () => {
    inHouse(main, closet, pantry);

    expect(await findDevices({ roomId: 2 } as Device, 'LIGHT', [])).toEqual({ devices: [main], targets: [], missing: [] });
  });

  describe('when there are several TVs', () => {
    const hallTv = fake('Hall TV', 3, ['TELEVISION']);
    const bedroomTv = fake('Bedroom TV', 2, ['TELEVISION']);

    it.each([
      ["the one in the speaker's room", 2, 'TV', [bedroomTv]],
      ["all of them from a room without one", 1, 'TV', [hallTv, bedroomTv]],
      ['one in another room by its name', 2, 'Hall TV', [hallTv]],
    ])('finds %s', async (_, roomId, target, expected) => {
      inHouse(hallTv, bedroomTv);

      expect((await findDevices({ roomId } as Device, 'TELEVISION', [target])).devices).toEqual(expected);
    });
  });

  it.each(['', 'bed'])('only matches whole words, not "%s"', async (target) => {
    inHouse(main, closet);

    expect(await findDevices(satellite, 'LIGHT', [target])).toEqual({ devices: [], targets: [target], missing: [target] });
  });
});

describe('describeTemperature', () => {
  it("reads a room's thermostat rather than its other sensors, and says what the heating's set to", async () => {
    inHouse(
      fake('Bedroom Thermostat', 2, ['TEMPERATURE_SENSOR', 'THERMOSTAT'], { temperature: 19.4, heatingTarget: 20.5 }),
      fake('En-suite Sensor', 2, ['TEMPERATURE_SENSOR'], { temperature: 23 }),
    );

    expect(await describeTemperature(await findDevices(satellite, 'TEMPERATURE_SENSOR', ['bedroom']))).toBe("It's 19 degrees in the Bedroom, and the heating's set to 20.5 degrees.");
  });

  it('says when the heating is off', async () => {
    inHouse(fake('Kitchen Thermostat', 1, ['TEMPERATURE_SENSOR', 'THERMOSTAT'], { temperature: 18, heatingTarget: 0 }));

    expect(await describeTemperature(await findDevices(satellite, 'TEMPERATURE_SENSOR', []))).toBe("It's 18 degrees in the Kitchen, and the heating's off.");
  });

  it("reads the first sensor in a room without a thermostat", async () => {
    inHouse(fake('Hall Sensor', 3, ['TEMPERATURE_SENSOR'], { temperature: 17 }), fake('Landing Sensor', 3, ['TEMPERATURE_SENSOR'], { temperature: 18 }));

    expect(await describeTemperature(await findDevices(satellite, 'TEMPERATURE_SENSOR', ['hall']))).toBe("It's 17 degrees in the Hall.");
  });

  it("doesn't make up a temperature for a sensor that hasn't reported one", async () => {
    inHouse(fake('Hall Sensor', 3, ['TEMPERATURE_SENSOR']));

    expect(await describeTemperature(await findDevices(satellite, 'TEMPERATURE_SENSOR', ['hall']))).toBe("I don't have a temperature for there yet.");
  });
});

describe('setHeating', () => {
  it('sets the heating until its next scheduled change', async () => {
    const thermostat = fake('Kitchen Thermostat', 1, ['THERMOSTAT'], { heatingTarget: 19 });

    inHouse(thermostat);

    expect(await setHeating(await findDevices(satellite, 'THERMOSTAT', []), 1.4, true)).toBe('Heating set to 20.5 degrees until the next scheduled change.');
    expect(thermostat.thermostat.setTargetTemperatureUntilNextScheduledChange).toHaveBeenCalledWith(20.5);
  });
});

describe('setBrightness', () => {
  it('keeps a relative change between 1 and 100 percent', async () => {
    const dim = fake('Lamp', 1, ['LIGHT'], { brightness: 10 });
    const bright = fake('Ceiling', 1, ['LIGHT'], { brightness: 90 });

    inHouse(dim, bright);

    expect(await setBrightness(await findDevices(satellite, 'LIGHT', []), -20, true)).toBe('OK.');
    expect(dim.light.setBrightness).toHaveBeenCalledWith(1);
    expect(bright.light.setBrightness).toHaveBeenCalledWith(70);
  });
});

describe('setSwitches', () => {
  it("switches what it can find, and says what it couldn't", async () => {
    const fireplace = fake('Fireplace', null, ['SWITCH']);

    inHouse(fireplace);

    expect(await setSwitches(await findDevices(satellite, 'SWITCH', ['fireplace', 'hot tub']), true)).toBe("OK, but I couldn't find hot tub.");
    expect(fireplace.sw.setIsOn).toHaveBeenCalledWith(true);
  });

  it("says which switches it couldn't reach", async () => {
    inHouse(fake('Lounge TV', 2, ['SWITCH', 'TELEVISION'], { unreachable: true }), fake('Fireplace', null, ['SWITCH']));

    expect(await setSwitches(await findDevices(satellite, 'SWITCH', ['lounge tv', 'fireplace']), true)).toBe("I couldn't reach the Lounge TV.");
  });

  it('finds a TV in another room by calling it the TV', async () => {
    const tv = fake('Lounge TV', 2, ['SWITCH', 'TELEVISION']);

    inHouse(tv, fake('Fireplace', null, ['SWITCH']));

    expect(await setSwitches(await findDevices(satellite, 'SWITCH', ['telly']), false)).toBe('OK.');
    expect(tv.sw.setIsOn).toHaveBeenCalledWith(false);
  });
});

describe('TVs', () => {

  it('turns the volume up from where it is', async () => {
    const tv = fake('Lounge TV', 2, ['SWITCH', 'TELEVISION'], { isOn: true, tvVolume: 18 });

    inHouse(tv);

    expect(await setTelevisionVolume(await findDevices(satellite, 'TELEVISION', ['tv']), 3, true)).toBe('OK.');
    expect(tv.television.setVolume).toHaveBeenCalledWith(21);
  });

  it("doesn't change the volume of a TV that's off", async () => {
    const tv = fake('Lounge TV', 2, ['SWITCH', 'TELEVISION'], { isOn: false });

    inHouse(tv);

    expect(await setTelevisionVolume(await findDevices(satellite, 'TELEVISION', ['tv']), 20, false)).toBe("The TV's off.");
    expect(tv.television.setVolume).not.toHaveBeenCalled();
  });

  it('puts a listed channel on, in any case', async () => {
    const tv = fake('Lounge TV', 2, ['SWITCH', 'TELEVISION']);

    inHouse(tv);

    expect(await setTelevisionSource(satellite, await findDevices(satellite, 'TELEVISION', ['tv']), 'bbc one')).toBe('Putting BBC ONE on.');
    expect(tv.television.setCurrentSource).toHaveBeenCalledWith('BBC ONE');
  });

  it("says on the speaker when it couldn't put the channel on", async () => {
    const tv = fake('Lounge TV', 2, ['SWITCH', 'TELEVISION']);
    const emitSound = jest.fn().mockResolvedValue(undefined);
    const speaker = { roomId: 1, getCapabilityInstance: () => ({ emitSound }) } as unknown as Device;

    tv.television.setCurrentSource.mockRejectedValue(new Error('EHOSTUNREACH'));
    inHouse(tv);

    await setTelevisionSource(speaker, await findDevices(speaker, 'TELEVISION', ['tv']), 'BBC ONE');
    await new Promise(setImmediate);

    expect(emitSound).toHaveBeenCalledWith([{ text: "Sorry, I couldn't put BBC ONE on." }]);
  });

  it("says when it doesn't know the channel", async () => {
    const tv = fake('Lounge TV', 2, ['SWITCH', 'TELEVISION']);

    inHouse(tv);

    expect(await setTelevisionSource(satellite, await findDevices(satellite, 'TELEVISION', ['tv']), 'Dave')).toBe("I don't know a channel called Dave.");
    expect(tv.television.setCurrentSource).not.toHaveBeenCalled();
  });
});

describe('preheatOven', () => {
  it('turns on only the oven asked for', async () => {
    const oven = fake('Oven', 1, ['OVEN']);
    const microwave = fake('Microwave', 1, ['OVEN']);

    inHouse(oven, microwave);

    expect(await preheatOven(await findDevices(satellite, 'OVEN', ['microwave']))).toBe('Preheating the microwave.');
    expect(microwave.oven.setIsOn).toHaveBeenCalledWith(true);
    expect(oven.oven.setIsOn).not.toHaveBeenCalled();
  });

  it("leaves an oven that's already on alone", async () => {
    const oven = fake('Oven', 1, ['OVEN'], { ovenIsOn: true });

    inHouse(oven);

    expect(await preheatOven(await findDevices(satellite, 'OVEN', ['oven']))).toBe("The oven's already on.");
    expect(oven.oven.setIsOn).not.toHaveBeenCalled();
  });
});

describe('setMusicVolume', () => {
  it('sets the volume of the player in the room the speaker is in', async () => {
    const player = fake('Kitchen Player', 1, ['MEDIA_PLAYER']);

    inHouse(player, fake('Bedroom Player', 2, ['MEDIA_PLAYER']));

    expect(await setMusicVolume(satellite, 40, false, null)).toBe('OK.');
    expect(player.mediaPlayer.setVolume).toHaveBeenCalledWith(40);
  });

  it('keeps a relative change between 0 and 100', async () => {
    const player = fake('Bedroom Player', 2, ['MEDIA_PLAYER'], { volume: 95 });

    inHouse(player);

    await setMusicVolume(satellite, 10, true, 'bedroom');

    expect(player.mediaPlayer.setVolume).toHaveBeenCalledWith(100);
  });

  it("can't make a relative change without the current volume", async () => {
    const player = fake('Kitchen Player', 1, ['MEDIA_PLAYER'], { volume: null });

    inHouse(player);

    expect(await setMusicVolume(satellite, -10, true, null)).toBe("I don't know how loud it is now.");
    expect(player.mediaPlayer.setVolume).not.toHaveBeenCalled();
  });

  it("says when there's nothing to play music on in the room", async () => {
    inHouse(fake('Kitchen Player', 1, ['MEDIA_PLAYER']));

    expect(await setMusicVolume(satellite, 40, false, 'Bedroom')).toBe("There's nothing to play music on in the Bedroom.");
  });
});

describe('playMusic', () => {
  it('searches on the account asked for, in any case, and plays the result', async () => {
    const player = fake('Kitchen Player', 1, ['MEDIA_PLAYER']);

    inHouse(player);

    expect(await playMusic(satellite, 'song', 'track', 'SAM', null)).toBe('Playing Song by Band.');
    expect(player.mediaPlayer.searchMedia).toHaveBeenCalledWith('song', 'track', 'Sam', undefined);
    expect(player.mediaPlayer.playMedia).toHaveBeenCalledWith('media://song');
  });

  it("says when it doesn't know the account", async () => {
    const player = fake('Kitchen Player', 1, ['MEDIA_PLAYER']);

    inHouse(player);

    expect(await playMusic(satellite, 'song', 'track', 'Jo', null)).toBe("I don't know a Spotify account called Jo.");
    expect(player.mediaPlayer.searchMedia).not.toHaveBeenCalled();
  });

  it('plays on a group of speakers, which has no room, by its name', async () => {
    const player = fake('Kitchen Player', 1, ['MEDIA_PLAYER']);
    const group = fake('Upstairs', null, ['MEDIA_PLAYER']);

    inHouse(player, group);

    expect(await playMusic(satellite, 'song', 'track', null, 'upstairs')).toBe('Playing Song by Band.');
    expect(group.mediaPlayer.playMedia).toHaveBeenCalledWith('media://song');
    expect(player.mediaPlayer.playMedia).not.toHaveBeenCalled();
  });
});

describe('describeHome', () => {
  it('lists the rooms music can play in, and groups of speakers by name', async () => {
    inHouse(fake('Kitchen Player', 1, ['MEDIA_PLAYER']), fake('Upstairs', null, ['MEDIA_PLAYER']));

    expect(await describeHome(satellite)).toContain('Places music can play: Kitchen, Upstairs.');
  });
});
