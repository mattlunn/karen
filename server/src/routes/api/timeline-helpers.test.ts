jest.mock('../../config', () => ({}));
jest.mock('../../models', () => ({
  Op: { in: Symbol('in') },
  Recording: { findAll: jest.fn() }
}));

import { Recording } from '../../models';
import type { BooleanEvent, Device } from '../../models';
import { getDeviceTimelineEvents } from './timeline-helpers';

const selector = {
  since: new Date('2026-12-09T00:00:00.000Z'),
  until: new Date('2026-12-10T00:00:00.000Z')
};

function segment(id: number, start: string, end: string | null): BooleanEvent {
  return { id, value: true, start: new Date(start), end: end === null ? null : new Date(end) } as BooleanEvent;
}

function fakeDevice(capabilities: string[], methods: Record<string, unknown>): Device {
  return {
    getCapabilities: () => capabilities,
    getCapabilityInstances: () => [{ id: null, name: null }],
    ...methods
  } as unknown as Device;
}

describe('getDeviceTimelineEvents', () => {
  it('reports a connectivity segment ending as the device going offline', async () => {
    const device = fakeDevice(['CONNECTIVITY'], {
      getConnectivityCapability: () => ({
        getIsConnectedHistory: async () => [segment(1, '2026-12-09T08:00:00.000Z', '2026-12-09T09:00:00.000Z')]
      })
    });

    expect(await getDeviceTimelineEvents(device, selector)).toEqual([
      { type: 'connectivity-online', timestamp: '2026-12-09T08:00:00.000Z', capability: 'CONNECTIVITY', instanceId: null, instanceName: null },
      { type: 'connectivity-offline', timestamp: '2026-12-09T09:00:00.000Z', capability: 'CONNECTIVITY', instanceId: null, instanceName: null }
    ]);
  });

  it('drops the start of a segment that began before the range', async () => {
    const device = fakeDevice(['LOCK'], {
      getLockCapability: () => ({
        getIsLockedHistory: async () => [segment(1, '2026-12-08T22:00:00.000Z', '2026-12-09T07:30:00.000Z')]
      })
    });

    expect(await getDeviceTimelineEvents(device, selector)).toEqual([
      { type: 'lock-unlocked', timestamp: '2026-12-09T07:30:00.000Z', capability: 'LOCK', instanceId: null, instanceName: null }
    ]);
  });

  it('attaches the recording of a motion event, and the zone it came from', async () => {
    jest.mocked(Recording.findAll).mockResolvedValue([{ id: 7, eventId: 2 }] as never);

    const device = fakeDevice(['MOTION_SENSOR'], {
      getCapabilityInstances: () => [{ id: 'zone-1', name: 'Hallway' }],
      getMotionSensorCapability: () => ({
        getHasMotionHistory: async () => [segment(2, '2026-12-09T10:00:00.000Z', null)]
      })
    });

    expect(await getDeviceTimelineEvents(device, selector)).toEqual([
      { type: 'motion-start', timestamp: '2026-12-09T10:00:00.000Z', recordingId: 7, capability: 'MOTION_SENSOR', instanceId: 'zone-1', instanceName: 'Hallway' }
    ]);
  });
});
