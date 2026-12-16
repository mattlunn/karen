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

async function updateTargetTemperatureFromOverlay(device: ProviderDevice, overlay: ZoneOverlayResponse): Promise<void> {
  const thermostat = device.getCapabilityInstance('THERMOSTAT');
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
      async setTargetTemperature(device: ProviderDevice, value: number) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const response = await client.setHeatingPowerForZone(device.providerId, value, 'MANUAL');

        await updateTargetTemperatureFromOverlay(device, response);
      },

      async setTargetTemperatureUntilNextScheduledChange(device: ProviderDevice, value: number) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const response = await client.setHeatingPowerForZone(device.providerId, value, 'NEXT_TIME_BLOCK');

        await updateTargetTemperatureFromOverlay(device, response);
      },

      async setTargetTemperatureUntil(device: ProviderDevice, value: number, until: Date) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const durationInSeconds = Math.round(dayjs(until).diff(dayjs(), 'second', true));
        const response = await client.setHeatingPowerForZone(device.providerId, value, { durationInSeconds });

        await updateTargetTemperatureFromOverlay(device, response);
      },

      async setIsOn(device: ProviderDevice, isOn: boolean) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);

        if (isOn === true) {
          // Expected end state is for heating to be on; so we just end any manual overlays.
          // Tado API throws a 404 if there is no manual overlay to end, so ignore those errors.
          try {
            await client.endManualHeatingForZone(device.providerId);
          } catch (e) {
            if (!(e instanceof TadoClientError) || e.code !== 'notFound') {
              throw e;
            }
          }
        } else /* value === false */ {
          await client.setHeatingPowerForZone(device.providerId, false, 'MANUAL');
        }
      },

      async getNextScheduledChange(device: ProviderDevice): Promise<ScheduledChange | null> {
        let nextScheduleChange = nextScheduledChangeCache.get(device.providerId);

        if (nextScheduleChange === undefined || (nextScheduleChange && nextScheduleChange.start < new Date().toISOString())) {
          const client = new TadoClient(await getAccessToken(), config.tado.home_id);
          const zonesState = await client.getZonesState();
          const zoneState = zonesState[Number(device.providerId)];

          nextScheduleChange = zoneState.nextScheduleChange;
          nextScheduledChangeCache.set(device.providerId, nextScheduleChange);
        }

        if (nextScheduleChange?.setting.power === 'ON') {
          return {
            timestamp: new Date(nextScheduleChange.start),
            temperature: nextScheduleChange.setting.temperature.celsius
          };
        }

        return null;
      },

      async getScheduledTemperatureAtTime(device: ProviderDevice, timestamp: Date): Promise<number | null> {
        let timetableBlocks = deviceTimetableCache.get(device.providerId);

        if (timetableBlocks === undefined) {
          const client = new TadoClient(await getAccessToken(), config.tado.home_id);
          const activeTimetableId = await client.getActiveTimetableId(device.providerId);

          timetableBlocks = await client.getTimetableBlocks(device.providerId, activeTimetableId);
          deviceTimetableCache.set(device.providerId, timetableBlocks);
        }

        return getTimetabledTemperature(timetableBlocks, dayjs(timestamp));
      },

      async getWarmupRate(device: ProviderDevice): Promise<number> {
        const thermostat = device.getCapabilityInstance('THERMOSTAT');
        const until = new Date();
        const since = dayjs(until).subtract(90, 'days').toDate();

        const powerHistory = await thermostat.getPowerHistory({ since, until, value: { eq: 100 }, limit: 20 });
        const fullPowerPeriods = powerHistory.filter(e => e.end !== null);

        if (fullPowerPeriods.length === 0) {
          return 0;
        }

        const warmupRates = (
          await Promise.all(fullPowerPeriods.map(async ({ start, end }) => {
            const tempHistory = await device.getCapabilityInstance('TEMPERATURE_SENSOR').getCurrentTemperatureHistory({ since: start, until: end! });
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
        const knownDevice = await ProviderDevice.findByProviderId('tado', zoneId) ?? ProviderDevice.build({
          provider: 'tado',
          providerId: zoneId
        });

        knownDevice.manufacturer = 'tado';
        knownDevice.model = zone.devices[0]?.deviceType ?? 'Unknown';

        await knownDevice.saveWithDevice(`${zone.name} Thermostat`);
        await knownDevice.getCapabilityInstance('THERMOSTAT').setSetbackTemperatureState(await client.getMinimumAwayTemperatureForZone(zoneId));
      }
    }
  }
});

nowAndSetCron(createBackgroundTransaction('tado:sync', async () => {
  const client = new TadoClient(await getAccessToken(), config.tado.home_id);
  const devices = await ProviderDevice.findByProvider('tado');
  const zonesState = await client.getZonesState();
  const zones = await getZonesFetchedWithinTheLastHour(client);

  for (const device of devices) {
    const thermostatCapability = device.getCapabilityInstance('THERMOSTAT');
    const zoneState = zonesState[Number(device.providerId)];

    if (zoneState === undefined) {
      logger.warn(`Tado: No zone state found for zone ${device.providerId}`);
      continue;
    }

    const zoneDevices = zones.find(z => String(z.id) === device.providerId)?.devices ?? [];
    // A valve whose battery is too flat to drive its motor stays stuck calibrating, while still reporting temperature and staying ONLINE.
    const hasUncalibratedValve = zoneDevices.some(d => d.mountingState && d.mountingState.value !== 'CALIBRATED');
    const isPassive = (await thermostatCapability.getDevices()).some(({ name }) => config.tado.passive_zone_names.includes(name));

    await Promise.all([
      device.getCapabilityInstance('BATTERY_LOW_INDICATOR').setIsBatteryLowState(zoneDevices.some(d => d.batteryState === 'LOW')),
      device.getCapabilityInstance('HUMIDITY_SENSOR').setHumidityState(zoneState.sensorDataPoints.humidity.percentage, new Date(zoneState.sensorDataPoints.humidity.timestamp)),

      thermostatCapability.setPowerState(zoneState.activityDataPoints.heatingPower.percentage, new Date(zoneState.activityDataPoints.heatingPower.timestamp)),
      thermostatCapability.setIsOnState(zoneState.activityDataPoints.heatingPower.percentage > 0, new Date(zoneState.activityDataPoints.heatingPower.timestamp)),
      device.getCapabilityInstance('TEMPERATURE_SENSOR').setCurrentTemperatureState(zoneState.sensorDataPoints.insideTemperature.celsius, new Date(zoneState.sensorDataPoints.insideTemperature.timestamp)),
      thermostatCapability.setTargetTemperatureState(zoneState.setting.power === 'ON' ? zoneState.setting.temperature.celsius : 0, new Date()),
      thermostatCapability.setIsPassiveState(isPassive),
      device.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(zoneState.link.state === 'ONLINE' && !hasUncalibratedValve)
    ]);
  }
}), config.tado.sync_cron);
