import { Request, Response } from 'express';
import { Device, Log, Arming, AlarmActivation, Stay, User, Op } from '../../models';
import { Capability } from '../../models/capabilities';
import { TimeRangeSelector } from '../../models/capabilities/helpers';
import { TimelineApiResponse, TimelineDeviceRef, TimelineEventApiResponse } from '../../api/types';
import { getDeviceTimelineEvents, isWithinRange, mapLogToTimelineEvent, sortByTimestamp } from './timeline-helpers';
import logger from '../../logger';

function inRange(column: string, { since, until }: TimeRangeSelector) {
  return { [column]: { [Op.gte]: since, [Op.lt]: until } };
}

function toDeviceRef(device: Device): TimelineDeviceRef {
  return { id: device.id, name: device.name };
}

async function getDevicesTimelineEvents(devices: Device[], selector: TimeRangeSelector): Promise<TimelineEventApiResponse[]> {
  const eventLists = await Promise.all(devices.map(async (device) => {
    const events = await getDeviceTimelineEvents(device, selector);

    return events.map((event) => ({ ...event, devices: [toDeviceRef(device)] }));
  }));

  return eventLists.flat();
}

async function getArmingTimelineEvents(selector: TimeRangeSelector): Promise<TimelineEventApiResponse[]> {
  const [armings, activations] = await Promise.all([
    Arming.findAll({ where: { [Op.or]: [inRange('start', selector), inRange('end', selector)] } }),
    AlarmActivation.findAll({
      where: inRange('startedAt', selector),
      include: [{ model: Device, as: 'triggeringDevice', attributes: ['id', 'name'] }]
    })
  ]);

  const events: TimelineEventApiResponse[] = [];

  for (const arming of armings) {
    events.push({ type: 'alarm-armed', timestamp: arming.start.toISOString(), mode: arming.mode, devices: [] });

    if (arming.end) {
      events.push({ type: 'alarm-disarmed', timestamp: arming.end.toISOString(), devices: [] });
    }
  }

  for (const activation of activations) {
    events.push({
      type: 'alarm-activated',
      timestamp: activation.startedAt.toISOString(),
      devices: activation.triggeringDevice ? [toDeviceRef(activation.triggeringDevice)] : []
    });
  }

  return events.filter((event) => isWithinRange(event.timestamp, selector));
}

async function getPresenceTimelineEvents(selector: TimeRangeSelector): Promise<TimelineEventApiResponse[]> {
  const include = [{ model: User, attributes: ['handle'] }];
  const [arrivals, departures] = await Promise.all([
    Stay.findAll({ where: { ...inRange('arrival', selector), userId: { [Op.not]: null } }, include }),
    Stay.findAll({ where: { ...inRange('departure', selector), userId: { [Op.not]: null } }, include })
  ]);

  return [
    ...arrivals.map((stay): TimelineEventApiResponse => ({ type: 'arrival', timestamp: stay.arrival!.toISOString(), userHandle: stay.user!.handle, devices: [] })),
    ...departures.map((stay): TimelineEventApiResponse => ({ type: 'departure', timestamp: stay.departure!.toISOString(), userHandle: stay.user!.handle, devices: [] }))
  ];
}

async function getLogTimelineEvents(selector: TimeRangeSelector): Promise<TimelineEventApiResponse[]> {
  const logs = await Log.findInRange(selector);

  return logs.map((log) => ({ ...mapLogToTimelineEvent(log), devices: (log.devices ?? []).map(toDeviceRef) }));
}

function findDevicesWithAnyCapability(devices: Device[], capabilities: Capability[] | null): Device[] {
  return devices.filter((device) => {
    try {
      const deviceCapabilities = device.getCapabilities();

      return capabilities === null || deviceCapabilities.some((capability) => capabilities.includes(capability));
    } catch (e) {
      logger.error(e, `Leaving ${device.provider} device with ID ${device.id} (${device.name}) off the timeline`);
      return false;
    }
  });
}

export default async function (req: Request, res: Response) {
  const selector = {
    since: new Date(req.query.since as string),
    until: new Date(req.query.until as string)
  };

  const deviceCapabilities = typeof req.query.deviceCapabilities === 'string'
    ? req.query.deviceCapabilities.split(',') as Capability[]
    : null;

  const devices = findDevicesWithAnyCapability(await Device.findAll(), deviceCapabilities);
  const deviceIds = new Set(devices.map((device) => device.id));

  const eventLists = await Promise.all([
    getDevicesTimelineEvents(devices, selector),
    getArmingTimelineEvents(selector),
    getPresenceTimelineEvents(selector),
    getLogTimelineEvents(selector)
  ]);

  const events = eventLists.flat().filter((event) =>
    event.devices.length === 0 || event.devices.some((device) => deviceIds.has(device.id))
  );

  res.json({
    since: selector.since.toISOString(),
    until: selector.until.toISOString(),
    events: sortByTimestamp(events)
  } satisfies TimelineApiResponse);
}
