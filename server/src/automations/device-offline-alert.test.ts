type MockDevice = {
  id: number;
  name: string;
  getCapabilities: () => string[];
  getConnectivityCapability: () => { getIsConnectedEvent: () => Promise<{ end: Date | null } | null> };
};

let mockDevices: MockDevice[] = [];
const mockNotify = jest.fn();
const mockHandlers: Record<string, (event: unknown) => Promise<void>> = {};

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ error: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Device: { findAll: async () => mockDevices },
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));
jest.mock('../models/capabilities', () => ({
  capabilityNames: ['THERMOSTAT', 'ALARM_SENSOR'],
  DeviceCapabilityEvents: {
    onConnectivityIsConnectedEnd: (_filter: unknown, handler: (event: unknown) => Promise<void>) => { mockHandlers.end = handler; },
    onConnectivityIsConnectedStart: (_filter: unknown, handler: (event: unknown) => Promise<void>) => { mockHandlers.start = handler; }
  }
}));

import deviceOfflineAlert, { parameters } from './device-offline-alert';

function mockDevice(id: number, name: string, capabilities: string[], offlineSince: Date | null = null): MockDevice {
  return {
    id,
    name,
    getCapabilities: () => capabilities,
    getConnectivityCapability: () => ({ getIsConnectedEvent: async () => ({ end: offlineSince }) })
  };
}

const minutes = (n: number) => n * 60 * 1000;

describe('device-offline-alert', () => {
  const thermostat = mockDevice(1, 'Bedroom Thermostat', ['THERMOSTAT']);
  const fireAlarm = mockDevice(2, 'Fire Alarm', ['ALARM_SENSOR']);
  const config = parameters.parse({
    alerts: [
      { deviceName: 'Fire Alarm', delayMinutes: 0, audience: 'all' },
      { capability: 'THERMOSTAT', delayMinutes: 60, audience: 'admins' }
    ]
  });

  const disconnect = (device: MockDevice) => mockHandlers.end({ end: new Date(), getDevice: async () => device });
  const reconnect = (device: MockDevice) => mockHandlers.start({ start: new Date(), getDevice: async () => device });

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    mockNotify.mockClear();
    mockDevices = [];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('alerts once a device has been offline for its delay', async () => {
    deviceOfflineAlert(config);
    await disconnect(thermostat);

    await jest.advanceTimersByTimeAsync(minutes(59));
    expect(mockNotify).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(minutes(1));
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', audience: 'admins', message: 'Bedroom Thermostat has been offline since 08:00.' }));
  });

  it('says nothing about a device that reconnects within its delay', async () => {
    deviceOfflineAlert(config);
    await disconnect(thermostat);
    await jest.advanceTimersByTimeAsync(minutes(30));
    await reconnect(thermostat);

    await jest.advanceTimersByTimeAsync(minutes(60));
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('says a device is back online once it has been alerted on', async () => {
    deviceOfflineAlert(config);
    await disconnect(thermostat);
    await jest.advanceTimersByTimeAsync(minutes(90));
    await reconnect(thermostat);

    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({ severity: 'notice', message: 'Bedroom Thermostat is back online as of 09:30.' }));
  });

  it('uses a device-specific alert ahead of a capability-wide one', async () => {
    const fireAlarmThermostat = mockDevice(3, 'Fire Alarm', ['THERMOSTAT']);

    deviceOfflineAlert(config);
    await disconnect(fireAlarmThermostat);

    await jest.advanceTimersByTimeAsync(0);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ audience: 'all' }));
  });

  it('alerts on startup for a device that went offline within its delay, at the end of that delay', async () => {
    mockDevices = [mockDevice(1, 'Bedroom Thermostat', ['THERMOSTAT'], new Date('2026-12-12T07:30:00Z'))];

    deviceOfflineAlert(config);

    await jest.advanceTimersByTimeAsync(minutes(29));
    expect(mockNotify).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(minutes(1));
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Bedroom Thermostat has been offline since 07:30.' }));
  });

  it('does not re-alert on startup for a device offline past its delay, but says when it is back', async () => {
    const offlineThermostat = mockDevice(1, 'Bedroom Thermostat', ['THERMOSTAT'], new Date('2026-12-12T06:00:00Z'));

    mockDevices = [offlineThermostat, fireAlarm];
    deviceOfflineAlert(config);

    await jest.advanceTimersByTimeAsync(minutes(60));
    expect(mockNotify).not.toHaveBeenCalled();

    await reconnect(offlineThermostat);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Bedroom Thermostat is back online as of 09:00.' }));
  });

  it('rejects an unknown capability', () => {
    expect(parameters.safeParse({ alerts: [{ capability: 'THERMOSTATS', delayMinutes: 60, audience: 'admins' }] }).success).toBe(false);
  });
});
