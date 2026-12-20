import type { FloorPlan, FloorPlanDeviceGroup, FloorPlanDoor, FloorPlanLine, FloorPlanPoint, FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';

export const WALL_THICKNESS = 24;

type Lighting = 'bright' | 'dim';

function getLighting(devices: (RestDeviceResponse | undefined)[]): Lighting | null {
  const brightnesses = devices.flatMap((device) => {
    const light = findCapability(device, 'LIGHT');

    return light?.isOn.value && !device?.icon ? [light.brightness.value ?? 100] : [];
  });

  if (brightnesses.length === 0) {
    return null;
  }

  return Math.max(...brightnesses) >= 60 ? 'bright' : 'dim';
}

export function getRoomLighting(room: FloorPlanRoom, deviceGroups: FloorPlanDeviceGroup[], devicesById: Map<number, RestDeviceResponse>): Lighting | null {
  if (room.roomId === null) {
    return null;
  }

  return getLighting(deviceGroups
    .flatMap((group) => group.devices)
    .filter(({ tint }) => !tint)
    .map(({ deviceId }) => devicesById.get(deviceId))
    .filter((device) => device?.roomId === room.roomId));
}

export function getLightTints(deviceGroups: FloorPlanDeviceGroup[], devicesById: Map<number, RestDeviceResponse>): { area: FloorPlanPoint[]; lighting: Lighting }[] {
  return deviceGroups.flatMap((group) => group.devices).flatMap(({ deviceId, tint }) => {
    const lighting = tint ? getLighting([devicesById.get(deviceId)]) : null;

    return tint && lighting ? [{ area: tint, lighting }] : [];
  });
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
export function getHeaderSpan(floor: FloorPlanPoint[], [headerX, headerY]: FloorPlanPoint): number {
  const y = headerY + 20;
  const crossings: number[] = [];

  for (let i = 0, j = floor.length - 1; i < floor.length; j = i++) {
    const [xi, yi] = floor[i];
    const [xj, yj] = floor[j];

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
