import type { DeviceIcon, FloorPlan, FloorPlanDoor, FloorPlanPoint, RestDeviceResponse } from '../../api/types';
import { chooseClimateDetail, getDoorShape, getHeaderSpan, getLightTints, getRoomLighting } from './helpers';

function state<T>(value: T) {
  return { start: '', end: null, lastReported: '', value };
}

function light(id: number, isOn: boolean, brightness: number | null, icon: DeviceIcon | null, roomId: number): RestDeviceResponse {
  return {
    id,
    name: `Light ${id}`,
    manufacturer: '',
    model: '',
    provider: '',
    providerId: '',
    roomId,
    icon,
    lastSeen: '',
    capabilities: [{ type: 'LIGHT', isOn: state(isOn), brightness: state(brightness) }],
  } as unknown as RestDeviceResponse;
}

const devices = (...lights: RestDeviceResponse[]) => new Map(lights.map((device) => [device.id, device]));

const square = (x: number, y: number, size: number): [number, number][] => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];

const plan = {
  rooms: [
    { name: 'Left', roomId: 1, floor: square(0, 0, 100) },
    { name: 'Right', roomId: 2, floor: square(100, 0, 100) },
  ],
  deviceGroups: [
    { at: [50, 50], direction: 'horizontal', devices: [{ deviceId: 1 }] },
    { at: [150, 50], direction: 'horizontal', devices: [{ deviceId: 2 }, { deviceId: 3 }, { deviceId: 4, tint: square(150, 50, 20) }] },
  ],
} as unknown as FloorPlan;

describe('getRoomLighting', () => {
  it('goes by the brightest light on in the room, leaving out tinted lights and lights with their own icon', () => {
    const [left, right] = plan.rooms;

    expect(getRoomLighting(left, plan.deviceGroups, devices(light(1, true, 40, null, 1)))).toBe('dim');
    expect(getRoomLighting(right, plan.deviceGroups, devices(light(2, false, null, null, 2), light(3, true, null, 'star', 2), light(4, true, null, null, 2)))).toBeNull();
    expect(getRoomLighting(right, plan.deviceGroups, devices(light(2, true, 20, null, 2), light(3, true, 90, null, 2)))).toBe('bright');
  });
});

describe('getLightTints', () => {
  it('lights only its own area for a light with a tint', () => {
    expect(getLightTints(plan.deviceGroups, devices(light(4, true, 30, null, 2)))).toEqual([{ area: square(150, 50, 20), lighting: 'dim' }]);
    expect(getLightTints(plan.deviceGroups, devices(light(4, false, null, null, 2)))).toEqual([]);
  });
});

describe('getDoorShape', () => {
  it('swings a door in the top wall up and out of the house', () => {
    const door: FloorPlanDoor = { deviceId: 1, wall: 'top', from: 100, to: 190, wallLine: 150, hinge: 'from' };
    const shape = getDoorShape(door);

    expect(shape.gap).toEqual([100, 150, 190, 150]);
    expect(shape.hinge).toEqual([100, 138]);
    expect(shape.leaf).toEqual([100, 138, 100, 48]);
    expect(shape.swingArc).toBe('M190 138A90 90 0 0 0 100 48');
  });

  it('swings a door in the right wall out to the right from its far hinge', () => {
    const door: FloorPlanDoor = { deviceId: 1, wall: 'right', from: 930, to: 1020, wallLine: 1918, hinge: 'to' };
    const shape = getDoorShape(door);

    expect(shape.gap).toEqual([1918, 930, 1918, 1020]);
    expect(shape.leaf).toEqual([1930, 1020, 2020, 1020]);
    expect(shape.swingArc).toBe('M1930 930A90 90 0 0 1 2020 1020');
  });
});

describe('getHeaderSpan', () => {
  it('measures from the header to the wall on its right, below the header', () => {
    const lShape: FloorPlanPoint[] = [[0, 0], [300, 0], [300, 10], [100, 10], [100, 100], [0, 100]];

    expect(getHeaderSpan(lShape, [0, 0])).toBe(100);
  });
});

describe('chooseClimateDetail', () => {
  const widths = { temperature: 40, target: 30, humidity: 30 };

  it('drops the humidity before the target', () => {
    expect(chooseClimateDetail(widths, 100)).toBe('all');
    expect(chooseClimateDetail(widths, 99)).toBe('withoutHumidity');
    expect(chooseClimateDetail(widths, 69)).toBe('temperatureOnly');
  });
});
