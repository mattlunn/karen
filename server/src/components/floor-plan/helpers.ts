import type { FloorPlan, FloorPlanDoor, FloorPlanLine, FloorPlanPoint, FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';

export const WALL_THICKNESS = 24;

export function isInside([x, y]: FloorPlanPoint, polygon: FloorPlanPoint[]): boolean {
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];

    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }

  return inside;
}

export function findRoomAt(plan: FloorPlan, point: FloorPlanPoint): FloorPlanRoom | undefined {
  return plan.rooms.find((room) => isInside(point, room.floor));
}

export interface LightTint {
  area: FloorPlanPoint[];
  isBright: boolean;
}

// Brighter tints come last, so they paint over dimmer lights in the same area.
export function getLightTints(plan: FloorPlan, devicesById: Map<number, RestDeviceResponse>): LightTint[] {
  const tints: (LightTint & { brightness: number })[] = [];

  for (const group of plan.deviceGroups) {
    for (const { deviceId, tint } of group.devices) {
      const device = devicesById.get(deviceId);
      const light = findCapability(device, 'LIGHT');
      const area = tint ?? findRoomAt(plan, group.at)?.floor;

      if (!light?.isOn.value || !area || device?.icon) {
        continue;
      }

      const brightness = light.brightness.value ?? 100;

      tints.push({ area, brightness, isBright: brightness >= 60 });
    }
  }

  return tints.sort((a, b) => a.brightness - b.brightness).map(({ area, isBright }) => ({ area, isBright }));
}

export interface DoorShape {
  gap: FloorPlanLine;
  hinge: FloorPlanPoint;
  leaf: FloorPlanLine;
  swingArc: string;
}

// Doors open outwards: the leaf swings 90° about its hinge, out from the wall's outside face.
export function getDoorShape(door: FloorPlanDoor): DoorShape {
  const isHorizontal = door.wall === 'top' || door.wall === 'bottom';
  const outward = door.wall === 'top' || door.wall === 'left' ? -1 : 1;
  const face = door.wallLine + outward * (WALL_THICKNESS / 2);
  const hingeAt = door.hinge === 'from' ? door.from : door.to;
  const latchAt = door.hinge === 'from' ? door.to : door.from;
  const width = door.to - door.from;
  const toPoint = (along: number, across: number): FloorPlanPoint => isHorizontal ? [along, across] : [across, along];
  const hinge = toPoint(hingeAt, face);
  const latch = toPoint(latchAt, face);
  const open = toPoint(hingeAt, face + outward * width);
  const cross = (latch[0] - hinge[0]) * (open[1] - hinge[1]) - (latch[1] - hinge[1]) * (open[0] - hinge[0]);

  return {
    gap: isHorizontal ? [door.from, door.wallLine, door.to, door.wallLine] : [door.wallLine, door.from, door.wallLine, door.to],
    hinge,
    leaf: [...hinge, ...open],
    swingArc: `M${latch[0]} ${latch[1]}A${width} ${width} 0 0 ${cross > 0 ? 1 : 0} ${open[0]} ${open[1]}`,
  };
}

export interface RoomClimate {
  temperature: number;
  target: number | null;
  isHeating: boolean;
  humidity: number | null;
}

export function getRoomClimate(device: RestDeviceResponse | undefined): RoomClimate | null {
  const thermostat = findCapability(device, 'THERMOSTAT');
  const temperature = thermostat?.currentTemperature.value ?? findCapability(device, 'TEMPERATURE_SENSOR')?.currentTemperature.value;

  if (temperature === null || temperature === undefined) {
    return null;
  }

  return {
    temperature,
    target: thermostat?.targetTemperature.value ?? null,
    isHeating: thermostat?.isHeating.value === true,
    humidity: findCapability(device, 'HUMIDITY_SENSOR')?.humidity.value ?? null,
  };
}

// The room's floor from the header's x to the wall on its right, a little below the header's corner.
export function getHeaderSpan(room: FloorPlanRoom): number {
  const [headerX, headerY] = room.header;
  const y = headerY + 20;
  const crossings: number[] = [];

  for (let i = 0, j = room.floor.length - 1; i < room.floor.length; j = i++) {
    const [xi, yi] = room.floor[i];
    const [xj, yj] = room.floor[j];

    if ((yi > y) !== (yj > y)) {
      crossings.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
  }

  const right = crossings.filter((x) => x > headerX).sort((a, b) => a - b)[0] ?? headerX;

  return right - headerX;
}

export type ClimateDetail = 'all' | 'withoutHumidity' | 'temperatureOnly';

export function chooseClimateDetail(widths: { temperature: number; target: number; humidity: number }, available: number): ClimateDetail {
  if (widths.temperature + widths.target + widths.humidity <= available) {
    return 'all';
  }

  if (widths.temperature + widths.target <= available) {
    return 'withoutHumidity';
  }

  return 'temperatureOnly';
}

export function getOpenDoorPoints(plan: FloorPlan, devicesById: Map<number, RestDeviceResponse>): FloorPlanPoint[] {
  return plan.doors
    .filter((door) => findCapability(devicesById.get(door.deviceId), 'CONTACT_SENSOR')?.isOpen.value === true)
    .map((door) => {
      const [x1, y1, x2, y2] = getDoorShape(door).gap;

      return [(x1 + x2) / 2, (y1 + y2) / 2];
    });
}
