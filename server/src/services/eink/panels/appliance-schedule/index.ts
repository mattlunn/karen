import { Device } from '../../../../models';
import config from '../../../../config';
import dayjs from '../../../../dayjs';
import nowAndSetCron from '../../../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../../../helpers/newrelic';
import { toPriceSlots } from '../../../../helpers/prices';
import { EnergyCostCapability } from '../../../../models/capabilities';
import { registerPanel } from '../../registry';
import { planAppliance, priceWindows } from './plan';
import { loadApplianceProfiles } from './profiles';
import { renderAppliancePanel, AppliancePanelData, AppliancePanelRow, WIDTH, HEIGHT } from './render';

const PANEL_ID = 'appliance-schedule';

const VIEW_HOURS = 12;
const BASELINE_WINDOW_DAYS = 7;

async function getEnergyCostCapability() {
  const devices = await Device.findByCapability('ENERGY_COST');

  return devices.length === 0 ? null : devices[0].getEnergyCostCapability();
}

let cachedPng: Buffer | null = null;
let cachedJson: unknown = null;

// Flat average pence/kWh over the trailing window: what each option's percentage
// is judged against, and what decides which prices count as cheap or peak.
async function getBaselinePencePerKwh(energyCost: EnergyCostCapability, now: Date): Promise<number> {
  const since = dayjs(now).subtract(BASELINE_WINDOW_DAYS, 'day').toDate();
  const events = await energyCost.getUnitRateHistory({ since, until: now });
  const slots = toPriceSlots(events, since, now);

  return slots.reduce((sum, slot) => sum + slot.pence, 0) / slots.length;
}

async function render(): Promise<void> {
  const energyCost = await getEnergyCostCapability();

  if (energyCost === null) {
    throw new Error('No ENERGY_COST device found to plan appliance runs against');
  }

  const now = new Date();
  const profiles = loadApplianceProfiles();
  // Room for a cheap window kept whole past the view, and for runs that finish inside it.
  const slots = await energyCost.getForwardUnitRates(dayjs(now).add(1, 'day').toDate());
  const baselinePencePerKwh = await getBaselinePencePerKwh(energyCost, now);
  const windows = priceWindows(slots, now, VIEW_HOURS, baselinePencePerKwh);
  const rows: AppliancePanelRow[] = profiles.map(profile => ({
    profile,
    plan: planAppliance({ slots, windows, now, profile, baselinePencePerKwh }),
  }));
  const data: AppliancePanelData = { now, windows, rows };

  cachedPng = renderAppliancePanel(data);
  cachedJson = {
    now: data.now.toISOString(),
    windows: data.windows,
    rows: data.rows.map(row => ({
      id: row.profile.id,
      label: row.profile.label,
      plan: row.plan,
    })),
  };
}

nowAndSetCron(createBackgroundTransaction('eink:appliance-schedule:render', render), config.eink.appliance_schedule.render_cron);

registerPanel({
  id: PANEL_ID,
  width: WIDTH,
  height: HEIGHT,
  renderPng: () => cachedPng,
  renderJson: () => cachedJson,
});
