import { createStateDirectory, emptyStateDirectory, stopKaren } from '../testing/fake-restart';

const mockNotify = jest.fn();
const mockStateDirectory = createStateDirectory();
const mockHandlers: Record<string, (event: unknown) => Promise<void>> = {};
const mockIsConnected: boolean[] = [];

jest.mock('../state', () => {
  const { StateStore } = jest.requireActual('../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../config', () => ({}));
jest.mock('../logger', () => ({ error: jest.fn(), warn: jest.fn() }));
jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Device: {
    findByNameOrError: async (name: string) => ({
      name,
      getCapabilityInstances: () => mockIsConnected.map((isConnected) => ({ getIsConnectedEvent: async () => ({ hasEnded: () => !isConnected }) }))
    })
  },
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onConnectivityIsConnectedEnd: (_filter: unknown, handler: (event: unknown) => Promise<void>) => { mockHandlers.end = handler; },
    onConnectivityIsConnectedStart: (_filter: unknown, handler: (event: unknown) => Promise<void>) => { mockHandlers.start = handler; }
  }
}));

const minutes = (n: number) => n * 60 * 1000;

function disconnect(connection = 0) {
  mockIsConnected[connection] = false;

  return mockHandlers.end({ end: new Date() });
}

function reconnect(connection = 0) {
  mockIsConnected[connection] = true;

  return mockHandlers.start({ start: new Date() });
}

const config = { devices: [{ deviceName: 'Device A', delayMinutes: 60, audience: 'admins' as const }] };

function startKaren(parameters = config) {
  jest.isolateModules(() => {
    require('./device-offline-alert').default(parameters);
  });
}

describe('device-offline-alert', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    mockNotify.mockClear();
    mockIsConnected.splice(0, mockIsConnected.length, true);
    emptyStateDirectory(mockStateDirectory);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('alerts once a device has been offline for its delay', async () => {
    startKaren();
    await disconnect();

    await jest.advanceTimersByTimeAsync(minutes(59));
    expect(mockNotify).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(minutes(1));
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', audience: 'admins', message: 'Device A has been offline since 08:00.' }));
  });

  it('alerts when one of several integrations loses the device', async () => {
    mockIsConnected.push(true);
    startKaren();
    await disconnect(1);

    await jest.advanceTimersByTimeAsync(minutes(60));
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', message: 'Device A has been offline since 08:00.' }));
  });

  it('counts from the first integration to lose the device', async () => {
    mockIsConnected.push(true);
    startKaren();
    await disconnect(0);
    await jest.advanceTimersByTimeAsync(minutes(30));
    await disconnect(1);

    await jest.advanceTimersByTimeAsync(minutes(30));
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', message: 'Device A has been offline since 08:00.' }));
  });

  it('says a device is back online only once every integration reaches it again', async () => {
    mockIsConnected.push(true);
    startKaren();
    await disconnect(0);
    await disconnect(1);
    await jest.advanceTimersByTimeAsync(minutes(90));
    await reconnect(0);

    expect(mockNotify).toHaveBeenCalledTimes(1);

    await reconnect(1);
    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({ severity: 'notice', message: 'Device A is back online as of 09:30.' }));
  });

  it('says nothing about a device that reconnects within its delay', async () => {
    startKaren();
    await disconnect();
    await jest.advanceTimersByTimeAsync(minutes(30));
    await reconnect();

    await jest.advanceTimersByTimeAsync(minutes(60));
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('says a device is back online once it has been alerted on', async () => {
    startKaren();
    await disconnect();
    await jest.advanceTimersByTimeAsync(minutes(90));
    await reconnect();

    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({ severity: 'notice', message: 'Device A is back online as of 09:30.' }));
  });

  it('alerts immediately with no delay', async () => {
    startKaren({ devices: [{ ...config.devices[0], delayMinutes: 0 }] });
    await disconnect();

    await jest.advanceTimersByTimeAsync(0);
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Device A has been offline since 08:00.' }));
  });

  it('still alerts when Karen restarts during the delay', async () => {
    startKaren();
    await disconnect();
    await jest.advanceTimersByTimeAsync(minutes(30));

    stopKaren();
    startKaren();

    await jest.advanceTimersByTimeAsync(minutes(30));
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', message: 'Device A has been offline since 08:00.' }));
  });

  it('still says a device is back online when Karen restarted after alerting', async () => {
    startKaren();
    await disconnect();
    await jest.advanceTimersByTimeAsync(minutes(90));

    stopKaren();
    startKaren();
    await reconnect();

    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({ severity: 'notice', message: 'Device A is back online as of 09:30.' }));
  });
});
