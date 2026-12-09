import { Device } from '../../models';
import config from '../../config';
import { DishwasherScheduledRun } from '../../models/capabilities';
import dayjs from '../../dayjs';
import logger from '../../logger';
import sleep from '../../helpers/sleep';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import { findCheapestWindow, startOfSlot, PriceSlot, SLOT_MINUTES } from '../../helpers/prices';
import ApiClient, { ProgramOption } from './lib/client';
import { ApplianceEvent, EventStreamMessage } from './lib/event-stream';
import { getAccessToken } from './lib/auth';

const START_IN_RELATIVE = 'BSH.Common.Option.StartInRelative';
const ECO_50 = 'Dishcare.Dishwasher.Program.Eco50';
const OPERATION_STATE_READY = 'BSH.Common.EnumType.OperationState.Ready';
const OPERATION_STATE_DELAYED_START = 'BSH.Common.EnumType.OperationState.DelayedStart';
const EVENT_PRESENT_STATE_OFF = 'BSH.Common.EnumType.EventPresentState.Off';
const SALT_NEARLY_EMPTY = 'Dishcare.Dishwasher.Event.SaltNearlyEmpty';
const RINSE_AID_NEARLY_EMPTY = 'Dishcare.Dishwasher.Event.RinseAidNearlyEmpty';
const EVENT_STREAM_MIN_RETRY_SECONDS = 10;
const EVENT_STREAM_MAX_RETRY_SECONDS = 60 * 60;

type StoredRun = {
  start: string;
  end: string;
  finishBy: string;
};

const client = new ApiClient(getAccessToken);

// A run is only scheduled until it starts; after that the appliance is just running it.
function getPendingRun(device: Device): StoredRun | null {
  const run = device.meta.scheduledRun as StoredRun | undefined;

  return run !== undefined && dayjs(run.start).isAfter(new Date()) ? run : null;
}

async function setPendingRun(device: Device, run: StoredRun | undefined): Promise<void> {
  device.meta.scheduledRun = run;

  await device.save();
}

function toScheduledRun(run: StoredRun): DishwasherScheduledRun {
  return {
    start: new Date(run.start),
    end: new Date(run.end),
    finishBy: new Date(run.finishBy),
  };
}

async function getForwardSlots(until: Date): Promise<PriceSlot[]> {
  const [energyCostDevice] = await Device.findByCapability('ENERGY_COST');

  if (energyCostDevice === undefined) {
    throw new Error('There is no energy cost device to plan the dishwasher run against');
  }

  return energyCostDevice.getEnergyCostCapability().getForwardUnitRates(until);
}

function startInRelative(start: string, now: Date): ProgramOption {
  return { key: START_IN_RELATIVE, value: Math.max(0, dayjs(start).diff(now, 'second')), unit: 'seconds' };
}

// Confirmed only means the event was acknowledged in the app; the supply is still low.
function isPresent(event: ApplianceEvent): boolean {
  return event.value !== EVENT_PRESENT_STATE_OFF;
}

// Events raised while the stream was down are never replayed, so every connect starts from the dishwashers' current state.
const refreshSupplyLevels = createBackgroundTransaction('homeconnect:refresh-supply-levels', async () => {
  for (const appliance of await client.getAppliances()) {
    const device = await Device.findByProviderId('homeconnect', appliance.haId);

    if (device?.model !== 'Dishwasher' || !appliance.connected) {
      continue;
    }

    const presentEventKeys = (await client.getEvents(appliance.haId)).filter(isPresent).map(event => event.key);
    const dishwasher = device.getDishwasherCapability();

    await dishwasher.setIsSaltLowState(presentEventKeys.includes(SALT_NEARLY_EMPTY));
    await dishwasher.setIsRinseAidLowState(presentEventKeys.includes(RINSE_AID_NEARLY_EMPTY));
  }
});

async function handleEventStreamMessage(message: EventStreamMessage): Promise<void> {
  for (const event of message.items) {
    switch (event.key) {
      case SALT_NEARLY_EMPTY:
        await (await Device.findByProviderIdOrError('homeconnect', message.haId)).getDishwasherCapability().setIsSaltLowState(isPresent(event));
        break;

      case RINSE_AID_NEARLY_EMPTY:
        await (await Device.findByProviderIdOrError('homeconnect', message.haId)).getDishwasherCapability().setIsRinseAidLowState(isPresent(event));
        break;
    }
  }
}

async function monitorEventStream(): Promise<void> {
  let retrySeconds = EVENT_STREAM_MIN_RETRY_SECONDS;

  for (;;) {
    try {
      const messages = await client.openEventStream();

      // Already logged by its background transaction, and shouldn't drop the stream.
      await refreshSupplyLevels().catch(() => {});

      for await (const message of messages) {
        retrySeconds = EVENT_STREAM_MIN_RETRY_SECONDS;

        try {
          await handleEventStreamMessage(message);
        } catch (err) {
          logger.error(err, `Home Connect: failed to handle a ${message.type} message`);
        }
      }

      logger.info(`Home Connect: event stream closed, reconnecting in ${retrySeconds}s`);
    } catch (err) {
      logger.error(err, `Home Connect: event stream failed, reconnecting in ${retrySeconds}s`);
    }

    await sleep(retrySeconds * 1000);

    retrySeconds = Math.min(retrySeconds * 2, EVENT_STREAM_MAX_RETRY_SECONDS);
  }
}

monitorEventStream();

Device.registerProvider('homeconnect', {
  getCapabilities(device) {
    return device.model === 'Dishwasher' ? ['DISHWASHER'] : [];
  },

  provideDishwasherCapability() {
    return {
      getScheduledRun(device: Device) {
        const run = getPendingRun(device);

        return run === null ? null : toScheduledRun(run);
      },

      async scheduleToFinishBy(device: Device, finishBy: Date) {
        const state = await client.getOperationState(device.providerId);

        if (state !== OPERATION_STATE_READY && state !== OPERATION_STATE_DELAYED_START) {
          throw new Error('The dishwasher is already running');
        }

        const now = new Date();
        const durationMinutes = config.homeconnect.dishwasher_run_minutes;
        const powerProfileKwh = config.homeconnect.dishwasher_power_profile_kwh;
        const windowMinutes = Math.ceil(durationMinutes / SLOT_MINUTES) * SLOT_MINUTES;
        // A run finishing by the deadline can still end part-way through its last slot, which is priced whole.
        const slots = await getForwardSlots(dayjs(finishBy).add(SLOT_MINUTES, 'minute').toDate());
        const window = findCheapestWindow(slots, durationMinutes, startOfSlot(now), dayjs(finishBy).subtract(durationMinutes, 'minute').add(windowMinutes, 'minute').toDate(), powerProfileKwh);
        // The slot already under way means starting now, which is also the fallback when nothing can finish in time.
        const start = window === null || window.start < now ? now : window.start;
        const run: StoredRun = {
          start: start.toISOString(),
          end: dayjs(start).add(durationMinutes, 'minute').toISOString(),
          finishBy: finishBy.toISOString(),
        };

        // A queued program can't be replaced, but its start can be moved.
        if (state === OPERATION_STATE_DELAYED_START) {
          await client.setActiveProgramOption(device.providerId, startInRelative(run.start, now));
        } else {
          await client.startProgram(device.providerId, { key: ECO_50, options: [startInRelative(run.start, now)] });
        }

        await setPendingRun(device, run);

        logger.info(`Dishwasher: scheduled Eco 50 for ${run.start} - ${run.end}, to finish by ${run.finishBy}`);

        return toScheduledRun(run);
      },
    };
  },

  async synchronize() {
    for (const appliance of await client.getAppliances()) {
      if (appliance.type !== 'Dishwasher') {
        continue;
      }

      let device = await Device.findByProviderId('homeconnect', appliance.haId);

      if (device === null) {
        device = Device.build({ provider: 'homeconnect', providerId: appliance.haId, name: appliance.name });
      }

      device.manufacturer = 'Home Connect';
      device.model = appliance.type;

      await device.save();
    }
  }
});
