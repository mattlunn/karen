import { createStateDirectory, emptyStateDirectory } from '../testing/fake-restart';

const mockNotify = jest.fn();
const mockStateDirectory = createStateDirectory();
let mockHandler: (event: unknown) => Promise<void>;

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
    onHeatPumpCurrentErrorChanged: (handler: (event: unknown) => Promise<void>) => { mockHandler = handler; }
  }
}));

const heatPump = { name: 'Heat Pump' };
const reportFault = (value: string) => mockHandler({ value, getDevice: async () => heatPump });

describe('heat-pump-fault', () => {
  beforeEach(() => {
    mockNotify.mockClear();
    emptyStateDirectory(mockStateDirectory);
    require('./heat-pump-fault').default({ audience: 'all' });
  });

  it('notifies of a heat pump fault, as Vaillant displays it', async () => {
    await reportFault('824');

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      audience: 'all',
      devices: [heatPump],
      message: 'The heat pump has reported fault F.824.'
    }));
  });

  it('pads short codes', async () => {
    await reportFault('22');

    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ message: 'The heat pump has reported fault F.022.' }));
  });

  it('notifies when a fault it reported clears', async () => {
    await reportFault('824');
    await reportFault('-');

    expect(mockNotify).toHaveBeenLastCalledWith(expect.objectContaining({
      severity: 'notice',
      message: '✅ The heat pump\'s fault F.824 has cleared.'
    }));
  });

  it('stays quiet when no fault was reported to clear', async () => {
    await reportFault('-');

    expect(mockNotify).not.toHaveBeenCalled();
  });
});
