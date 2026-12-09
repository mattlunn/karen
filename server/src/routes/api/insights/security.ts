import { Request, Response } from 'express';
import { Device } from '../../../models';
import { SecurityInsightsApiResponse } from '../../../api/types';
import { HistorySelector } from '../../../models/capabilities/helpers';
import { asyncMap } from '../../../helpers/array';
import dayjs from '../../../dayjs';

export default async function (req: Request, res: Response) {
  const selector: HistorySelector = {
    since: new Date(req.query.since as string),
    until: new Date(req.query.until as string)
  };

  const motionDevices = await Device.findByCapability('MOTION_SENSOR');
  const motionInstances = motionDevices.flatMap((device) =>
    device.getCapabilityInstances('MOTION_SENSOR').map((instance) => ({ device, instance }))
  );

  // lastMotion is the instance's latest motion event full-stop, independent of the selected
  // range - it shows the sensor is still reporting at all. Every instance gets a row, even
  // with no motion in the range.
  const motionByDeviceHour = await asyncMap(motionInstances, async ({ device, instance }) => {
    const sensor = device.getMotionSensorCapability(instance.id);
    const [history, lastMotionEvent] = await Promise.all([
      sensor.getHasMotionHistory(selector),
      sensor.getHasMotionEvent()
    ]);

    const countByHour = new Array(24).fill(0);

    for (const event of history) {
      if (event.start >= selector.since) {
        countByHour[dayjs(event.start).hour()] += 1;
      }
    }

    return {
      deviceId: device.id,
      instanceId: instance.id,
      label: instance.name ? `${device.name} · ${instance.name}` : device.name,
      countByHour,
      lastMotion: lastMotionEvent?.start.toISOString() ?? null
    };
  });

  res.json({ motionByDeviceHour } satisfies SecurityInsightsApiResponse);
}
