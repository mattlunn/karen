import { ProviderDevice } from '../../models';
import { ScheduledChange } from '../../models/capabilities';
import TadoClient, { TadoClientError, Zone, ZoneOverlayResponse, ZoneState, ZoneTimetableBlock, ZonesState, exchangeRefreshTokenForAccessToken } from './client';
import config from '../../config';
import state from '../../state';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import dayjs from '../../dayjs';
import getTimetabledTemperature from './helpers/get-timetabled-temperature';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import logger from '../../logger';
import setCron from '../../helpers/set-cron';

const nextScheduledChangeCache = new Map<string, ZoneState['nextScheduleChange']>();
const deviceTimetableCache = new Map<string, ZoneTimetableBlock[]>();

setCron(() => {
  deviceTimetableCache.clear();

  for (const [key, value] of nextScheduledChangeCache) {
    if (value === null) {
      nextScheduledChangeCache.delete(key);
    }
  }
}, '0 0 * * *');

const getAccessToken = (() => {
  let token: { accessToken: string, expiresAt: number } | null = null;

  async function getNewAccessToken(): Promise<string> {
    if (!token || token.expiresAt < Date.now() + 1000 * 60) {
      const oldRefreshToken = state.getOrThrow<string>('tado.refresh_token');

      if (!token) {
        logger.info(`Tado: starting with refresh token ...${oldRefreshToken?.slice(-8)}`);
      }

      const newToken = await exchangeRefreshTokenForAccessToken(oldRefreshToken);

      token = {
        accessToken: newToken.accessToken,
        expiresAt: newToken.expiresAt
      };

      logger.info(`Tado: exchanged refresh token ...${oldRefreshToken?.slice(-8)} → ...${newToken.refreshToken?.slice(-8)}`);

      state.set('tado.refresh_token', newToken.refreshToken);
    }

    return token.accessToken;
  }

  let pendingRequestForAccessToken: Promise<string> | null = null;

  return (): Promise<string> => {
    if (pendingRequestForAccessToken) {
      return pendingRequestForAccessToken;
    } else {
      return pendingRequestForAccessToken = getNewAccessToken().finally(() => {
        pendingRequestForAccessToken = null;
      });
    }
  };
})();

let zonesCache: { zones: Zone[], fetchedAt: Date } | null = null;

async function getZonesFetchedWithinTheLastHour(client: TadoClient): Promise<Zone[]> {
  if (zonesCache === null || dayjs().diff(zonesCache.fetchedAt, 'hour', true) >= 1) {
    zonesCache = {
      zones: await client.getZones(),
      fetchedAt: new Date()
    };
  }

  return zonesCache.zones;
}

async function updateTargetTemperatureFromOverlay(providerDevice: ProviderDevice, overlay: ZoneOverlayResponse): Promise<void> {
  const thermostat = providerDevice.getCapabilityInstance('THERMOSTAT');
  const targetTemp = overlay.setting.power === 'ON' ? overlay.setting.temperature.celsius : 0;

  await thermostat.setTargetTemperatureState(targetTemp, new Date());
}

ProviderDevice.registerProvider('tado', {
  getCapabilityTypes() {
    return [
      'HUMIDITY_SENSOR',
      'TEMPERATURE_SENSOR',
      'THERMOSTAT',
      'BATTERY_LOW_INDICATOR',
      'CONNECTIVITY'
    ];
  },

  provideThermostatCapability() {
    return {
      async setTargetTemperature(providerDevice: ProviderDevice, value: number) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const response = await client.setHeatingPowerForZone(providerDevice.providerId, value, 'MANUAL');

        await updateTargetTemperatureFromOverlay(providerDevice, response);
      },

      async setTargetTemperatureUntilNextScheduledChange(providerDevice: ProviderDevice, value: number) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const response = await client.setHeatingPowerForZone(providerDevice.providerId, value, 'NEXT_TIME_BLOCK');

        await updateTargetTemperatureFromOverlay(providerDevice, response);
      },

      async setTargetTemperatureUntil(providerDevice: ProviderDevice, value: number, until: Date) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const durationInSeconds = Math.round(dayjs(until).diff(dayjs(), 'second', true));
        const response = await client.setHeatingPowerForZone(providerDevice.providerId, value, { durationInSeconds });

        await updateTargetTemperatureFromOverlay(providerDevice, response);
      },

      async setIsOn(providerDevice: ProviderDevice, isOn: boolean) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);

        if (isOn === true) {
          // Expected end state is for heating to be on; so we just end any manual overlays.
          // Tado API throws a 404 if there is no manual overlay to end, so ignore those errors.
          try {
            await client.endManualHeatingForZone(providerDevice.providerId);
          } catch (e) {
            if (!(e instanceof TadoClientError) || e.code !== 'notFound') {
              throw e;
            }
          }
        } else /* value === false */ {
          await client.setHeatingPowerForZone(providerDevice.providerId, false, 'MANUAL');
        }
      },

      async getNextScheduledChange(providerDevice: ProviderDevice): Promise<ScheduledChange | null> {
        let nextScheduleChange = nextScheduledChangeCache.get(providerDevice.providerId);

        if (nextScheduleChange === undefined || (nextScheduleChange && nextScheduleChange.start < new Date().toISOString())) {
          const client = new TadoClient(await getAccessToken(), config.tado.home_id);
          const zonesState = await client.getZonesState();
          const zoneState = zonesState[Number(providerDevice.providerId)];

          nextScheduleChange = zoneState.nextScheduleChange;
          nextScheduledChangeCache.set(providerDevice.providerId, nextScheduleChange);
        }

        if (nextScheduleChange?.setting.power === 'ON') {
          return {
            timestamp: new Date(nextScheduleChange.start),
            temperature: nextScheduleChange.setting.temperature.celsius
          };
        }

        return null;
      },

      async getScheduledTemperatureAtTime(providerDevice: ProviderDevice, timestamp: Date): Promise<number | null> {
        let timetableBlocks = deviceTimetableCache.get(providerDevice.providerId);

        if (timetableBlocks === undefined) {
          const client = new TadoClient(await getAccessToken(), config.tado.home_id);
          const activeTimetableId = await client.getActiveTimetableId(providerDevice.providerId);

          timetableBlocks = await client.getTimetableBlocks(providerDevice.providerId, activeTimetableId);
          deviceTimetableCache.set(providerDevice.providerId, timetableBlocks);
        }

        return getTimetabledTemperature(timetableBlocks, dayjs(timestamp));
      },

      async getWarmupRate(providerDevice: ProviderDevice): Promise<number> {
        const thermostat = providerDevice.getCapabilityInstance('THERMOSTAT');
        const until = new Date();
        const since = dayjs(until).subtract(90, 'days').toDate();

        const powerHistory = await thermostat.getPowerHistory({ since, until, value: { eq: 100 }, limit: 20 });
        const fullPowerPeriods = powerHistory.filter(e => e.end !== null);

        if (fullPowerPeriods.length === 0) {
          return 0;
        }

        const warmupRates = (
          await Promise.all(fullPowerPeriods.map(async ({ start, end }) => {
            const tempHistory = await providerDevice.getCapabilityInstance('TEMPERATURE_SENSOR').getCurrentTemperatureHistory({ since: start, until: end! });
            const tempAtStart = tempHistory.at(-1)?.value;
            const tempAtEnd = tempHistory[0]?.value;

            if (tempAtStart === undefined || tempAtEnd === undefined) {
              return null;
            }

            const durationInHours = dayjs(end).diff(start, 'h', true);

            if (durationInHours > 0.5 && tempAtEnd > tempAtStart) {
              return (tempAtEnd - tempAtStart) / durationInHours;
            }

            return null;
          }))
        ).filter((r): r is number => r !== null);

        if (warmupRates.length === 0) {
          return 0;
        }

        return warmupRates.reduce((acc, curr) => acc + curr, 0) / warmupRates.length;
      }
    };
  },

  async synchronize() {
    const client = new TadoClient(await getAccessToken(), config.tado.home_id);
    const zones = await client.getZones();

    for (const zone of zones) {
      if (zone.type === 'HEATING') {
        const zoneId = String(zone.id);
        const providerDevice = await ProviderDevice.findOrBuildByProviderId('tado', zoneId);

        providerDevice.manufacturer = 'tado';
        providerDevice.model = zone.devices[0]?.deviceType ?? 'Unknown';

        await providerDevice.saveWithDevice(`${zone.name} Thermostat`);
        await providerDevice.getCapabilityInstance('THERMOSTAT').setSetbackTemperatureState(await client.getMinimumAwayTemperatureForZone(zoneId));
      }
    }
  }
});

nowAndSetCron(createBackgroundTransaction('tado:sync', async () => {
  const client = new TadoClient(await getAccessToken(), config.tado.home_id);
  const providerDevices = await ProviderDevice.findByProvider('tado');
  const zonesState = await client.getZonesState();
  const zones = await getZonesFetchedWithinTheLastHour(client);

  for (const providerDevice of providerDevices) {
    const thermostatCapability = providerDevice.getCapabilityInstance('THERMOSTAT');
    const zoneState = zonesState[Number(providerDevice.providerId)];

    if (zoneState === undefined) {
      logger.warn(`Tado: No zone state found for zone ${providerDevice.providerId}`);
      continue;
    }

    const zoneDevices = zones.find(z => String(z.id) === providerDevice.providerId)?.devices ?? [];
    // A valve whose battery is too flat to drive its motor stays stuck calibrating, while still reporting temperature and staying ONLINE.
    const hasUncalibratedValve = zoneDevices.some(d => d.mountingState && d.mountingState.value !== 'CALIBRATED');
    const isPassive = config.tado.passive_zone_names.includes((await thermostatCapability.getDevice()).name);

    await Promise.all([
      providerDevice.getCapabilityInstance('BATTERY_LOW_INDICATOR').setIsBatteryLowState(zoneDevices.some(d => d.batteryState === 'LOW')),
      providerDevice.getCapabilityInstance('HUMIDITY_SENSOR').setHumidityState(zoneState.sensorDataPoints.humidity.percentage, new Date(zoneState.sensorDataPoints.humidity.timestamp)),

      thermostatCapability.setPowerState(zoneState.activityDataPoints.heatingPower.percentage, new Date(zoneState.activityDataPoints.heatingPower.timestamp)),
      thermostatCapability.setIsOnState(zoneState.activityDataPoints.heatingPower.percentage > 0, new Date(zoneState.activityDataPoints.heatingPower.timestamp)),
      providerDevice.getCapabilityInstance('TEMPERATURE_SENSOR').setCurrentTemperatureState(zoneState.sensorDataPoints.insideTemperature.celsius, new Date(zoneState.sensorDataPoints.insideTemperature.timestamp)),
      thermostatCapability.setTargetTemperatureState(zoneState.setting.power === 'ON' ? zoneState.setting.temperature.celsius : 0, new Date()),
      thermostatCapability.setIsPassiveState(isPassive),
      providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(zoneState.link.state === 'ONLINE' && !hasUncalibratedValve)
    ]);
  }
}), config.tado.sync_cron);
