declare module 'tapo-lan' {
  interface TapoDeviceInfo {
    model: string;
    nickname: string;
    deviceOn: boolean;
  }

  class TapoDevice {
    model: string | null;
    online: boolean | null;
    last: {
      info?: TapoDeviceInfo;
      state?: boolean;
    };
    getInfo(): Promise<TapoDeviceInfo>;
    getState(): Promise<boolean>;
    setState(on: boolean): Promise<boolean>;
    turnOn(): Promise<boolean>;
    turnOff(): Promise<boolean>;
  }

  class Tapo {
    constructor(opts: { user: string; pass: string });
    connect(ip: string, opts?: { name?: string; port?: number; protocol?: 'auto' | 'klap' | 'tpap' }): Promise<TapoDevice>;
  }

  export { Tapo, TapoDevice };
}
