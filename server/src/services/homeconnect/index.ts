import { ProviderDevice, Device } from '../../models';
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
const EVENT_PRESENT_STATE_PRESENT = 'BSH.Common.EnumType.EventPresentState.Present';
const SALT_NEARLY_EMPTY = 'Dishcare.Dishwasher.Event.SaltNearlyEmpty';
const RINSE_AID_NEARLY_EMPTY = 'Dishcare.Dishwasher.Event.RinseAidNearlyEmpty';
const OPERATION_STATE = 'BSH.Common.Status.OperationState';
const OVEN_ON_OPERATION_STATES = ['Run', 'Pause', 'ActionRequired', 'DelayedStart'].map((state) => `BSH.Common.EnumType.OperationState.${state}`);
const DISHWASHER_RUNNING_OPERATION_STATES = ['Run', 'Pause', 'ActionRequired'].map((state) => `BSH.Common.EnumType.OperationState.${state}`);
const CURRENT_CAVITY_TEMPERATURE = 'Cooking.Oven.Status.CurrentCavityTemperature';
const SETPOINT_TEMPERATURE = 'Cooking.Oven.Option.SetpointTemperature';
const POWER_STATE = 'BSH.Common.Setting.PowerState';
const POWER_STATE_ON = 'BSH.Common.EnumType.PowerState.On';
const HOT_AIR = 'Cooking.Oven.Program.HeatingMode.HotAir';
const PREHEAT_TEMPERATURE = 200;
const POWER_ON_READY_TIMEOUT_SECONDS = 10;
const EVENT_STREAM_MIN_RETRY_SECONDS = 10;
const EVENT_STREAM_MAX_RETRY_SECONDS = 60 * 60;

type StoredRun = {
  start: string;
  end: string;
  finishBy: string;
};

const client = new ApiClient(getAccessToken);

// A run is only scheduled until it starts; after that the appliance is just running it.
function getPendingRun(providerDevice: ProviderDevice): StoredRun | null {
  const run = providerDevice.meta.scheduledRun as StoredRun | undefined;

  return run !== undefined && dayjs(run.start).isAfter(new Date()) ? run : null;
}

async function setPendingRun(providerDevice: ProviderDevice, run: StoredRun | undefined): Promise<void> {
  providerDevice.meta.scheduledRun = run;

  await providerDevice.save();
}

function toScheduledRun(run: StoredRun): DishwasherScheduledRun {
  return {
    start: new Date(run.start),
    end: new Date(run.end),
    finishBy: new Date(run.finishBy),
  };
}

async function getForwardSlots(until: Date): Promise<PriceSlot[]> {
  const [energyCostDevice] = await Device.findByCapabilityType('ENERGY_COST');

  if (energyCostDevice === undefined) {
    throw new Error('There is no energy cost device to plan the dishwasher run against');
  }

  return energyCostDevice.getCapabilityInstance('ENERGY_COST').getForwardUnitRates(until);
}

// An oven rejects programs while it's still waking from standby.
async function powerOn(haId: string): Promise<void> {
  await client.setSetting(haId, POWER_STATE, POWER_STATE_ON);

  for (let second = 0; second < POWER_ON_READY_TIMEOUT_SECONDS; second++) {
    await sleep(1000);

    if (await client.getOperationState(haId) === OPERATION_STATE_READY) {
      return;
    }
  }

  throw new Error(`Home Connect: ${haId} wasn't ready ${POWER_ON_READY_TIMEOUT_SECONDS}s after powering on`);
}

function startInRelative(start: string, now: Date): ProgramOption {
  return { key: START_IN_RELATIVE, value: Math.max(0, dayjs(start).diff(now, 'second')), unit: 'seconds' };
}

async function applyDishwasherEvent(providerDevice: ProviderDevice, event: ApplianceEvent): Promise<void> {
  switch (event.key) {
    case SALT_NEARLY_EMPTY:
      await providerDevice.getCapabilityInstance('DISHWASHER').setIsSaltLowState(event.value === EVENT_PRESENT_STATE_PRESENT);
      break;

    case RINSE_AID_NEARLY_EMPTY:
      await providerDevice.getCapabilityInstance('DISHWASHER').setIsRinseAidLowState(event.value === EVENT_PRESENT_STATE_PRESENT);
      break;

    case OPERATION_STATE:
      await providerDevice.getCapabilityInstance('APPLIANCE').setIsRunningState(DISHWASHER_RUNNING_OPERATION_STATES.includes(event.value as string));
      break;
  }
}

async function applyOvenEvent(providerDevice: ProviderDevice, event: ApplianceEvent): Promise<void> {
  switch (event.key) {
    case OPERATION_STATE:
      await providerDevice.getCapabilityInstance('OVEN').setIsOnState(OVEN_ON_OPERATION_STATES.includes(event.value as string));
      break;

    case CURRENT_CAVITY_TEMPERATURE:
      await providerDevice.getCapabilityInstance('OVEN').setCurrentTemperatureState(event.value as number);
      break;

    case SETPOINT_TEMPERATURE:
      await providerDevice.getCapabilityInstance('OVEN').setTargetTemperatureState(event.value as number);
      break;
  }
}

async function applyEvent(providerDevice: ProviderDevice, event: ApplianceEvent): Promise<void> {
  if (providerDevice.model === 'Dishwasher') {
    await applyDishwasherEvent(providerDevice, event);
  } else if (providerDevice.model === 'Oven') {
    await applyOvenEvent(providerDevice, event);
  }
}

async function refreshOven(providerDevice: ProviderDevice): Promise<void> {
  const status = await client.getStatus(providerDevice.providerId);

  for (const event of status) {
    await applyOvenEvent(providerDevice, event);
  }

  if (await providerDevice.getCapabilityInstance('OVEN').getIsOn()) {
    for (const option of (await client.getActiveProgram(providerDevice.providerId)).options) {
      await applyOvenEvent(providerDevice, option);
    }
  }
}

async function refreshDishwasher(providerDevice: ProviderDevice): Promise<void> {
  const presentEventKeys = (await client.getCurrentEvents(providerDevice.providerId)).filter(event => event.value === EVENT_PRESENT_STATE_PRESENT).map(event => event.key);
  const dishwasher = providerDevice.getCapabilityInstance('DISHWASHER');

  await dishwasher.setIsSaltLowState(presentEventKeys.includes(SALT_NEARLY_EMPTY));
  await dishwasher.setIsRinseAidLowState(presentEventKeys.includes(RINSE_AID_NEARLY_EMPTY));
  await providerDevice.getCapabilityInstance('APPLIANCE').setIsRunningState(DISHWASHER_RUNNING_OPERATION_STATES.includes(await client.getOperationState(providerDevice.providerId)));
}

// Events raised while the stream was down are never replayed, so every connect starts from the appliances' current state.
const refreshAppliances = createBackgroundTransaction('homeconnect:refresh-appliances', async () => {
  for (const appliance of await client.getAppliances()) {
    const providerDevice = await ProviderDevice.findByProviderId('homeconnect', appliance.haId);

    if (providerDevice === null) {
      continue;
    }

    await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(appliance.connected);

    if (!appliance.connected) {
      continue;
    }

    if (providerDevice.model === 'Dishwasher') {
      await refreshDishwasher(providerDevice);
    } else if (providerDevice.model === 'Oven') {
      await refreshOven(providerDevice);
    }
  }
});

async function handleEventStreamMessage(message: EventStreamMessage): Promise<void> {
  const isConnectivityChange = message.type === 'CONNECTED' || message.type === 'DISCONNECTED';

  if (!isConnectivityChange && message.items.length === 0) {
    return;
  }

  const providerDevice = await ProviderDevice.findByProviderId('homeconnect', message.haId);

  if (providerDevice === null) {
    return;
  }

  if (isConnectivityChange) {
    await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(message.type === 'CONNECTED');

    return;
  }

  for (const event of message.items) {
    await applyEvent(providerDevice, event);
  }
}

async function recordDisconnected(): Promise<void> {
  const providerDevices = await ProviderDevice.findByProvider('homeconnect');

  await Promise.all(providerDevices.map((providerDevice) => providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false)));
}

async function monitorEventStream(): Promise<void> {
  let retrySeconds = EVENT_STREAM_MIN_RETRY_SECONDS;

  for (;;) {
    try {
      const messages = await client.openEventStream();

      // Already logged by its background transaction, and shouldn't drop the stream.
      await refreshAppliances().catch(() => {});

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

      await recordDisconnected().catch((recordErr) => logger.error(recordErr, 'Home Connect: failed to record appliances as disconnected'));
    }

    await sleep(retrySeconds * 1000);

    retrySeconds = Math.min(retrySeconds * 2, EVENT_STREAM_MAX_RETRY_SECONDS);
  }
}


ProviderDevice.registerProvider('homeconnect', {
  getCapabilityTypes(providerDevice) {
    switch (providerDevice.model) {
      case 'Dishwasher':
        return ['DISHWASHER', 'APPLIANCE', 'CONNECTIVITY'];
      case 'Oven':
        return ['OVEN', 'CONNECTIVITY'];
      default:
        return [];
    }
  },

  provideOvenCapability() {
    return {
      async setIsOn(providerDevice: ProviderDevice, isOn: boolean) {
        if (!isOn) {
          await client.stopProgram(providerDevice.providerId);

          return;
        }

        if (OVEN_ON_OPERATION_STATES.includes(await client.getOperationState(providerDevice.providerId))) {
          return;
        }

        if (await client.getSetting(providerDevice.providerId, POWER_STATE) !== POWER_STATE_ON) {
          await powerOn(providerDevice.providerId);
        }

        await client.startProgram(providerDevice.providerId, {
          key: HOT_AIR,
          options: [{ key: SETPOINT_TEMPERATURE, value: PREHEAT_TEMPERATURE, unit: '°C' }],
        });
      },
    };
  },

  provideDishwasherCapability() {
    return {
      getScheduledRun(providerDevice: ProviderDevice) {
        const run = getPendingRun(providerDevice);

        return run === null ? null : toScheduledRun(run);
      },

      async scheduleToFinishBy(providerDevice: ProviderDevice, finishBy: Date) {
        const state = await client.getOperationState(providerDevice.providerId);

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
          await client.setActiveProgramOption(providerDevice.providerId, startInRelative(run.start, now));
        } else {
          await client.startProgram(providerDevice.providerId, { key: ECO_50, options: [startInRelative(run.start, now)] });
        }

        await setPendingRun(providerDevice, run);

        logger.info(`Dishwasher: scheduled Eco 50 for ${run.start} - ${run.end}, to finish by ${run.finishBy}`);

        return toScheduledRun(run);
      },
    };
  },

  async synchronize() {
    for (const appliance of await client.getAppliances()) {
      if (appliance.type !== 'Dishwasher' && appliance.type !== 'Oven') {
        continue;
      }

      const providerDevice = await ProviderDevice.findOrBuildByProviderId('homeconnect', appliance.haId);

      providerDevice.manufacturer = 'Home Connect';
      providerDevice.model = appliance.type;

      await providerDevice.saveWithDevice(appliance.name);
    }
  }
}).then(monitorEventStream);
