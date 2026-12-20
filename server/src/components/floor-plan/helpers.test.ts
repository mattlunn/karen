import type { DeviceIcon, FloorPlan, FloorPlanDoor, RestDeviceResponse } from '../../api/types';
import { chooseClimateDetail, findRoomAt, getDoorShape, getHeaderSpan, getLightTints, isInside } from './helpers';

function state<T>(value: T) {
  return { start: '', end: null, lastReported: '', value };
}

function light(id: number, isOn: boolean, brightness: number | null = null, icon: DeviceIcon | null = null): RestDeviceResponse {
  return {
    id,
    name: `Light ${id}`,
    manufacturer: '',
    model: '',
    provider: '',
    providerId: '',
    roomId: null,
    icon,
    lastSeen: '',
    capabilities: [{ type: 'LIGHT', isOn: state(isOn), brightness: state(brightness) }],
  } as unknown as RestDeviceResponse;
}

const square = (x: number, y: number, size: number): [number, number][] => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];

const plan = {
  rooms: [
    { name: 'Left', floor: square(0, 0, 100) },
    { name: 'Right', floor: square(100, 0, 100) },
  ],
  deviceGroups: [
    { at: [50, 50], direction: 'horizontal', devices: [{ deviceId: 1 }] },
    { at: [150, 50], direction: 'horizontal', devices: [{ deviceId: 2 }, { deviceId: 3 }] },
    { at: [150, 80], direction: 'horizontal', devices: [{ deviceId: 4, tint: square(100, 50, 50) }] },
  ],
} as unknown as FloorPlan;

describe('isInside', () => {
  it('finds points inside an L-shaped polygon and not in its notch', () => {
    const shape: [number, number][] = [[0, 0], [100, 0], [100, 50], [50, 50], [50, 100], [0, 100]];

    expect(isInside([25, 75], shape)).toBe(true);
    expect(isInside([75, 25], shape)).toBe(true);
    expect(isInside([75, 75], shape)).toBe(false);
  });
});

describe('findRoomAt', () => {
  it('returns the room containing the point', () => {
    expect(findRoomAt(plan, [150, 10])?.name).toBe('Right');
    expect(findRoomAt(plan, [250, 10])).toBeUndefined();
  });
});

describe('getLightTints', () => {
  it('tints the room of each light that is on, dimmest first', () => {
    const devices = new Map([light(1, true, 40), light(2, true, 90), light(3, true, null, 'candles'), light(4, false)].map((d) => [d.id, d]));

    expect(getLightTints(plan, devices)).toEqual([
      { area: square(0, 0, 100), isBright: false },
      { area: square(100, 0, 100), isBright: true },
    ]);
  });

  it('uses a light\'s own tint area when it has one', () => {
    const devices = new Map([light(4, true)].map((d) => [d.id, d]));

    expect(getLightTints(plan, devices)).toEqual([{ area: square(100, 50, 50), isBright: true }]);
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
    const lShape = { header: [0, 0], floor: [[0, 0], [300, 0], [300, 10], [100, 10], [100, 100], [0, 100]] } as unknown as FloorPlan['rooms'][number];

    expect(getHeaderSpan(lShape)).toBe(100);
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
