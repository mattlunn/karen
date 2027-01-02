import { Device } from '../../../../models';
import config from '../../../../config';
import dayjs from '../../../../dayjs';
import nowAndSetCron from '../../../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../../../helpers/newrelic';
import { PriceSlot, startOfSlot, toPriceSlots } from '../../../../helpers/prices';
import { registerPanel } from '../../registry';
import { Machine, planAppliances } from './plan';
import { renderAppliancePanel, WIDTH, HEIGHT } from './render';

const PANEL_ID = 'appliance-schedule';

// Enough to hold the previous cheap window, and the two after it.
const LOOK_BACK_HOURS = 36;
const LOOK_AHEAD_HOURS = 48;

let cachedPng: Buffer | null = null;
let cachedJson: unknown = null;

function toMachine(machine: typeof config.eink.appliance_schedule.washer): Machine {
  return {
    cycleMinutes: machine.cycle_minutes,
    delayMinHours: machine.delay_min_hours,
    delayMaxHours: machine.delay_max_hours,
  };
}

async function getPriceSlots(now: Date): Promise<PriceSlot[]> {
  const [energyCostDevice] = await Device.findByCapabilityType('ENERGY_COST');

  if (energyCostDevice === undefined) {
    throw new Error('No ENERGY_COST device found to plan appliance runs against');
  }

  const energyCost = energyCostDevice.getCapabilityInstance('ENERGY_COST');
  const forward = await energyCost.getForwardUnitRates(dayjs(now).add(LOOK_AHEAD_HOURS, 'hour').toDate());
  const since = startOfSlot(dayjs(now).subtract(LOOK_BACK_HOURS, 'hour').toDate());
  const until = forward.at(0)?.start ?? now;
  const past = toPriceSlots(await energyCost.getUnitRateHistory({ since, until }), since, until);

  return [...past, ...forward];
}

async function render(): Promise<void> {
  const { washer, dryer, wash_before_dry_finish_by } = config.eink.appliance_schedule;
  const now = new Date();
  const washerDevice = await Device.findByNameOrError(washer.device_name);
  const plan = planAppliances({
    slots: await getPriceSlots(now),
    now,
    washer: toMachine(washer),
    dryer: toMachine(dryer),
    washBeforeDryFinishBy: wash_before_dry_finish_by,
    latestWasherRun: await washerDevice.getCapabilityInstance('APPLIANCE').getIsRunningEvent(),
  });

  cachedPng = renderAppliancePanel(now, plan);
  cachedJson = { now: now.toISOString(), plan };
}

nowAndSetCron(createBackgroundTransaction('eink:appliance-schedule:render', render), config.eink.appliance_schedule.render_cron);

registerPanel({
  id: PANEL_ID,
  width: WIDTH,
  height: HEIGHT,
  renderPng: () => cachedPng,
  renderJson: () => cachedJson,
});
