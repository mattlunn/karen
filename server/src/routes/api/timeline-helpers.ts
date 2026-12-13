import { Device, Log, Recording, BooleanEvent, Op } from '../../models';
import dayjs from '../../dayjs';
import { AnyCapabilityInstance } from '../../models/capabilities';
import { TimeRangeSelector } from '../../models/capabilities/helpers';
import { getCapabilityLabel } from './device-helpers';
import { CapabilityTimelineEventApiResponse, CapabilityTimelineEventPayload, LogTimelineEventApiResponse, TimelineCapability } from '../../api/types';

type TimelineEventSource = {
  capability: TimelineCapability;
  events: Promise<CapabilityTimelineEventPayload[]>;
};

// Boolean properties are only stored while true, so each event marks a change to true at its
// start and, once it has ended, a change back to false at its end.
function mapBooleanEvents(
  history: BooleanEvent[],
  onStart: (event: BooleanEvent) => CapabilityTimelineEventPayload,
  onEnd: ((event: BooleanEvent & { end: Date }) => CapabilityTimelineEventPayload) | null
): CapabilityTimelineEventPayload[] {
  const events: CapabilityTimelineEventPayload[] = [];

  for (const event of history) {
    events.push(onStart(event));

    if (onEnd && event.end) {
      events.push(onEnd(event as BooleanEvent & { end: Date }));
    }
  }

  return events;
}

function durationSeconds(event: BooleanEvent & { end: Date }): number {
  return dayjs(event.end).diff(event.start, 'second');
}

function getTimelineEventSource(capability: AnyCapabilityInstance, selector: TimeRangeSelector): TimelineEventSource | null {
  switch (capability.type) {
    case 'LIGHT':
      return {
        capability: capability.type,
        events: capability.getIsOnHistory(selector).then((history) => mapBooleanEvents(
          history,
          (event) => ({ type: 'light-on', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'light-off', timestamp: event.end.toISOString() })
        ))
      };

    case 'MOTION_SENSOR':
      return {
        capability: capability.type,
        events: capability.getHasMotionHistory(selector).then(async (history) => {
          const recordings = await Recording.findAll({
            where: { eventId: { [Op.in]: history.map((event) => event.id) } }
          });

          const recordingIdsByEventId = new Map(recordings.map((recording) => [recording.eventId, recording.id]));

          return mapBooleanEvents(
            history,
            (event) => ({ type: 'motion-start', timestamp: event.start.toISOString(), recordingId: recordingIdsByEventId.get(event.id) ?? null }),
            (event) => ({ type: 'motion-end', timestamp: event.end.toISOString() })
          );
        })
      };

    case 'BUTTON':
      return {
        capability: capability.type,
        events: capability.getPressedHistory(selector).then((history) => mapBooleanEvents(
          history,
          (event) => ({ type: 'button-press', timestamp: event.start.toISOString() }),
          null
        ))
      };

    case 'CONNECTIVITY':
      return {
        capability: capability.type,
        events: capability.getIsConnectedHistory(selector).then((history) => mapBooleanEvents(
          history,
          (event) => ({ type: 'connectivity-online', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'connectivity-offline', timestamp: event.end.toISOString() })
        ))
      };

    case 'CONTACT_SENSOR':
      return {
        capability: capability.type,
        events: capability.getIsOpenHistory(selector).then((history) => mapBooleanEvents(
          history,
          (event) => ({
            type: 'contact-opened',
            timestamp: event.start.toISOString(),
            durationSeconds: event.end ? durationSeconds(event as BooleanEvent & { end: Date }) : null
          }),
          null
        ))
      };

    case 'LOCK':
      return {
        capability: capability.type,
        events: capability.getIsLockedHistory(selector).then((history) => mapBooleanEvents(
          history,
          (event) => ({ type: 'lock-locked', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'lock-unlocked', timestamp: event.end.toISOString() })
        ))
      };

    case 'DOORBELL':
      return {
        capability: capability.type,
        events: capability.getRingHistory(selector).then((history) => mapBooleanEvents(
          history,
          (event) => ({ type: 'doorbell-ring', timestamp: event.start.toISOString(), eventId: event.id }),
          null
        ))
      };

    case 'SWITCH':
      return {
        capability: capability.type,
        events: capability.getIsOnHistory(selector).then((history) => mapBooleanEvents(
          history,
          (event) => ({ type: 'switch-on', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'switch-off', timestamp: event.end.toISOString(), durationSeconds: durationSeconds(event) })
        ))
      };

    case 'APPLIANCE':
      return {
        capability: capability.type,
        events: capability.getIsRunningHistory(selector).then((history) => mapBooleanEvents(
          history,
          (event) => ({ type: 'appliance-started', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'appliance-finished', timestamp: event.end.toISOString(), durationSeconds: durationSeconds(event) })
        ))
      };

    case 'ELECTRIC_VEHICLE':
      return {
        capability: capability.type,
        events: Promise.all([
          capability.getIsPreheatingHistory(selector).then((history) => mapBooleanEvents(
            history,
            (event) => ({ type: 'preheating-started', timestamp: event.start.toISOString() }),
            (event) => ({ type: 'preheating-stopped', timestamp: event.end.toISOString(), durationSeconds: durationSeconds(event) })
          )),
          capability.getIsPrecoolingHistory(selector).then((history) => mapBooleanEvents(
            history,
            (event) => ({ type: 'precooling-started', timestamp: event.start.toISOString() }),
            (event) => ({ type: 'precooling-stopped', timestamp: event.end.toISOString(), durationSeconds: durationSeconds(event) })
          ))
        ]).then((lists) => lists.flat())
      };

    case 'HEAT_PUMP':
      return {
        capability: capability.type,
        events: capability.getModeHistory(selector).then((history) => history.map((event) => ({
          type: 'heatpump-mode',
          timestamp: event.start.toISOString(),
          value: event.value
        })))
      };

    default:
      return null;
  }
}

export function isWithinRange(timestamp: string, { since, until }: TimeRangeSelector): boolean {
  const instant = new Date(timestamp);

  return instant >= since && instant < until;
}

export async function getDeviceTimelineEvents(device: Device, selector: TimeRangeSelector): Promise<CapabilityTimelineEventApiResponse[]> {
  const eventLists = await Promise.all(device.getCapabilityInstances().map(async (capability) => {
    const source = getTimelineEventSource(capability, selector);

    if (source === null) {
      return [];
    }

    const events = await source.events;

    return events.map((event) => ({ ...event, capability: source.capability, capabilityInstanceId: capability.id!, label: getCapabilityLabel(device, capability) }));
  }));

  return eventLists.flat().filter((event) => isWithinRange(event.timestamp, selector));
}

export function mapLogToTimelineEvent(log: Log): LogTimelineEventApiResponse {
  return {
    type: 'log',
    timestamp: log.createdAt.toISOString(),
    severity: log.severity,
    message: log.message,
    audience: log.audience,
    userHandle: log.user?.handle ?? null
  };
}

export function sortByTimestamp<T extends { timestamp: string }>(events: T[]): T[] {
  return events.toSorted((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}
