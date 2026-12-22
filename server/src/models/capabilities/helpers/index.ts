import { BooleanEvent, Event, NumericEvent, StringEvent, Op } from "../..";
import { enqueueWorkItem } from "../../../queue";
import type { BaseCapabilityInstance } from "../base";

export type TimeRangeSelector = { since: Date; until: Date };
export type ValueFilter =
  | { eq: number }
  | { ne: number }
  | { gt: number }
  | { gte: number }
  | { lt: number }
  | { lte: number };
export type HistorySelector = TimeRangeSelector & {
  value?: ValueFilter;
  limit?: number;
};

// Overlapping writes to one series each supersede the same latest event, orphaning all but one of the events they create.
function serialiseSeriesWrite<T>(capability: BaseCapabilityInstance, propertyName: string, write: (capabilityInstanceId: number) => Promise<T>): Promise<T> {
  const { providerDevice, type, providerInstanceId } = capability;

  return enqueueWorkItem(async () => {
    if (capability.id === null) {
      throw new Error(`${providerDevice.provider} device ${providerDevice.providerId} has no ${type} capability instance ${providerInstanceId ?? '(singleton)'}`);
    }

    return write(capability.id);
  }, `event-series ${providerDevice.id} ${type} ${providerInstanceId ?? ''} ${propertyName}`);
}

async function getLatestEvent(capability: BaseCapabilityInstance, propertyName: string): Promise<Event | null> {
  if (capability.id === null) {
    return null;
  }

  return Event.findOne({
    where: { capabilityInstanceId: capability.id, type: propertyName },
    order: [['start', 'DESC']]
  });
}

export async function getBooleanProperty(capability: BaseCapabilityInstance, propertyName: string): Promise<boolean> {
  const latestEvent = await getLatestEvent(capability, propertyName);
  return !!latestEvent && !latestEvent.end;
}

export async function getLatestBooleanEvent(capability: BaseCapabilityInstance, propertyName: string): Promise<BooleanEvent | null> {
  const event = await getLatestEvent(capability, propertyName);
  return event ? new BooleanEvent(event, capability) : null;
}

export async function getLatestNumericEvent(capability: BaseCapabilityInstance, propertyName: string): Promise<NumericEvent | null> {
  const event = await getLatestEvent(capability, propertyName);
  return event ? new NumericEvent(event, capability) : null;
}

export async function getLatestStringEvent<T extends string | null = string>(capability: BaseCapabilityInstance, propertyName: string): Promise<StringEvent<T> | null> {
  const event = await getLatestEvent(capability, propertyName);
  return event ? new StringEvent<T>(event, capability) : null;
}

export async function getStringProperty(capability: BaseCapabilityInstance, propertyName: string, defaultValue: string | null = ''): Promise<string | null> {
  return (await getLatestEvent(capability, propertyName))?.stringValue ?? defaultValue;
}

export function setBooleanProperty(capability: BaseCapabilityInstance, propertyName: string, propertyValue: boolean, isMomentary: boolean, stateTimestamp: Date = new Date(), reportedAt: Date = stateTimestamp): Promise<Event | null> {
  return serialiseSeriesWrite(capability, propertyName, async (capabilityInstanceId) => {
    const lastEvent = await getLatestEvent(capability, propertyName);

    // Reject historic inserts - use reset script instead
    if (lastEvent && stateTimestamp < lastEvent.start) {
      throw new Error(`Cannot insert historic event for ${propertyName}: timestamp ${stateTimestamp.toISOString()} is before latest event ${lastEvent.start.toISOString()}`);
    }

    // Same timestamp as latest event
    if (lastEvent && lastEvent.start.getTime() === stateTimestamp.getTime()) {
      const isCurrentlyOn = !lastEvent.end;

      if (isCurrentlyOn && propertyValue === false) {
        // on -> off at same timestamp: delete the event (zero-duration, never happened)
        await lastEvent.destroy();
        return null;
      }

      if (!isCurrentlyOn && propertyValue === true) {
        // off -> on at same timestamp: shouldn't happen in practice
        throw new Error(`Cannot turn on ${propertyName} at same timestamp as existing event`);
      }

      // Same value at same timestamp: just update lastReported
      lastEvent.lastReported = new Date();
      await lastEvent.save();
      return null;
    }

    if (isMomentary) {
      return await Event.create({
        capabilityInstanceId,
        start: stateTimestamp,
        end: stateTimestamp,
        lastReported: reportedAt,
        value: Number(propertyValue),
        type: propertyName
      });
    } else {
      const valueHasChanged = !lastEvent || !lastEvent.end !== propertyValue;

      if (valueHasChanged) {
        // on -> off (update old, don't create new)
        // off -> on (don't touch old, create new)

        if (lastEvent && propertyValue === false) {
          lastEvent.end = stateTimestamp;
          lastEvent.lastReported = reportedAt;

          return await lastEvent.save();
        }

        if (propertyValue === true) {
          return await Event.create({
            capabilityInstanceId,
            start: stateTimestamp,
            lastReported: reportedAt,
            value: Number(propertyValue),
            type: propertyName
          });
        }
      } else if (lastEvent) {
        lastEvent.lastReported = reportedAt;

        await lastEvent.save();
      }

      return null;
    }
  });
}

export async function getNumericProperty(capability: BaseCapabilityInstance, propertyName: string, defaultValue = 0): Promise<number> {
  return (await getLatestEvent(capability, propertyName))?.value ?? defaultValue;
}

export function setNumericProperty(capability: BaseCapabilityInstance, propertyName: string, propertyValue: number, isMomentary: boolean, stateTimestamp: Date = new Date(), reportedAt: Date = stateTimestamp): Promise<Event | null> {
  return serialiseSeriesWrite(capability, propertyName, async (capabilityInstanceId) => {
    const lastEvent = await getLatestEvent(capability, propertyName);

    // Reject historic inserts - use reset script instead
    if (lastEvent && stateTimestamp < lastEvent.start) {
      throw new Error(`Cannot insert historic event for ${propertyName}: timestamp ${stateTimestamp.toISOString()} is before latest event ${lastEvent.start.toISOString()}`);
    }

    // Same timestamp as latest event
    if (lastEvent && lastEvent.start.getTime() === stateTimestamp.getTime()) {
      if (lastEvent.value !== propertyValue || lastEvent.lastReported.getTime() !== reportedAt.getTime()) {
        lastEvent.value = propertyValue;
        lastEvent.lastReported = reportedAt;
        return await lastEvent.save();
      }
      return null; // No change needed
    }

    if (isMomentary) {
      return await Event.create({
        capabilityInstanceId,
        start: stateTimestamp,
        end: stateTimestamp,
        lastReported: reportedAt,
        value: propertyValue,
        type: propertyName
      });
    } else {
      // Normal forward flow
      const valueHasChanged = !lastEvent || propertyValue !== lastEvent.value;

      if (valueHasChanged) {
        if (lastEvent) {
          lastEvent.end = stateTimestamp;
          lastEvent.lastReported = reportedAt;
          await lastEvent.save();
        }

        return await Event.create({
          capabilityInstanceId,
          start: stateTimestamp,
          lastReported: reportedAt,
          value: propertyValue,
          type: propertyName
        });
      }

      // Same value, just update lastReported
      lastEvent.lastReported = reportedAt;
      await lastEvent.save();
      return null;
    }
  });
}

export function setStringProperty(capability: BaseCapabilityInstance, propertyName: string, propertyValue: string | null, isMomentary: boolean, stateTimestamp: Date = new Date(), reportedAt: Date = stateTimestamp): Promise<Event | null> {
  return serialiseSeriesWrite(capability, propertyName, async (capabilityInstanceId) => {
    const lastEvent = await getLatestEvent(capability, propertyName);

    // Reject historic inserts - use reset script instead
    if (lastEvent && stateTimestamp < lastEvent.start) {
      throw new Error(`Cannot insert historic event for ${propertyName}: timestamp ${stateTimestamp.toISOString()} is before latest event ${lastEvent.start.toISOString()}`);
    }

    // Same timestamp as latest event
    if (lastEvent && lastEvent.start.getTime() === stateTimestamp.getTime()) {
      if (lastEvent.stringValue !== propertyValue || lastEvent.lastReported.getTime() !== reportedAt.getTime()) {
        lastEvent.stringValue = propertyValue;
        lastEvent.lastReported = reportedAt;
        return await lastEvent.save();
      }
      return null;
    }

    if (isMomentary) {
      return await Event.create({
        capabilityInstanceId,
        start: stateTimestamp,
        end: stateTimestamp,
        lastReported: reportedAt,
        stringValue: propertyValue,
        type: propertyName
      });
    } else {
      const valueHasChanged = !lastEvent || propertyValue !== lastEvent.stringValue;

      if (valueHasChanged) {
        if (lastEvent) {
          lastEvent.end = stateTimestamp;
          lastEvent.lastReported = reportedAt;
          await lastEvent.save();
        }

        return await Event.create({
          capabilityInstanceId,
          start: stateTimestamp,
          lastReported: reportedAt,
          stringValue: propertyValue,
          type: propertyName
        });
      }

      // Same value, just update lastReported
      lastEvent.lastReported = reportedAt;
      await lastEvent.save();
      return null;
    }
  });
}

async function getEventsInRange(capability: BaseCapabilityInstance, propertyName: string, selector: HistorySelector): Promise<Event[]> {
  let valueWhere: Record<string, unknown> = {};

  if (selector.value) {
    const f = selector.value;
    if ('eq'  in f) valueWhere = { value: f.eq };
    else if ('ne'  in f) valueWhere = { value: { [Op.ne]:  f.ne  } };
    else if ('gt'  in f) valueWhere = { value: { [Op.gt]:  f.gt  } };
    else if ('gte' in f) valueWhere = { value: { [Op.gte]: f.gte } };
    else if ('lt'  in f) valueWhere = { value: { [Op.lt]:  f.lt  } };
    else if ('lte' in f) valueWhere = { value: { [Op.lte]: f.lte } };
  }

  if (capability.id === null) {
    return [];
  }

  return Event.findAll({
    where: {
      capabilityInstanceId: capability.id,
      type: propertyName,
      ...valueWhere,
      [Op.or]: [
        {
          start: {
            [Op.gte]: selector.since,
            [Op.lt]: selector.until
          }
        },
        {
          [Op.and]: [
            { start: { [Op.lte]: selector.since } },
            {
              [Op.or]: [
                { end: { [Op.gt]: selector.since } },
                { end: null }
              ]
            }
          ]
        }
      ]
    },
    order: [['start', 'DESC']],
    ...(selector.limit !== undefined && { limit: selector.limit })
  });
}

export async function getPropertyHistory<T extends (BooleanEvent | NumericEvent)>(capability: BaseCapabilityInstance, propertyName: string, timeRangeSelector: HistorySelector, eventMapper: (event: Event) => T): Promise<T[]> {
  // Returns all events where:
  // - start is after since and before until, OR
  // - start is before since, and end is null or past since
  const events = await getEventsInRange(capability, propertyName, timeRangeSelector);

  return events.map((event) => eventMapper(event));
}

export async function getBooleanPropertyHistory(capability: BaseCapabilityInstance, propertyName: string, timeRangeSelector: HistorySelector): Promise<BooleanEvent[]> {
  return getPropertyHistory(capability, propertyName, timeRangeSelector, (event) => new BooleanEvent(event, capability));
}

export async function getNumericPropertyHistory(capability: BaseCapabilityInstance, propertyName: string, timeRangeSelector: HistorySelector): Promise<NumericEvent[]> {
  return getPropertyHistory(capability, propertyName, timeRangeSelector, (event) => new NumericEvent(event, capability));
}

export async function getStringPropertyHistory<T extends string | null = string>(capability: BaseCapabilityInstance, propertyName: string, timeRangeSelector: HistorySelector): Promise<StringEvent<T>[]> {
  const events = await getEventsInRange(capability, propertyName, timeRangeSelector);
  return events.map((event) => new StringEvent<T>(event, capability));
}
