import { z } from 'zod';
import { ProviderDevice, Device, Log } from '../../models';
import { DeviceCapabilityEvents, HeatPumpInstance, HeatPumpDHWMode, DHWPlannedWindow, DHWTargetReason, DHWBoostSchedule } from '../../models/capabilities';
import type { DHWBoostMinutes } from '../../api/types';
import config from '../../config';
import dayjs from '../../dayjs';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import setCron from '../../helpers/set-cron';
import durableTimer from '../../helpers/durable-timer';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import logger from '../../logger';
import EbusClient from './client';
import { toPriceSlots, findCheapestWindow, haveForecastThrough, CheapestWindow } from '../../helpers/prices';
import { isWithinWindow } from '../../helpers/date';
import { isWithinTime } from '../../helpers/time';
import { timeRange } from '../../automations/schema';

const permittedWindowsCheck = z.array(timeRange).safeParse(config.ebusd.dhw_permitted_windows);

if (!permittedWindowsCheck.success) {
  throw new Error(`config is invalid; ebusd.dhw_permitted_windows:\n${z.prettifyError(permittedWindowsCheck.error)}`);
}

const permittedWindows = permittedWindowsCheck.data;

// Whole slots only: the slot's first and last instant both fall in the window.
function isPermittedSlot(window: { start: string; end: string }, slot: { start: Date; end: Date }): boolean {
  return isWithinTime(window.start, window.end, slot.start)
    && isWithinTime(window.start, window.end, dayjs(slot.end).subtract(1, 'millisecond').toDate());
}

// The current Auto plan: a single cheap block, written once and never revised
// until it rolls over. Persisted on device.meta rather than held in memory,
// because replanning needs a full forward-price horizon that isn't always
// available - a restart would otherwise drop the plan and be unable to rebuild it.
interface DHWPlan {
  start: Date;
  end: Date;
  targetTemp: number;
  reason: DHWTargetReason;
}

// device.meta is JSON, so the block's instants round-trip as ISO strings.
type StoredDHWPlan = Omit<DHWPlan, 'start' | 'end'> & { start: string; end: string };

function getPlan(providerDevice: ProviderDevice): DHWPlan | null {
  const stored = providerDevice.meta.dhwPlan as StoredDHWPlan | undefined;

  return stored === undefined ? null : {
    ...stored,
    start: new Date(stored.start),
    end: new Date(stored.end),
  };
}

async function setPlan(providerDevice: ProviderDevice, plan: DHWPlan): Promise<void> {
  providerDevice.meta.dhwPlan = {
    ...plan,
    start: plan.start.toISOString(),
    end: plan.end.toISOString(),
  } satisfies StoredDHWPlan;

  await providerDevice.save();
}

async function clearPlan(providerDevice: ProviderDevice): Promise<void> {
  if (providerDevice.meta.dhwPlan !== undefined) {
    providerDevice.meta.dhwPlan = undefined;

    await providerDevice.save();
  }
}

async function findEnergyCostInstance() {
  const devices = await Device.findByCapabilityType('ENERGY_COST');

  if (devices.length === 0) {
    throw new Error('DHW scheduler: no ENERGY_COST device');
  }

  return devices[0].getCapabilityInstance('ENERGY_COST');
}

export function getPlannedDHWWindow(providerDevice: ProviderDevice): DHWPlannedWindow | null {
  const plan = getPlan(providerDevice);

  return plan === null ? null : {
    start: plan.start.toISOString(),
    end: plan.end.toISOString(),
    targetTemp: plan.targetTemp,
    reason: plan.reason,
  };
}

// The heat pump lands a degree or two below setpoint, so a reading this far
// under the target still counts as a completed pasteurising run.
function legionellaThreshold(): number {
  return config.ebusd.dhw_legionella_target_temp - config.ebusd.dhw_legionella_temp_tolerance;
}

// Start times of the cylinder heat-ups that reached legionella temperature in
// [since, until), most recent first (so `limit` keeps the newest).
export async function getLegionellaCycles(providerDevice: ProviderDevice, since: Date, until: Date, limit?: number): Promise<Date[]> {
  const events = await providerDevice.getCapabilityInstance('HEAT_PUMP').getDHWTemperatureHistory({
    since,
    until,
    value: { gte: legionellaThreshold() },
    limit,
  });

  return events.map(event => event.start);
}

async function resolveTarget(providerDevice: ProviderDevice, window: CheapestWindow): Promise<{ targetTemp: number, reason: DHWTargetReason }> {
  const [lastCycle] = await getLegionellaCycles(
    providerDevice,
    dayjs().subtract(config.ebusd.dhw_legionella_max_interval_days, 'day').toDate(),
    new Date(),
    1,
  );

  if (lastCycle == null) {
    return { targetTemp: config.ebusd.dhw_legionella_target_temp, reason: 'LEGIONELLA' };
  }

  if (window.averagePence < 0) {
    return { targetTemp: config.ebusd.dhw_plunge_target_temp, reason: 'PLUNGE' };
  }

  return { targetTemp: config.ebusd.dhw_standard_target_temp, reason: 'STANDARD' };
}

// Whether Auto wants DHW enabled right now, planning a fresh block only when we
// hold a full horizon of forward prices. A plan, once written, is run as-is and
// never recalculated - so the block can't drift.
async function resolveAutoState(providerDevice: ProviderDevice, heatPump: HeatPumpInstance): Promise<boolean> {
  const now = new Date();
  const plan = getPlan(providerDevice);

  if (plan !== null) {
    if (now < plan.end) {
      return isWithinWindow(plan, now);
    }

    await clearPlan(providerDevice);
  }

  const horizonHours = config.ebusd.dhw_planning_horizon_hours;
  const until = dayjs(now).add(horizonHours, 'hour').toDate();

  const energyCost = await findEnergyCostInstance();
  const events = await energyCost.getUnitRateHistory({ since: now, until });

  // Settled prices only, never `getForwardUnitRates` - a real immersion run
  // shouldn't be committed against a forecast. No full forward window yet means
  // stay off; the octopus service raises the admin alert if prices are overdue.
  if (!haveForecastThrough(events, until)) {
    return false;
  }

  const blockMinutes = await heatPump.getDHWMaxChargeTime();

  if (blockMinutes <= 0) {
    return false;
  }

  const permittedSlots = toPriceSlots(events, now, until)
    .filter(slot => permittedWindows.some(w => isPermittedSlot(w, slot)));
  const window = findCheapestWindow(permittedSlots, blockMinutes, now, until);

  if (window === null) {
    return false;
  }

  const { targetTemp, reason } = await resolveTarget(providerDevice, window);

  await setPlan(providerDevice, { start: window.start, end: window.end, targetTemp, reason });
  logger.info(`DHW: scheduled ${reason} block ${window.start.toISOString()} - ${window.end.toISOString()} @ ${window.averagePence.toFixed(2)}p/kWh, target ${targetTemp}°C`);

  return isWithinWindow(window, now);
}

// The single writer of HwcOpMode and HwcTempDesired. Resolves the desired state
// in priority order and issues one ebusd write each, only when it differs from
// the controller.
//
// dhw_plan_mode=readonly lets a non-prod instance run this loop against the
// shared physical heat pump without writing to it - it still resolves the plan
// (so the UI / insights reflect what it *would* do), it just doesn't touch the
// controller.
async function reconcile(): Promise<void> {
  const client = new EbusClient(config.ebusd.host, config.ebusd.port);
  const providerDevice = await ProviderDevice.findByProviderIdOrError('ebusd', 'heatpump');
  const heatPump = providerDevice.getCapabilityInstance('HEAT_PUMP');

  const [mode, isBoosting] = await Promise.all([
    heatPump.getDHWMode(),
    heatPump.getDHWBoost(),
  ]);

  let shouldBeOn: boolean;

  if (isBoosting) {
    // A one-time load is running: hold the circuit enabled and leave the
    // controller to revert HwcSFMode to `auto` itself when it's done. The plan
    // stands - a boost is a transient override of what's happening now, not a
    // change to the day's schedule, and a boost only reaches the standard
    // setpoint so it can't stand in for a raised-target block.
    shouldBeOn = true;
  } else if (mode === 'OFF') {
    shouldBeOn = false;

    await clearPlan(providerDevice);
  } else {
    shouldBeOn = await resolveAutoState(providerDevice, heatPump);
  }

  const readonly = config.ebusd.dhw_plan_mode === 'readonly';
  const plan = getPlan(providerDevice);
  const blockIsLive = plan !== null && isWithinWindow(plan, new Date());

  // The plan's setpoint applies only while its block is live. Outside it - a
  // block still ahead, a finished block, or a boost running on its own -
  // HwcTempDesired drops back to standard rather than sitting at plunge/legionella temp.
  const desiredTargetTemp = (shouldBeOn && blockIsLive)
    ? plan.targetTemp
    : config.ebusd.dhw_standard_target_temp;

  const currentTargetTemp = await client.getDHWTargetTemp();

  // A live block is the only time a stalled charge matters, so this is the
  // only time it's worth the extra ebus round trips - logged every cycle
  // (not just on writes) so a run that silently falls short of its target
  // still leaves a trail to diagnose from.
  if (blockIsLive) {
    const [cylinderTemp, detailedStatus, compressorBlockMinutes, currentError] = await Promise.all([
      client.getHotWaterCylinderTemperature(),
      client.getDetailedStatus(),
      client.getCompressorBlockMinutes(),
      client.getCurrentError(),
    ]);

    logger.info(`DHW: block live (${plan.reason} → ${plan.targetTemp}°C, ends ${plan.end.toISOString()}) - cylinder ${cylinderTemp}°C, controller target ${currentTargetTemp}°C, status "${detailedStatus}", compressor block ${compressorBlockMinutes}min, error "${currentError}"`);
  }

  // Write the setpoint before enabling the circuit, so a raised-target block
  // heats towards it from the start rather than after the next reconcile.
  if (currentTargetTemp !== desiredTargetTemp) {
    if (readonly) {
      logger.info(`DHW: [readonly] would set HwcTempDesired ${desiredTargetTemp}°C`);
    } else {
      await client.setDHWTargetTemp(desiredTargetTemp);
    }
  }

  if (await heatPump.getDHWIsOn() !== shouldBeOn) {
    if (readonly) {
      logger.info(`DHW: [readonly] would set HwcOpMode ${shouldBeOn ? 'manual' : 'off'}`);
    } else {
      await client.setDHWOpMode(shouldBeOn ? 'manual' : 'off');
    }
  }
}

// Recovery is resolveTarget retrying a legionella block on each Auto cycle until
// it lands; this only tells admins when that still hasn't happened in time.
async function alertIfLegionellaOverdue(): Promise<void> {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('ebusd', 'heatpump');
  const heatPump = providerDevice.getCapabilityInstance('HEAT_PUMP');
  const days = config.ebusd.dhw_legionella_max_interval_days;

  // DHWMode=OFF deliberately suppresses the pasteurising run, so overdue is
  // expected then, not a fault.
  if (await heatPump.getDHWMode() === 'OFF') {
    return;
  }

  // resolveTarget schedules a catch-up run the moment it goes overdue, so wait
  // out the grace period for that to land before crying wolf.
  const lookbackDays = days + config.ebusd.dhw_legionella_alert_grace_days;
  const [lastCycle] = await getLegionellaCycles(providerDevice, dayjs().subtract(lookbackDays, 'day').toDate(), new Date(), 1);

  if (lastCycle != null) {
    return;
  }

  logger.warn(`DHW: hot water has not reached ${legionellaThreshold()}°C in over ${days} days`);

  await Log.notify({
    severity: 'notice',
    devices: [await providerDevice.getDevice()],
    message: `Hot water has not reached ${legionellaThreshold()}°C in over ${days} days. The legionella cycle may be failing to complete.`,
  });
}

export async function setDHWMode(mode: HeatPumpDHWMode): Promise<void> {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('ebusd', 'heatpump');

  await providerDevice.getCapabilityInstance('HEAT_PUMP').setDHWModeState(mode);
  await reconcile();
}

type BoostTimerPayload = { startedAt: string; minutes: Exclude<DHWBoostMinutes, 0> };

const BOOST_TIMER_KEY = 'heatpump';

const boostTimer = durableTimer<BoostTimerPayload>('dhw-boost', () => setDHWBoostMinutes(0));

// The controller can end the load itself, at setpoint or HwcMaxChargeTime.
DeviceCapabilityEvents.onHeatPumpDHWBoostEnd(() => boostTimer.cancel(BOOST_TIMER_KEY));

export function getDHWBoostSchedule(): DHWBoostSchedule | null {
  const payload = boostTimer.getPendingPayload(BOOST_TIMER_KEY);

  return payload === undefined ? null : {
    minutes: payload.minutes,
    endsAt: dayjs(payload.startedAt).add(payload.minutes, 'minute').toDate(),
  };
}

// Starting writes HwcSFMode = load - the same one-time cylinder charge the panel
// button triggers. HwcOpMode is forced to `manual` first so the circuit runs
// even when the base mode is OFF. The controller can still end the load sooner
// (at setpoint, or when HwcMaxChargeTime expires), so `minutes` is only a cap.
export async function setDHWBoostMinutes(minutes: DHWBoostMinutes): Promise<void> {
  const client = new EbusClient(config.ebusd.host, config.ebusd.port);
  const providerDevice = await ProviderDevice.findByProviderIdOrError('ebusd', 'heatpump');
  const heatPump = providerDevice.getCapabilityInstance('HEAT_PUMP');

  if (minutes === 0) {
    boostTimer.cancel(BOOST_TIMER_KEY);

    await client.setDHWSpecialFunction('auto');
    await heatPump.setDHWBoostState(false);
  } else {
    const startedAt = boostTimer.getPendingPayload(BOOST_TIMER_KEY)?.startedAt ?? dayjs().toISOString();
    const endsAt = dayjs(startedAt).add(minutes, 'minute');

    if (!await heatPump.getDHWBoost()) {
      await client.setDHWOpMode('manual');
      await client.setDHWSpecialFunction('load');

      await Promise.all([
        heatPump.setDHWBoostState(true),
        heatPump.setDHWIsOnState(true),
      ]);
    }

    boostTimer.start(BOOST_TIMER_KEY, dayjs.duration(endsAt.diff(dayjs())), { startedAt, minutes });
  }

  await reconcile();
}

nowAndSetCron(
  createBackgroundTransaction('ebusd:dhw', reconcile),
  config.ebusd.dhw_check_cron
);

// A readonly instance watches a heat pump another instance drives, and that one
// already sends the alert.
if (config.ebusd.dhw_plan_mode !== 'readonly') {
  setCron(
    createBackgroundTransaction('ebusd:dhw-legionella-check', alertIfLegionellaOverdue),
    config.ebusd.dhw_legionella_alert_check_cron
  );
}
