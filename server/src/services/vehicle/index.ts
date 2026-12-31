import { ProviderDevice, Device, Log } from '../../models';
import { ElectricVehicleInstance, ScheduleChargeRequest, ScheduledCharge, ChargeType, PlannedChargeBlock } from '../../models/capabilities';
import config from '../../config';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import * as client from './client';
import { processVehicle, isAtHome } from './vehicle-state';
import type { BridgeCommandResponse, BridgeVehicle } from './types';
import { ensureHistoricalMonthly, storeMonthlyAggregates } from './mileage';
import { buildClimateOptions, PreconditioningMode } from './preconditioning';
import { pickNextChargeSchedule, buildChargingFailureNotification } from './schedule';
import { planCharge, isDeadlineEngaged, deadlineEngagesAt, findActiveSlot, ChargePlan } from './price-plan';
import { groupIntoBlocks, PriceSlot } from '../../helpers/prices';
import dayjs, { Dayjs } from '../../dayjs';
import logger from '../../logger';

// The current plan, persisted on device.meta.chargePlan (separately from
// device.meta.chargeSchedule, which is just the target). It is fixed for a
// publication, so it has to survive a restart rather than be rebuilt from prices
// that have since moved.
interface StoredChargePlan {
  end: string;
  publishedEnd: string;
  slots: { start: string; end: string; isEstimated: boolean; type: ChargeType }[];
  deadline: string | null;
}

function getPlan(providerDevice: ProviderDevice): ChargePlan | null {
  const stored = providerDevice.meta.chargePlan as StoredChargePlan | undefined;

  return stored === undefined ? null : {
    end: new Date(stored.end),
    publishedEnd: new Date(stored.publishedEnd),
    slots: stored.slots.map(s => ({
      start: new Date(s.start),
      end: new Date(s.end),
      isEstimated: s.isEstimated,
      type: s.type,
    })),
    deadline: stored.deadline === null ? null : new Date(stored.deadline),
  };
}

async function clearPlan(providerDevice: ProviderDevice): Promise<void> {
  if (providerDevice.meta.chargePlan !== undefined) {
    providerDevice.meta.chargePlan = undefined;

    await providerDevice.save();
  }
}

function resolveNextChargeSchedule(providerDevice: ProviderDevice): ScheduleChargeRequest | null {
  const stored = providerDevice.meta.chargeSchedule as ScheduleChargeRequest | undefined;

  if (stored) {
    return stored;
  }

  const next = pickNextChargeSchedule(config.vehicle.charge_schedules ?? [], dayjs());

  return next ? { targetPercentage: next.targetPercentage, targetTime: next.targetTime.toISOString() } : null;
}

// A deadline slot is active but the car still isn't charging after this long -
// raise one alert (cable / car asleep / bridge unreachable).
const NOT_CHARGING_ALERT_MINUTES = 15;

// Three of the bridge's 10-minute refreshes.
const BRIDGE_STALE_AFTER_MINUTES = 30;

// Karen supports a single car, so the device is found by provider rather than
// by Kia's vehicle id, which syncCarState keeps up to date.
async function findVehicleDevice(): Promise<ProviderDevice | undefined> {
  const [device] = await ProviderDevice.findByProvider('vehicle');

  return device;
}

async function findVehicleDeviceOrError(): Promise<ProviderDevice> {
  const providerDevice = await findVehicleDevice();

  if (providerDevice === undefined) {
    throw new Error('No vehicle device found');
  }

  return providerDevice;
}

async function fetchVehicle(): Promise<BridgeVehicle | null> {
  let vehicles: BridgeVehicle[];

  try {
    vehicles = await client.listVehicles();
  } catch (e: any) {
    logger.warn(`kia-connect-bridge unreachable: ${e.message}`);
    return null;
  }

  if (vehicles.length !== 1) {
    throw new Error(`Expected exactly one vehicle from kia-connect-bridge, got ${vehicles.length}`);
  }

  const [vehicle] = vehicles;

  // The bridge keeps serving its last copy of the car when it can't reach Kia.
  if (vehicle.last_scanned_at === null || dayjs().diff(vehicle.last_scanned_at, 'minute') >= BRIDGE_STALE_AFTER_MINUTES) {
    logger.warn(`kia-connect-bridge hasn't refreshed from Kia since ${vehicle.last_scanned_at}`);
    return null;
  }

  return vehicle;
}

// An unreachable car is marked disconnected, leaving its last known state in place.
async function syncCarState(): Promise<ProviderDevice> {
  let providerDevice = await findVehicleDevice();
  const vehicle = await fetchVehicle();

  if (vehicle === null) {
    if (providerDevice === undefined) {
      throw new Error('kia-connect-bridge unavailable, and no vehicle device to mark disconnected');
    }

    await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false);

    return providerDevice;
  }

  providerDevice ??= ProviderDevice.build({
    provider: 'vehicle',
    providerId: vehicle.id,
  });

  providerDevice.providerId = vehicle.id;

  if (vehicle.model !== null) {
    providerDevice.model = vehicle.model;
  }

  await providerDevice.saveWithDevice(vehicle.name ?? 'Car');
  await processVehicle(providerDevice, vehicle);
  await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(true);

  return providerDevice;
}

// Kia's own action status is usually UNKNOWN even when the command worked, so
// the refreshed vehicle is what says whether it took effect.
async function processCommandResponse(providerDevice: ProviderDevice, response: BridgeCommandResponse): Promise<void> {
  logger.info(`kia-connect-bridge: action ${response.action_id} finished with status ${response.action_status}`);

  await processVehicle(providerDevice, response.vehicle);
}

async function setPreconditioning(providerDevice: ProviderDevice, mode: PreconditioningMode, value: boolean): Promise<void> {
  const { preconditioning } = config.vehicle;

  if (value) {
    const preset = mode === 'HEAT' ? preconditioning.heat : preconditioning.cool;

    await processCommandResponse(providerDevice, await client.startClimate(providerDevice.providerId, buildClimateOptions(preset, preconditioning.duration_minutes)));
    return;
  }

  // Turning one mode off mustn't stop the other.
  const ev = providerDevice.getCapabilityInstance('ELECTRIC_VEHICLE');
  const isOtherModeOn = mode === 'HEAT' ? await ev.getIsPrecooling() : await ev.getIsPreheating();

  if (!isOtherModeOn) {
    await processCommandResponse(providerDevice, await client.stopClimate(providerDevice.providerId));
  }
}

ProviderDevice.registerProvider('vehicle', {
  getCapabilityTypes() {
    return ['ELECTRIC_VEHICLE', 'ENERGY_MONITOR', 'CONNECTIVITY'];
  },

  provideElectricVehicleCapability() {
    return {
      async setChargeLimit(providerDevice: ProviderDevice, value: number) {
        await processCommandResponse(providerDevice, await client.setChargeLimits(providerDevice.providerId, value));
      },

      async setIsCharging(providerDevice: ProviderDevice, value: boolean) {
        if (value) {
          await processCommandResponse(providerDevice, await client.startCharge(providerDevice.providerId));
        } else {
          await processCommandResponse(providerDevice, await client.stopCharge(providerDevice.providerId));
        }
      },

      setIsPreheating(providerDevice: ProviderDevice, value: boolean) {
        return setPreconditioning(providerDevice, 'HEAT', value);
      },

      setIsPrecooling(providerDevice: ProviderDevice, value: boolean) {
        return setPreconditioning(providerDevice, 'COOL', value);
      },

      getNextChargeSchedule(providerDevice: ProviderDevice): ScheduledCharge | null {
        const schedule = resolveNextChargeSchedule(providerDevice);

        if (schedule === null) {
          return null;
        }

        const startsAt = deadlineEngagesAt({
          schedule: { ...schedule, targetTime: new Date(schedule.targetTime) },
          deadlineEngageDays: config.vehicle.charge_deadline_engage_days,
        });

        return { ...schedule, startsAt: startsAt.toISOString() };
      },

      async setManualChargeSchedule(providerDevice: ProviderDevice, schedule: ScheduleChargeRequest | null) {
        providerDevice.meta.chargeSchedule = schedule ? {
          targetPercentage: schedule.targetPercentage,
          targetTime: schedule.targetTime,
        } satisfies ScheduleChargeRequest : undefined;
        providerDevice.meta.chargePlan = undefined;

        await providerDevice.save();
      },

      getPlannedChargeBlocks(providerDevice: ProviderDevice): PlannedChargeBlock[] {
        const plan = getPlan(providerDevice);

        if (plan === null) {
          return [];
        }

        const types: ChargeType[] = ['BAU', 'DEADLINE', 'PLUNGE'];

        // Coalesced purely for display - the plan itself is half-hour slots.
        return types.flatMap(type => groupIntoBlocks(plan.slots.filter(s => s.type === type), 0).map(b => ({
          start: b.start.toISOString(),
          end: b.end.toISOString(),
          type,
        })));
      },
    };
  },

  async synchronize() {
    const providerDevice = await syncCarState();
    const ev = providerDevice.getCapabilityInstance('ELECTRIC_VEHICLE');
    const [isCarReachable, chargeLimit] = await Promise.all([
      providerDevice.getCapabilityInstance('CONNECTIVITY').getIsConnected(),
      ev.getChargeLimitEvent(),
    ]);

    // The scheduler owns start/stop; the car's own limit is pinned at 100 so a
    // start command always takes effect (and if Karen is down it charges to
    // full rather than being stuck at a stale lower limit).
    if (!isReadOnly() && isCarReachable && chargeLimit !== null && chargeLimit.value !== 100) {
      await ev.setChargeLimit(100);
    }
  },
});

async function clearNextChargeIfExpired(providerDevice: ProviderDevice, now: Dayjs) {
  const stored = providerDevice.meta.chargeSchedule as ScheduleChargeRequest | undefined;

  if (!stored || !now.isAfter(dayjs(stored.targetTime))) {
    return;
  }

  logger.info('Charge schedule target time passed');

  providerDevice.meta.chargeSchedule = undefined;
  providerDevice.meta.chargePlan = undefined;

  await providerDevice.save();
}

async function chooseNextCharge(providerDevice: ProviderDevice, now: Dayjs) {
  if (providerDevice.meta.chargeSchedule) {
    return;
  }

  const next = pickNextChargeSchedule(config.vehicle.charge_schedules ?? [], now);

  if (!next) {
    return;
  }

  providerDevice.meta.chargeSchedule = {
    targetPercentage: next.targetPercentage,
    targetTime: next.targetTime.toISOString(),
  } satisfies ScheduleChargeRequest;
}

// ---------------------------------------------------------------------------
// Price-aware charging
// ---------------------------------------------------------------------------

// A deadline block wants charging but the car isn't - since when, and have we
// alerted for it. Reset once it charges (or leaves the block).
let deadlineNotChargingSince: Dayjs | null = null;
let deadlineAlertSent = false;

async function findEnergyCostInstance() {
  const [device] = await Device.findByCapabilityType('ENERGY_COST');

  if (device === undefined) {
    throw new Error('No ENERGY_COST device found to price charging against');
  }

  return device.getCapabilityInstance('ENERGY_COST');
}

function chargeRatePercentPerHour(): number {
  return (config.vehicle.charge_power_watts / 1000) / config.vehicle.battery_capacity_kwh * 100;
}

function getSchedule(providerDevice: ProviderDevice): { targetPercentage: number; targetTime: Date } | null {
  const stored = providerDevice.meta.chargeSchedule as ScheduleChargeRequest | undefined;

  return stored === undefined ? null : {
    targetPercentage: stored.targetPercentage,
    targetTime: new Date(stored.targetTime),
  };
}

function targetPercentageFor(providerDevice: ProviderDevice, type: ChargeType): number {
  switch (type) {
    case 'BAU':
      return config.vehicle.default_charge_limit;
    case 'PLUNGE':
      return config.vehicle.charge_plunge_limit;
    case 'DEADLINE': {
      const schedule = getSchedule(providerDevice);

      if (schedule === null) {
        throw new Error('Deadline slot planned without a charge schedule');
      }

      return schedule.targetPercentage;
    }
  }
}

// charge_plan_mode=readonly: a non-prod instance against the shared physical car
// still plans and populates the UI / insights, it just doesn't command the car.
function isReadOnly(): boolean {
  return config.vehicle.charge_plan_mode === 'readonly';
}

// The scheduler owns start/stop; the car's own limit is pinned at 100 (see
// synchronize), so a start command always takes effect and this is just:
// charge while inside a planned slot and below its target, otherwise stop. Re-issued
// each tick until the car reports it stuck.
async function applyPlan(providerDevice: ProviderDevice, now: Dayjs, plan: ChargePlan | null, chargePercentage: number) {
  const ev = providerDevice.getCapabilityInstance('ELECTRIC_VEHICLE');
  const [isCarReachable, isCharging] = await Promise.all([
    providerDevice.getCapabilityInstance('CONNECTIVITY').getIsConnected(),
    ev.getIsCharging(),
  ]);
  const activeSlot = plan === null ? undefined : findActiveSlot(plan.slots, now.toDate());
  const activeTarget = activeSlot === undefined ? null : targetPercentageFor(providerDevice, activeSlot.type);
  const desired = activeTarget !== null && chargePercentage < activeTarget;

  if (isReadOnly()) {
    logger.info(`Price-aware charging: [readonly] would set isCharging=${desired}`);
    return;
  }

  // Only a deadline slot alerts: a charge that's merely opportunistic failing to
  // start isn't worth waking anybody for. Ahead of the command, so a command that
  // throws can't skip it.
  const isFailingDeadlineCharge = plan !== null && activeSlot?.type === 'DEADLINE' && desired && !(isCarReachable && isCharging);

  if (isFailingDeadlineCharge) {
    deadlineNotChargingSince ??= now;

    if (!deadlineAlertSent && now.diff(deadlineNotChargingSince, 'minute') >= NOT_CHARGING_ALERT_MINUTES) {
      deadlineAlertSent = true;

      await Log.notify({
        severity: 'warning',
        devices: [await providerDevice.getDevice()],
        message: buildChargingFailureNotification(targetPercentageFor(providerDevice, 'DEADLINE'), dayjs(plan.deadline), isCarReachable),
      });
    }
  } else {
    deadlineNotChargingSince = null;
    deadlineAlertSent = false;
  }

  if (isCarReachable && desired !== isCharging) {
    logger.info(`Price-aware charging: setting isCharging=${desired}`);
    await ev.setIsCharging(desired);
  }
}

async function createPlan(providerDevice: ProviderDevice, slots: PriceSlot[], now: Dayjs, chargePercentage: number): Promise<ChargePlan> {
  // With no forward prices this yields an empty plan and nothing charges until
  // they arrive, pending the admin acting on the missing-prices alert.
  const plan = planCharge({
    slots,
    now: now.toDate(),
    chargePercentage,
    schedule: getSchedule(providerDevice),
    chargeRatePercentPerHour: chargeRatePercentPerHour(),
    defaultLimit: config.vehicle.default_charge_limit,
    plungeLimit: config.vehicle.charge_plunge_limit,
    deadlineEngageDays: config.vehicle.charge_deadline_engage_days,
    startBufferHours: config.vehicle.charge_start_buffer_hours,
  });

  providerDevice.meta.chargePlan = {
    end: plan.end.toISOString(),
    publishedEnd: plan.publishedEnd.toISOString(),
    slots: plan.slots.map(s => ({
      start: s.start.toISOString(),
      end: s.end.toISOString(),
      isEstimated: s.isEstimated,
      type: s.type,
    })),
    deadline: plan.deadline === null ? null : plan.deadline.toISOString(),
  } satisfies StoredChargePlan;

  await providerDevice.save();

  logger.info(`Price-aware charging: planned ${plan.slots.length} slot(s)${plan.deadline === null ? '' : ` for ${plan.deadline.toISOString()}`}`);

  return plan;
}

// A plan is fixed so it can't jitter as prices are restated, with two exceptions.
//
// Prices published past where the plan's ran out are strictly more information
// than it was built from. Agile publishes early afternoon, and business as usual
// only plans on published prices, so holding the old plan spends the evening on
// slots the new day beats outright. The forecast beyond them is the latest
// published day repeated, so its far end advancing with the clock adds nothing.
//
// And a plan made while a deadline was still far off must not sit frozen while
// that deadline creeps into engagement range, or it is missed outright. A
// publication reaches further than a typical deadline lead time, so this is the
// common case rather than an edge one.
function needsReplan(providerDevice: ProviderDevice, plan: ChargePlan, slots: PriceSlot[], now: Dayjs, chargePercentage: number): boolean {
  if (!now.isBefore(plan.end)) {
    return true;
  }

  const publishedEnd = slots.findLast(s => !s.isEstimated)?.end;

  if (publishedEnd !== undefined && publishedEnd > plan.publishedEnd) {
    return true;
  }

  const schedule = getSchedule(providerDevice);

  if (plan.deadline !== null || schedule === null) {
    return false;
  }

  return isDeadlineEngaged({
    schedule,
    now: now.toDate(),
    chargePercentage,
    chargeRatePercentPerHour: chargeRatePercentPerHour(),
    deadlineEngageDays: config.vehicle.charge_deadline_engage_days,
    startBufferHours: config.vehicle.charge_start_buffer_hours,
  });
}

async function runPriceAwareCharging(providerDevice: ProviderDevice, ev: ElectricVehicleInstance, now: Dayjs) {
  const [atHome, isCableConnected, chargePercentage] = await Promise.all([
    isAtHome(ev),
    ev.getIsCableConnected(),
    ev.getChargePercentage(),
  ]);

  // Away from home it's someone else's charger and tariff, so the car is left to
  // charge however it's been told to there.
  if (!atHome) {
    await clearPlan(providerDevice);

    deadlineNotChargingSince = null;
    deadlineAlertSent = false;
    return;
  }

  // Nothing can charge, and the plan is stale the moment the car leaves - it is
  // rebuilt from live SoC when the cable goes back in.
  if (!isCableConnected) {
    await clearPlan(providerDevice);
    await applyPlan(providerDevice, now, null, chargePercentage);
    return;
  }

  const energyCost = await findEnergyCostInstance();
  // The deadline pass can engage up to this many days out, well past where
  // published prices reach, so the tail comes back forecast.
  const slots = await energyCost.getForwardUnitRates(
    dayjs(now).add(config.vehicle.charge_deadline_engage_days, 'day').toDate()
  );

  let plan = getPlan(providerDevice);

  if (plan === null || needsReplan(providerDevice, plan, slots, now, chargePercentage)) {
    plan = await createPlan(providerDevice, slots, now, chargePercentage);
  }

  await applyPlan(providerDevice, now, plan, chargePercentage);
}

// Aligned ticks hit the half-hour slot boundaries exactly, so the 5-minute cadence
// is for what isn't aligned: reacting to the cable being plugged in, and stopping
// within five minutes of the charge limit rather than thirty.
nowAndSetCron(createBackgroundTransaction('vehicle:poll', async () => {
  const providerDevice = await syncCarState();
  const ev = providerDevice.getCapabilityInstance('ELECTRIC_VEHICLE');
  const now = dayjs();

  await clearNextChargeIfExpired(providerDevice, now);
  await chooseNextCharge(providerDevice, now);
  await runPriceAwareCharging(providerDevice, ev, now);
}), '*/5 * * * *');

nowAndSetCron(createBackgroundTransaction('vehicle:monthly-mileage', async () => {
  const providerDevice = await findVehicleDeviceOrError();
  const capability = providerDevice.getCapabilityInstance('ELECTRIC_VEHICLE');
  const startOfMonth = dayjs().startOf('month').toDate();
  const now = new Date();

  await ensureHistoricalMonthly(providerDevice, capability);
  await storeMonthlyAggregates(capability, startOfMonth, now, now);
}), '0 0 * * *');
