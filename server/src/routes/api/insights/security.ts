import { Request, Response } from 'express';
import { Device } from '../../../models';
import { SecurityInsightsApiResponse } from '../../../api/types';
import { HistorySelector } from '../../../models/capabilities/helpers';
import { asyncMap } from '../../../helpers/array';
import dayjs from '../../../dayjs';
import { getCapabilityLabel } from '../device-helpers';

export default async function (req: Request, res: Response) {
  const selector: HistorySelector = {
    since: new Date(req.query.since as string),
    until: new Date(req.query.until as string)
  };

  const motionDevices = await Device.findByCapabilityType('MOTION_SENSOR');
  const motionSensors = motionDevices.flatMap((device) =>
    device.getCapabilityInstances('MOTION_SENSOR').map((sensor) => ({ device, sensor }))
  );

  // lastMotion is the instance's latest motion event full-stop, independent of the selected
  // range - it shows the sensor is still reporting at all. Every instance gets a row, even
  // with no motion in the range.
  const motionByDeviceHour = await asyncMap(motionSensors, async ({ device, sensor }) => {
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
      capabilityInstanceId: sensor.id!,
      label: [device.name, getCapabilityLabel(device, sensor)].filter(Boolean).join(' · '),
      countByHour,
      lastMotion: lastMotionEvent?.start.toISOString() ?? null
    };
  });

  res.json({ motionByDeviceHour } satisfies SecurityInsightsApiResponse);
}
