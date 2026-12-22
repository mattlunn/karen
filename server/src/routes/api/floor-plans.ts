import express from 'express';
import config from '../../config';
import type { FloorPlan, FloorPlanLine, FloorPlanPoint, FloorPlansApiResponse } from '../../api/types';

const router = express.Router();

const point = ([x, y]: readonly number[]): FloorPlanPoint => [x, y];
const line = ([x1, y1, x2, y2]: readonly number[]): FloorPlanLine => [x1, y1, x2, y2];

router.get<Record<string, never>, FloorPlansApiResponse>('/', (req, res) => {
  const floorPlans: FloorPlan[] = config.floor_plans.map((plan) => {
    const [x, y, width, height] = plan.view_box;

    return {
      name: plan.name,
      viewBox: [x, y, width, height],
      walls: {
        exteriorOutside: plan.walls.exterior_outside.map(point),
        exteriorInside: plan.walls.exterior_inside.map(point),
        interior: plan.walls.interior.map(line),
      },
      windows: plan.windows.map(line),
      fixtures: plan.fixtures.map(({ kind, path, fill }) => ({ kind, path, fill })),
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
      deviceGroups: plan.device_groups.map((group) => ({
        at: point(group.at),
        direction: group.direction,
        devices: group.devices.map((device) => ({
          deviceId: device.device_id,
          tint: device.tint?.map(point),
        })),
      })),
      outsideTemperature: plan.outside_temperature
        ? { deviceId: plan.outside_temperature.device_id, at: point(plan.outside_temperature.at) }
        : null,
    };
  });

  res.json({ floorPlans });
});

export default router;
