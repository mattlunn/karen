import { Device, Log } from '../../../models';
import { Request, Response, NextFunction } from 'express';
import dayjs from '../../../dayjs';
import { DeviceTimelineApiResponse } from '../../../api/types';
import { getDeviceTimelineEvents, mapLogToTimelineEvent, sortByTimestamp } from '../timeline-helpers';

export default async function (req: Request<{ id: string }>, res: Response, next: NextFunction) {
  const device = await Device.findById(Number(req.params.id));

  if (!device) {
    return next('route');
  }

  const sinceParam = req.query.since as string | undefined;
  const untilParam = req.query.until as string | undefined;

  const selector = {
    since: sinceParam ? new Date(sinceParam) : dayjs().startOf('day').toDate(),
    until: untilParam ? new Date(untilParam) : new Date()
  };

  const [capabilityEvents, logs] = await Promise.all([
    getDeviceTimelineEvents(device, selector),
    Log.findForDevice(device, selector)
  ]);

  res.json({
    since: selector.since.toISOString(),
    until: selector.until.toISOString(),
    events: sortByTimestamp([...capabilityEvents, ...logs.map(mapLogToTimelineEvent)])
  } satisfies DeviceTimelineApiResponse);
}
