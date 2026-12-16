import { createStateDirectory, emptyStateDirectory } from '../testing/fake-restart';

const mockNotify = jest.fn();
const mockStateDirectory = createStateDirectory();
const mockHandlers: Record<string, (event: unknown) => Promise<void>> = {};

jest.mock('../state', () => {
  const { StateStore } = jest.requireActual('../state');

  return { __esModule: true, default: new StateStore(mockStateDirectory) };
});

jest.mock('../helpers/newrelic', () => ({ createBackgroundTransaction: (_name: string, cb: unknown) => cb }));
jest.mock('../models', () => ({
  Log: { notify: (...args: unknown[]) => mockNotify(...args) }
}));
jest.mock('../models/capabilities', () => ({
  DeviceCapabilityEvents: {
    onHeatPumpHeatPumpCurrentErrorChanged: (handler: (event: unknown) => Promise<void>) => { mockHandlers.heatPump = handler; },
    onHeatPumpControllerCurrentErrorChanged: (handler: (event: unknown) => Promise<void>) => { mockHandlers.controller = handler; }
  }
}));

const heatPump = { name: 'Heat Pump' };
const reportHeatPumpFaults = (value: string) => mockHandlers.heatPump({ value, getDevice: async () => heatPump });
const reportControllerFaults = (value: string) => mockHandlers.controller({ value, getDevice: async () => heatPump });

describe('heat-pump-fault', () => {
  beforeEach(() => {
    mockNotify.mockClear();
    emptyStateDirectory(mockStateDirectory);
    require('./heat-pump-fault').default({ audience: 'all' });
  });

  it('notifies of a heat pump fault, as Vaillant displays it', async () => {
    await reportHeatPumpFaults('824;-;-;-;-');

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      audience: 'all',
      devices: [heatPump],
      message: 'The heat pump has reported fault F.824.'
    }));
  });

  it('lists every active fault, padding short codes', async () => {
    await reportControllerFaults('22;1117;-;-;-');

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: 'The heating controller has reported fault F.022, F.1117.' }));
  });

  it('notifies when a fault it reported clears', async () => {
    await reportHeatPumpFaults('824;-;-;-;-');
    await reportHeatPumpFaults('-;-;-;-;-');

    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({
      severity: 'notice',
      message: '✅ The heat pump\'s fault F.824 has cleared.'
    }));
  });

  it('stays quiet when no faults were reported to clear', async () => {
    await reportHeatPumpFaults('-;-;-;-;-');

    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('keeps the heat pump and controller faults apart', async () => {
    await reportHeatPumpFaults('824;-;-;-;-');
    await reportControllerFaults('-;-;-;-;-');

    expect(mockNotify).toHaveBeenCalledTimes(1);
  });
});
