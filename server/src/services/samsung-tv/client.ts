import dgram from 'dgram';
import ws from 'ws';
import dayjs from '../../dayjs';
import sleep from '../../helpers/sleep';

type PowerState = 'on' | 'standby' | 'unreachable';

const PAIRING_TIMEOUT_MS = 30000;
const POWER_CHANGE_TIMEOUT_MS = 8000;
const POWER_CHECK_INTERVAL_MS = 1000;
const WAKE_ON_LAN_PORT = 9;

export default class SamsungTvClient {
  #host: string;
  #mac: string;
  #wakeHost: string;
  #timeoutMs: number;
  #token: string | null;

  constructor(host: string, mac: string, wakeHost: string, timeoutMs: number, token: string | null) {
    this.#host = host;
    this.#mac = mac;
    this.#wakeHost = wakeHost;
    this.#timeoutMs = timeoutMs;
    this.#token = token;
  }

  get token(): string | null {
    return this.#token;
  }

  async getIsOn(): Promise<boolean> {
    return await this.#getPowerState() === 'on';
  }

  async setIsOn(isOn: boolean): Promise<void> {
    if (await this.getIsOn() === isOn) {
      return;
    }

    if (isOn) {
      await this.#turnOn();
    } else {
      await this.#pressPower();

      if (!await this.#waitUntil((state) => state !== 'on')) {
        throw new Error(`Samsung TV ${this.#host} did not turn off`);
      }
    }
  }

  async getVolume(): Promise<number> {
    return Number(await this.#callRenderingControl('GetVolume', '<Channel>Master</Channel>', 'CurrentVolume'));
  }

  async setVolume(volume: number): Promise<void> {
    await this.#callRenderingControl('SetVolume', `<Channel>Master</Channel><DesiredVolume>${volume}</DesiredVolume>`);
  }

  async getIsMuted(): Promise<boolean> {
    return await this.#callRenderingControl('GetMute', '<Channel>Master</Channel>', 'CurrentMute') === '1';
  }

  async setIsMuted(isMuted: boolean): Promise<void> {
    await this.#callRenderingControl('SetMute', `<Channel>Master</Channel><DesiredMute>${Number(isMuted)}</DesiredMute>`);
  }

  async #turnOn(): Promise<void> {
    if (await this.#waitUntil((state) => state === 'on', () => this.#sendWakeOnLan())) {
      return;
    }

    // The power key is a toggle, so it's only safe to press once the TV says it's in standby.
    if (await this.#getPowerState() === 'standby') {
      await this.#pressPower();
    }

    if (!await this.#waitUntil((state) => state === 'on')) {
      throw new Error(`Samsung TV ${this.#host} did not turn on`);
    }
  }

  // The TV drops off the network shortly after it's switched off, so unreachable is its normal "off".
  async #getPowerState(): Promise<PowerState> {
    let res: Response;

    try {
      res = await fetch(`http://${this.#host}:8001/api/v2/`, { signal: AbortSignal.timeout(this.#timeoutMs) });
    } catch {
      return 'unreachable';
    }

    if (!res.ok) {
      throw new Error(`Samsung TV ${this.#host} status HTTP ${res.status}`);
    }

    const { device } = await res.json() as { device: { PowerState: PowerState } };

    return device.PowerState;
  }

  async #waitUntil(isDone: (state: PowerState) => boolean, beforeEachCheck?: () => Promise<void>): Promise<boolean> {
    const deadline = dayjs().add(POWER_CHANGE_TIMEOUT_MS, 'millisecond');

    while (dayjs().isBefore(deadline)) {
      await beforeEachCheck?.();
      await sleep(POWER_CHECK_INTERVAL_MS);

      if (isDone(await this.#getPowerState())) {
        return true;
      }
    }

    return false;
  }

  async #sendWakeOnLan(): Promise<void> {
    const packet = Buffer.concat([
      Buffer.alloc(6, 0xff),
      ...Array(16).fill(Buffer.from(this.#mac.replaceAll(':', ''), 'hex'))
    ]);
    const socket = dgram.createSocket('udp4');

    try {
      await new Promise<void>((resolve, reject) => {
        socket.send(packet, WAKE_ON_LAN_PORT, this.#wakeHost, (error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    } finally {
      socket.close();
    }
  }

  async #pressPower(): Promise<void> {
    const socket = await this.#connect();

    try {
      // The TV ignores a key sent as soon as it accepts the connection, or one followed immediately by a close.
      await sleep(500);
      socket.send(JSON.stringify({
        method: 'ms.remote.control',
        params: { Cmd: 'Click', DataOfCmd: 'KEY_POWER', Option: 'false', TypeOfRemote: 'SendRemoteKey' }
      }));
      await sleep(500);
    } finally {
      socket.close();
    }
  }

  // Without a token, the TV asks whoever is watching to allow Karen, and then issues one.
  #connect(): Promise<ws> {
    const url = new URL(`wss://${this.#host}:8002/api/v2/channels/samsung.remote.control`);

    url.searchParams.set('name', Buffer.from('Karen').toString('base64'));

    if (this.#token !== null) {
      url.searchParams.set('token', this.#token);
    }

    const timeoutMs = this.#token === null ? PAIRING_TIMEOUT_MS : this.#timeoutMs;

    return new Promise((resolve, reject) => {
      // The TV's certificate is self-signed.
      const socket = new ws(url, { rejectUnauthorized: false });
      const fail = (error: Error) => {
        clearTimeout(timer);
        reject(error);
        socket.terminate();
      };
      const timer = setTimeout(
        () => fail(new Error(`Samsung TV ${this.#host} did not accept the connection`)),
        timeoutMs
      );

      socket.on('error', fail);
      socket.on('close', () => fail(new Error(`Samsung TV ${this.#host} closed the connection`)));
      socket.on('message', (message) => {
        const { event, data } = JSON.parse(message.toString()) as { event: string; data?: { token?: string } };

        if (event === 'ms.channel.connect') {
          clearTimeout(timer);
          this.#token = data?.token ?? this.#token;
          resolve(socket);
        } else if (event === 'ms.channel.unauthorized') {
          fail(new Error(`Samsung TV ${this.#host} refused the connection`));
        }
      });
    });
  }

  async #callRenderingControl(action: string, args: string, resultName?: string): Promise<string> {
    const service = 'urn:schemas-upnp-org:service:RenderingControl:1';
    const res = await fetch(`http://${this.#host}:9197/upnp/control/RenderingControl1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        'SOAPACTION': `"${service}#${action}"`
      },
      body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${service}"><InstanceID>0</InstanceID>${args}</u:${action}></s:Body></s:Envelope>`,
      signal: AbortSignal.timeout(this.#timeoutMs)
    });

    if (!res.ok) {
      throw new Error(`Samsung TV ${this.#host} ${action} HTTP ${res.status}`);
    }

    const body = await res.text();

    if (resultName === undefined) {
      return body;
    }

    const match = body.match(new RegExp(`<${resultName}>([^<]*)</${resultName}>`));

    if (match === null) {
      throw new Error(`Samsung TV ${this.#host} ${action} returned no ${resultName}`);
    }

    return match[1];
  }
}
