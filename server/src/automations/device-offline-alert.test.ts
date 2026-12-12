type MockDevice = {
  name: string;
  getConnectivityCapability: () => { getIsConnectedEvent: () => Promise<{ end: Date | null } | null> };
};

const mockOfflineSince: Record<string, Date | null> = {};
const mockNotify = jest.fn();
const mockHandlers: Record<string, (event: unknown) => Promise<void>> = {};

function mockDevice(name: string): MockDevice {
  return {
    name,
    getConnectivityCapability: () => ({ getIsConnectedEvent: async () => ({ end: mockOfflineSince[name] ?? null }) })
  };
}

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ error: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Device: { findByNameOrError: async (name: string) => mockDevice(name) },
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onConnectivityIsConnectedEnd: (_filter: unknown, handler: (event: unknown) => Promise<void>) => { mockHandlers.end = handler; },
    onConnectivityIsConnectedStart: (_filter: unknown, handler: (event: unknown) => Promise<void>) => { mockHandlers.start = handler; }
  }
}));

import deviceOfflineAlert from './device-offline-alert';

const minutes = (n: number) => n * 60 * 1000;
const thermostat = mockDevice('Bedroom Thermostat');
const disconnect = () => mockHandlers.end({ end: new Date(), getDevice: async () => thermostat });
const reconnect = () => mockHandlers.start({ start: new Date(), getDevice: async () => thermostat });

describe('device-offline-alert', () => {
  const config = { devices: [{ deviceName: 'Bedroom Thermostat', delayMinutes: 60, audience: 'admins' as const }] };

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    mockNotify.mockClear();
    delete mockOfflineSince['Bedroom Thermostat'];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('alerts once a device has been offline for its delay', async () => {
    deviceOfflineAlert(config);
    await disconnect();

    await jest.advanceTimersByTimeAsync(minutes(59));
    expect(mockNotify).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(minutes(1));
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', audience: 'admins', message: 'Bedroom Thermostat has been offline since 08:00.' }));
  });

  it('says nothing about a device that reconnects within its delay', async () => {
    deviceOfflineAlert(config);
    await disconnect();
    await jest.advanceTimersByTimeAsync(minutes(30));
    await reconnect();

    await jest.advanceTimersByTimeAsync(minutes(60));
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('says a device is back online once it has been alerted on', async () => {
    deviceOfflineAlert(config);
    await disconnect();
    await jest.advanceTimersByTimeAsync(minutes(90));
    await reconnect();

    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({ severity: 'notice', message: 'Bedroom Thermostat is back online as of 09:30.' }));
  });

  it('alerts immediately with no delay', async () => {
    deviceOfflineAlert({ devices: [{ ...config.devices[0], delayMinutes: 0 }] });
    await disconnect();

    await jest.advanceTimersByTimeAsync(0);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Bedroom Thermostat has been offline since 08:00.' }));
  });

  it('alerts on startup for a device that went offline within its delay, at the end of that delay', async () => {
    mockOfflineSince['Bedroom Thermostat'] = new Date('2026-12-12T07:30:00Z');
    deviceOfflineAlert(config);

    await jest.advanceTimersByTimeAsync(minutes(29));
    expect(mockNotify).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(minutes(1));
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Bedroom Thermostat has been offline since 07:30.' }));
  });

  it('does not re-alert on startup for a device offline past its delay, but says when it is back', async () => {
    mockOfflineSince['Bedroom Thermostat'] = new Date('2026-12-12T06:00:00Z');
    deviceOfflineAlert(config);

    await jest.advanceTimersByTimeAsync(minutes(60));
    expect(mockNotify).not.toHaveBeenCalled();

    await reconnect();
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Bedroom Thermostat is back online as of 09:00.' }));
  });
});
