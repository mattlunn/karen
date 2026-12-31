import { ProviderDevice, Log } from '../../models';
import config from '../../config';
import dayjs from '../../dayjs';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import setCron from '../../helpers/set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import logger from '../../logger';
import { haveForecastThrough, PriceSlot, repeatLatestDay, toPriceSlots } from '../../helpers/prices';
import type { CapabilityType } from '../../models/capabilities';
import { getTariffPeriods } from '../../helpers/tariffs';
import { getUnitRates, getStandingCharges, getSmartMeterDeviceId, getTelemetry } from './clients/kraken';

const PROVIDER_ID = 'electricity-meter';

// How far ahead of `now` to ask Kraken for unit rates / standing charges.
// Agile's real horizon peaks at ~31h (the ~16:00 publish covers through 23:00
// the following day), so 24 would truncate the most valuable part. `period_to`
// is only an upper bound, so over-asking just returns whatever exists.
const FORWARD_WINDOW_HOURS = 48;

ProviderDevice.registerProvider('kraken', {
  getCapabilityTypes(): CapabilityType[] {
    return config.kraken.account === undefined ? ['ENERGY_COST'] : ['ENERGY_MONITOR', 'ENERGY_COST'];
  },

  // Beyond what the supplier has published, assume its latest day repeats, which is
  // exact for a fixed-window tariff like Cosy. Built per call rather than
  // persisted as events, so a forecast can never be mistaken for - or
  // contaminate the trailing median built from - a settled price.
  provideEnergyCostCapability() {
    return {
      async getForecastSlots(providerDevice: ProviderDevice, since: Date, until: Date): Promise<PriceSlot[]> {
        // Two days, since the 24h before a clock change spans 23 or 25 local
        // hours and so misses one time of day.
        const recentStart = dayjs(since).subtract(2, 'day').toDate();
        const events = await providerDevice.getCapabilityInstance('ENERGY_COST').getUnitRateHistory({ since: recentStart, until: since });

        return repeatLatestDay(toPriceSlots(events, recentStart, since), since, until);
      },
    };
  },

  async synchronize() {
    const providerDevice = await ProviderDevice.findOrBuildByProviderId('kraken', PROVIDER_ID);

    providerDevice.manufacturer = 'Kraken';
    providerDevice.model = 'Smart Meter';

    if (config.kraken.account !== undefined) {
      providerDevice.meta.telemetryDeviceId = await getSmartMeterDeviceId(config.kraken.account);
    }

    await providerDevice.saveWithDevice('Electricity Meter');
  },
});

// Fetches a time-series forward from the latest stored event (or the
// device's creation when there is none) and applies each item.
async function sync<T>(
  providerDevice: ProviderDevice,
  until: Date,
  getLatest: () => Promise<{ start: Date } | null>,
  fetchItems: (since: Date, until: Date) => Promise<T[]>,
  apply: (item: T) => Promise<unknown>
) {
  const latest = await getLatest();
  const since = latest?.start ?? providerDevice.createdAt;

  for (const item of await fetchItems(since, until)) {
    await apply(item);
  }
}

// Unit rates / standing charges only - current power comes from the live
// smart-meter telemetry poll below, since the half-hourly consumption
// endpoint runs ~24h (or more) behind and shouldn't be presented as "current".
async function pollRates(providerDevice: ProviderDevice) {
  const until = dayjs().add(FORWARD_WINDOW_HOURS, 'hour').toDate();
  const tariffs = getTariffPeriods();
  const energyCost = providerDevice.getCapabilityInstance('ENERGY_COST');

  // Unit rates / standing charges: on Agile, Octopus publishes the next day's
  // rates around 16:00, so fetching ahead of `now` records them as ordinary
  // forward-dated events for the DHW / EV schedulers to plan against.
  await sync(
    providerDevice, until,
    () => energyCost.getUnitRateEvent(),
    (since, to) => getUnitRates(tariffs, since, to),
    (rate) => energyCost.setUnitRateState(rate.value, rate.start)
  );

  await sync(
    providerDevice, until,
    () => energyCost.getStandingChargeEvent(),
    (since, to) => getStandingCharges(tariffs, since, to),
    (standingCharge) => energyCost.setStandingChargeState(standingCharge.value, standingCharge.start)
  );
}

// Checked once each evening: if we don't hold unit rates covering the next 24h
// (on Agile, tomorrow's publish ~16:00-19:00), the DHW / EV schedulers can't
// plan and just sit off - so tell admins.
async function checkForwardPricesAvailable() {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('kraken', PROVIDER_ID);
  const now = new Date();
  const until = dayjs(now).add(24, 'hour').toDate();
  const events = await providerDevice.getCapabilityInstance('ENERGY_COST').getUnitRateHistory({ since: now, until });

  if (haveForecastThrough(events, until)) {
    return;
  }

  logger.warn('Kraken: no forward prices for the next 24h');

  await Log.notify({
    severity: 'notice',
    devices: [await providerDevice.getDevice()],
    message: 'No electricity prices available for the next 24 hours yet. Devices relying on forecasting (e.g. DHW and EV) are impacted.',
  });
}

// Home Mini telemetry: near-real-time (sub-minute) wattage readings, polled
// far more frequently than the half-hourly consumption/rates data above.
async function pollCurrentPower(providerDevice: ProviderDevice) {
  const { account } = config.kraken;

  if (account === undefined) {
    return;
  }

  const telemetryDeviceId = providerDevice.meta.telemetryDeviceId as string | undefined;

  // synchronize() sets both of these up and runs fire-and-forget at provider
  // registration, so it may not have completed yet on a fresh start - skip
  // this tick and pick it up on the next one.
  if (!telemetryDeviceId || !providerDevice.capabilityInstances!.some(({ type }) => type === 'ENERGY_MONITOR')) {
    return;
  }

  const now = new Date();
  const energyMonitor = providerDevice.getCapabilityInstance('ENERGY_MONITOR');

  await sync(
    providerDevice, now,
    () => energyMonitor.getCurrentPowerEvent(),
    (since, until) => getTelemetry(account, telemetryDeviceId, since, until),
    (reading) => energyMonitor.setCurrentPowerState(reading.demandWatts, reading.readAt, now)
  );
}

nowAndSetCron(createBackgroundTransaction('kraken:poll-rates', async () => {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('kraken', PROVIDER_ID);

  await pollRates(providerDevice);
}), config.kraken.poll_rates_cron);

nowAndSetCron(createBackgroundTransaction('kraken:poll-current-power', async () => {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('kraken', PROVIDER_ID);

  await pollCurrentPower(providerDevice);
}), config.kraken.poll_current_power_cron);

setCron(
  createBackgroundTransaction('kraken:forward-price-check', checkForwardPricesAvailable),
  config.kraken.forward_price_check_cron
);
