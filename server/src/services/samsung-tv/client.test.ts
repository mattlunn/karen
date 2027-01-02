import { EventEmitter } from 'events';
import SamsungTvClient from './client';

const mockTv: { power: string; keyWorks: boolean; wakes: boolean; keys: string[]; packets: { packet: Buffer; port: number; host: string }[]; urls: URL[]; events: object[] } = {
  power: 'on', keyWorks: true, wakes: true, keys: [], packets: [], urls: [], events: []
};

jest.mock('../../helpers/sleep', () => ({
  __esModule: true,
  default: (ms: number) => {
    jest.setSystemTime(Date.now() + ms);
    return Promise.resolve();
  }
}));

jest.mock('dgram', () => ({
  createSocket: () => ({
    send: (packet: Buffer, port: number, host: string, callback: () => void) => {
      mockTv.packets.push({ packet, port, host });

      if (mockTv.wakes) {
        mockTv.power = 'on';
      }

      callback();
    },
    close: jest.fn()
  })
}));

class MockSocket extends EventEmitter {
  constructor(url: URL) {
    super();
    mockTv.urls.push(url);
    process.nextTick(() => mockTv.events.forEach((event) => this.emit('message', JSON.stringify(event))));
  }

  send(message: string) {
    mockTv.keys.push(JSON.parse(message).params.DataOfCmd);

    if (mockTv.keyWorks) {
      mockTv.power = mockTv.power === 'on' ? 'standby' : 'on';
    }
  }

  close() {}
  terminate() {}
}

jest.mock('ws', () => ({ __esModule: true, default: jest.fn((url: URL) => new MockSocket(url)) }));

function buildClient(token: string | null = 'old-token') {
  return new SamsungTvClient('tv', 'aa:bb:cc:dd:ee:ff', 'wake', 5000, token);
}

describe('SamsungTvClient', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    Object.assign(mockTv, { power: 'on', keyWorks: true, wakes: true, keys: [], packets: [], urls: [], events: [{ event: 'ms.channel.connect', data: {} }] });

    jest.spyOn(global, 'fetch').mockImplementation(async () => {
      if (mockTv.power === 'unreachable') {
        throw new TypeError('fetch failed');
      }

      return new Response(JSON.stringify({ device: { PowerState: mockTv.power } }));
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each([['on', true], ['standby', false], ['unreachable', false]])('reads %s as isOn = %s', async (power, isOn) => {
    mockTv.power = power;

    expect(await buildClient().getIsOn()).toBe(isOn);
  });

  it('presses power to turn off', async () => {
    await buildClient().setIsOn(false);

    expect(mockTv).toMatchObject({ power: 'standby', keys: ['KEY_POWER'] });
  });

  it.each([['standby', false], ['unreachable', false], ['on', true]])('sends nothing when the TV is %s and isOn is set to %s', async (power, isOn) => {
    mockTv.power = power;
    await buildClient().setIsOn(isOn);

    expect(mockTv).toMatchObject({ keys: [], packets: [] });
  });

  it('wakes a sleeping TV with a magic packet, without pressing power', async () => {
    mockTv.power = 'unreachable';
    await buildClient().setIsOn(true);

    const [{ packet, port, host }] = mockTv.packets;

    expect({ port, host }).toEqual({ port: 9, host: 'wake' });
    expect(packet.toString('hex')).toBe('ffffffffffff' + 'aabbccddeeff'.repeat(16));
    expect(mockTv.keys).toEqual([]);
  });

  it('presses power when the magic packet leaves the TV in standby', async () => {
    Object.assign(mockTv, { power: 'standby', wakes: false });
    await buildClient().setIsOn(true);

    expect(mockTv).toMatchObject({ power: 'on', keys: ['KEY_POWER'] });
  });

  it('fails when the TV ignores being turned off', async () => {
    mockTv.keyWorks = false;

    await expect(buildClient().setIsOn(false)).rejects.toThrow('did not turn off');
  });

  it('fails when the TV never wakes', async () => {
    Object.assign(mockTv, { power: 'unreachable', wakes: false });

    await expect(buildClient().setIsOn(true)).rejects.toThrow('did not turn on');
  });

  it('keeps the token the TV issues when it is paired', async () => {
    mockTv.events = [{ event: 'ms.channel.connect', data: { token: 'new-token' } }];

    const client = buildClient(null);

    await client.setIsOn(false);

    expect(mockTv.urls[0].searchParams.has('token')).toBe(false);
    expect(client.token).toBe('new-token');
  });

  it('fails when the TV refuses the connection', async () => {
    mockTv.events = [{ event: 'ms.channel.unauthorized' }];

    await expect(buildClient().setIsOn(false)).rejects.toThrow('refused the connection');
  });
});
