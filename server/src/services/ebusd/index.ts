import { ProviderDevice, Log } from '../../models';
import { HeatPumpMode, HeatPumpDHWMode } from '../../models/capabilities';
import type { DHWBoostMinutes } from '../../api/types';
import config from '../../config';
import dayjs from '../../dayjs';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import setCron from '../../helpers/set-cron';
import { filterClampAndSortHistory } from '../../helpers/history';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import { formatDuration } from '../../helpers/date';
import EbusClient from './client';
import { storeRunningMetrics } from './history';
import { setDHWMode, setDHWBoostMinutes, getDHWBoostSchedule, getPlannedDHWWindow, getLegionellaCycles } from './dhw';

const STATUSCODE_TO_MODE: Record<string, HeatPumpMode> = {
  'Heating': 'HEATING',
  'Warm Water': 'DHW',
  'Standby': 'STANDBY',
  'Deicing active': 'DEICING',
  'Frost protection': 'FROST_PROTECTION',
};

// The 10kW aroTHERM Plus is the 12kW unit, software-limited to this compressor speed.
const MAX_COMPRESSOR_MODULATION = 82;

ProviderDevice.registerProvider('ebusd', {
  getCapabilityTypes() {
    return ['HEAT_PUMP', 'ENERGY_MONITOR', 'CONNECTIVITY'];
  },

  provideHeatPumpCapability() {
    return {
      setDHWMode: (_device: ProviderDevice, mode: HeatPumpDHWMode) => setDHWMode(mode),
      setDHWBoostMinutes: (_device: ProviderDevice, minutes: DHWBoostMinutes) => setDHWBoostMinutes(minutes),
      getDHWBoostSchedule: () => getDHWBoostSchedule(),
      getPlannedDHWWindow: (providerDevice: ProviderDevice) => getPlannedDHWWindow(providerDevice),
      getLegionellaCycles: (providerDevice: ProviderDevice, since: Date, until: Date, limit?: number) => getLegionellaCycles(providerDevice, since, until, limit),
    };
  },

  async synchronize() {
    const providerDevice = await ProviderDevice.findOrBuildByProviderId('ebusd', 'heatpump');

    providerDevice.manufacturer = 'Vaillant';
    providerDevice.model = 'aroTHERM Plus';

    await providerDevice.saveWithDevice('Heat Pump');
  }
});

nowAndSetCron(createBackgroundTransaction('ebusd:poll', async () => {
  const client = new EbusClient(config.ebusd.host, config.ebusd.port);
  const providerDevice = await ProviderDevice.findByProviderIdOrError('ebusd', 'heatpump');
  const heatPumpCapability = providerDevice.getCapabilityInstance('HEAT_PUMP');
  const energyMonitorCapability = providerDevice.getCapabilityInstance('ENERGY_MONITOR');

  async function updateState<T>(getter: () => Promise<T>, updater: (value: T) => Promise<unknown>) {
    await updater(await getter());
  }

  function roundTo1DecimalPlace(val: number) {
    return Math.round(val * 10) / 10;
  }

  const results = await Promise.allSettled([
    updateState(() => client.getOutsideTemperature(), (v) => heatPumpCapability.setOutsideTemperatureState(roundTo1DecimalPlace(v))),

    updateState(() => client.getActualFlowTemperature(), (v) => heatPumpCapability.setActualFlowTemperatureState(roundTo1DecimalPlace(v))),
    updateState(() => client.getDesiredFlowTemperature(), (v) => heatPumpCapability.setDesiredFlowTemperatureState(roundTo1DecimalPlace(v))),
    updateState(() => client.getReturnTemperature(), (v) => heatPumpCapability.setReturnTemperatureState(roundTo1DecimalPlace(v))),

    updateState(() => client.getCompressorModulation(), (v) => heatPumpCapability.setCompressorModulationState(roundTo1DecimalPlace(v * 100 / MAX_COMPRESSOR_MODULATION))),

    updateState(() => client.getHotWaterCylinderTemperature(), (v) => heatPumpCapability.setDHWTemperatureState(v)),
    updateState(() => client.getSystemPressure(), (v) => heatPumpCapability.setSystemPressureState(v)),

    updateState(() => client.getCurrentPower(), (v) => Promise.all([
      heatPumpCapability.setCurrentPowerState(roundTo1DecimalPlace(v)),
      // ebusd reports power in kW; the energy monitor works in W, like every other device.
      energyMonitorCapability.setCurrentPowerState(v * 1000)
    ])),
    updateState(() => client.getCurrentYield(), (v) => heatPumpCapability.setCurrentYieldState(roundTo1DecimalPlace(v))),
    updateState(() => client.getMode(), (raw) => {
      const mode = STATUSCODE_TO_MODE[raw];

      if (!mode) {
        throw new Error(`Unknown ebusd statuscode "${raw}"`);
      }

      return heatPumpCapability.setModeState(mode);
    }),
    updateState(() => client.getDHWIsOn(), (v) => heatPumpCapability.setDHWIsOnState(v)),
    updateState(() => client.getDHWIsBoosting(), (v) => heatPumpCapability.setDHWBoostState(v)),
    updateState(() => client.getDHWMaxChargeTime(), (v) => heatPumpCapability.setDHWMaxChargeTimeState(v)),
    updateState(() => client.getDetailedStatus(), (v) => heatPumpCapability.setDetailedStatusState(v)),
    updateState(() => client.getCompressorBlockMinutes(), (v) => heatPumpCapability.setCompressorBlockMinutesState(v)),
    updateState(() => client.getCurrentError(), (v) => heatPumpCapability.setCurrentErrorState(v))
  ]);

  const anySucceeded = results.some(r => r.status === 'fulfilled');
  const failures = results.filter(r => r.status === 'rejected');

  await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(anySucceeded);

  if (failures.length > 0) {
    throw failures[0].reason;
  }
}), config.ebusd.poll_cron);

// Averaged, as the pressure briefly dips each time the heat pump cycles.
setCron(createBackgroundTransaction('ebusd:system-pressure', async () => {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('ebusd', 'heatpump');
  const heatPumpCapability = providerDevice.getCapabilityInstance('HEAT_PUMP');
  const until = new Date();
  const since = dayjs(until).subtract(config.ebusd.system_pressure_average_minutes, 'minute').toDate();
  const history = filterClampAndSortHistory(await heatPumpCapability.getSystemPressureHistory({ since, until }), since, until, false);
  let weightedPressure = 0;
  let coveredMilliseconds = 0;

  for (const event of history) {
    const duration = dayjs(event.end).diff(event.start);

    weightedPressure += event.value * duration;
    coveredMilliseconds += duration;
  }

  if (coveredMilliseconds === 0) {
    return;
  }

  const averagePressure = weightedPressure / coveredMilliseconds;

  if (averagePressure < config.ebusd.system_pressure_low_bar) {
    if (await heatPumpCapability.setIsSystemPressureLowState(true)) {
      await Log.notify({
        severity: 'notice',
        devices: [await heatPumpCapability.getDevice()],
        message: 'Heating system pressure is low.'
      });
    }
  } else if (averagePressure >= config.ebusd.system_pressure_recovered_bar) {
    const event = await heatPumpCapability.setIsSystemPressureLowState(false);

    if (event) {
      await Log.notify({
        severity: 'notice',
        devices: [await heatPumpCapability.getDevice()],
        message: `✅ Heating system pressure has recovered, after being low for ${formatDuration(dayjs(event.end).diff(event.start, 'second'))}.`
      });
    }
  }
}), config.ebusd.system_pressure_check_cron);

nowAndSetCron(createBackgroundTransaction('ebusd:daily-metrics', async () => {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('ebusd', 'heatpump');

  await storeRunningMetrics(providerDevice, providerDevice.getCapabilityInstance('HEAT_PUMP'));
}), '*/15 * * * *');