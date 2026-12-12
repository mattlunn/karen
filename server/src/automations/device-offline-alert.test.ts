const mockNotify = jest.fn();
const mockHandlers: Record<string, (event: unknown) => Promise<void>> = {};

jest.mock('../config', () => ({}));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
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
const thermostat = { name: 'Bedroom Thermostat' };
const disconnect = () => mockHandlers.end({ end: new Date(), getDevice: async () => thermostat });
const reconnect = () => mockHandlers.start({ start: new Date(), getDevice: async () => thermostat });

describe('device-offline-alert', () => {
  const config = { devices: [{ deviceName: 'Bedroom Thermostat', delayMinutes: 60, audience: 'admins' as const }] };

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    mockNotify.mockClear();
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

});
