import { Device, Log, Recording, BooleanEvent, Op } from '../../models';
import dayjs from '../../dayjs';
import { TimeRangeSelector } from '../../models/capabilities/helpers';
import { DeviceTimelineEventApiResponse } from '../../api/types';

type LogTimelineEvent = Extract<DeviceTimelineEventApiResponse, { type: 'log' }>;

// Boolean properties are stored as "true" segments only, so each segment yields an event for its
// start and, once it has ended, another for its end.
function mapSegments(
  history: BooleanEvent[],
  onStart: (event: BooleanEvent) => DeviceTimelineEventApiResponse,
  onEnd: ((event: BooleanEvent & { end: Date }) => DeviceTimelineEventApiResponse) | null
): DeviceTimelineEventApiResponse[] {
  const events: DeviceTimelineEventApiResponse[] = [];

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

async function getCapabilityTimelineEvents(device: Device, selector: TimeRangeSelector): Promise<DeviceTimelineEventApiResponse[][]> {
  const promises: Promise<DeviceTimelineEventApiResponse[]>[] = [];

  for (const capability of device.getCapabilities()) {
    switch (capability) {
      case 'LIGHT': {
        promises.push(device.getLightCapability().getIsOnHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'light-on', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'light-off', timestamp: event.end.toISOString() })
        )));
        break;
      }

      case 'MOTION_SENSOR': {
        for (const instance of device.getCapabilityInstances(capability)) {
          promises.push(device.getMotionSensorCapability(instance.id).getHasMotionHistory(selector).then(async (history) => {
            const recordings = await Recording.findAll({
              where: { eventId: { [Op.in]: history.map((event) => event.id) } }
            });

            const recordingIdsByEventId = new Map(recordings.map((recording) => [recording.eventId, recording.id]));

            return mapSegments(
              history,
              (event) => ({
                type: 'motion-start',
                timestamp: event.start.toISOString(),
                instanceId: instance.id,
                instanceName: instance.name,
                recordingId: recordingIdsByEventId.get(event.id) ?? null
              }),
              (event) => ({
                type: 'motion-end',
                timestamp: event.end.toISOString(),
                instanceId: instance.id,
                instanceName: instance.name
              })
            );
          }));
        }
        break;
      }

      case 'BUTTON': {
        promises.push(device.getButtonCapability().getPressedHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'button-press', timestamp: event.start.toISOString() }),
          null
        )));
        break;
      }

      case 'CONNECTIVITY': {
        promises.push(device.getConnectivityCapability().getIsConnectedHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'connectivity-online', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'connectivity-offline', timestamp: event.end.toISOString() })
        )));
        break;
      }

      case 'CONTACT_SENSOR': {
        promises.push(device.getContactSensorCapability().getIsOpenHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({
            type: 'contact-opened',
            timestamp: event.start.toISOString(),
            durationSeconds: event.end ? durationSeconds(event as BooleanEvent & { end: Date }) : null
          }),
          null
        )));
        break;
      }

      case 'LOCK': {
        promises.push(device.getLockCapability().getIsLockedHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'lock-locked', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'lock-unlocked', timestamp: event.end.toISOString() })
        )));
        break;
      }

      case 'DOORBELL': {
        promises.push(device.getDoorbellCapability().getRingHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'doorbell-ring', timestamp: event.start.toISOString(), eventId: event.id }),
          null
        )));
        break;
      }

      case 'SWITCH': {
        promises.push(device.getSwitchCapability().getIsOnHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'switch-on', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'switch-off', timestamp: event.end.toISOString(), durationSeconds: durationSeconds(event) })
        )));
        break;
      }

      case 'APPLIANCE': {
        promises.push(device.getApplianceCapability().getIsRunningHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'appliance-started', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'appliance-finished', timestamp: event.end.toISOString(), durationSeconds: durationSeconds(event) })
        )));
        break;
      }

      case 'ELECTRIC_VEHICLE': {
        const ev = device.getElectricVehicleCapability();

        promises.push(ev.getIsPreheatingHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'preheating-started', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'preheating-stopped', timestamp: event.end.toISOString(), durationSeconds: durationSeconds(event) })
        )));

        promises.push(ev.getIsPrecoolingHistory(selector).then((history) => mapSegments(
          history,
          (event) => ({ type: 'precooling-started', timestamp: event.start.toISOString() }),
          (event) => ({ type: 'precooling-stopped', timestamp: event.end.toISOString(), durationSeconds: durationSeconds(event) })
        )));
        break;
      }

      case 'HEAT_PUMP': {
        promises.push(device.getHeatPumpCapability().getModeHistory(selector).then((history) => history.map((event) => ({
          type: 'heatpump-mode',
          timestamp: event.start.toISOString(),
          value: event.value
        }))));
        break;
      }
    }
  }

  return Promise.all(promises);
}

export function isWithinRange(timestamp: string, { since, until }: TimeRangeSelector): boolean {
  const instant = new Date(timestamp);

  return instant >= since && instant < until;
}

export async function getDeviceTimelineEvents(device: Device, selector: TimeRangeSelector): Promise<DeviceTimelineEventApiResponse[]> {
  const events = await getCapabilityTimelineEvents(device, selector);

  return events.flat().filter((event) => isWithinRange(event.timestamp, selector));
}

export function mapLogToTimelineEvent(log: Log): LogTimelineEvent {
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
