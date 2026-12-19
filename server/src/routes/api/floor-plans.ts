import express from 'express';
import config from '../../config';
import type { FloorPlan, FloorPlanLine, FloorPlanPoint, FloorPlansApiResponse } from '../../api/types';

const router = express.Router();

const point = ([x, y]: readonly number[]): FloorPlanPoint => [x, y];
const line = ([x1, y1, x2, y2]: readonly number[]): FloorPlanLine => [x1, y1, x2, y2];

router.get<Record<string, never>, FloorPlansApiResponse>('/', (req, res) => {
  const floorPlans: FloorPlan[] = (config.floor_plans ?? []).map((plan) => {
    const [x, y, width, height] = plan.view_box;

    return {
      name: plan.name,
      viewBox: [x, y, width, height],
      walls: {
        outer: plan.walls.outer.map(point),
        inner: plan.walls.inner.map(point),
        interior: plan.walls.interior.map(line),
      },
      windows: plan.windows.map(line),
      mullions: plan.mullions.map(line),
      outdoor: plan.outdoor.map((area) => area.map(point)),
      fixtures: plan.fixtures.map(({ kind, path }) => ({ kind, path })),
      rooms: plan.rooms.map((room) => ({
        name: room.name,
        roomId: room.room_id,
        climateDeviceId: room.climate_device_id,
        floor: room.floor.map(point),
        header: point(room.header),
        surface: room.surface,
      })),
      doors: plan.doors.map((door) => ({
        deviceId: door.device_id,
        wall: door.wall,
        from: door.from,
        to: door.to,
        wallLine: door.wall_line,
        hinge: door.hinge,
      })),
      candleBridges: plan.candle_bridges.map((bridge) => ({
        deviceId: bridge.device_id,
        window: line(bridge.window),
      })),
      deviceGroups: plan.device_groups.map((group) => ({
        at: point(group.at),
        direction: group.direction,
        devices: group.devices.map((device) => ({
          deviceId: device.device_id,
          icon: device.icon,
          tint: device.tint?.map(point),
        })),
      })),
    };
  });

  res.json({ floorPlans });
});

export default router;
