import { Device } from '../../models';
import { ScheduledChange } from '../../models/capabilities';
import TadoClient, { TadoClientError, ZoneOverlayResponse, ZoneState, ZoneTimetableBlock, ZonesState, exchangeRefreshTokenForAccessToken } from './client';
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
      const oldRefreshToken = state.getOrThrow('tado.refresh_token');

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

let uncalibratedValveZoneIdsCache: { zoneIds: Set<number>, fetchedAt: Date } | null = null;

// A valve whose battery is too flat to drive its motor stays stuck calibrating, while still reporting temperature and staying ONLINE.
async function getUncalibratedValveZoneIds(client: TadoClient): Promise<Set<number>> {
  if (uncalibratedValveZoneIdsCache === null || dayjs().diff(uncalibratedValveZoneIdsCache.fetchedAt, 'hour', true) >= 1) {
    const zones = await client.getZones();

    uncalibratedValveZoneIdsCache = {
      zoneIds: new Set(zones.filter(z => z.devices.some(d => d.mountingState && d.mountingState.value !== 'CALIBRATED')).map(z => z.id)),
      fetchedAt: new Date()
    };
  }

  return uncalibratedValveZoneIdsCache.zoneIds;
}

async function updateTargetTemperatureFromOverlay(device: Device, overlay: ZoneOverlayResponse): Promise<void> {
  const thermostat = device.getThermostatCapability();
  const targetTemp = overlay.setting.power === 'ON' ? overlay.setting.temperature.celsius : 0;

  await thermostat.setTargetTemperatureState(targetTemp, new Date());
}

Device.registerProvider('tado', {
  getCapabilities() {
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
      async setTargetTemperature(device: Device, value: number) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const response = await client.setHeatingPowerForZone(device.providerId, value, 'MANUAL');

        await updateTargetTemperatureFromOverlay(device, response);
      },

      async setTargetTemperatureUntilNextScheduledChange(device: Device, value: number) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const response = await client.setHeatingPowerForZone(device.providerId, value, 'NEXT_TIME_BLOCK');

        await updateTargetTemperatureFromOverlay(device, response);
      },

      async setTargetTemperatureUntil(device: Device, value: number, until: Date) {
        const client = new TadoClient(await getAccessToken(), config.tado.home_id);
        const durationInSeconds = Math.round(dayjs(until).diff(dayjs(), 'second', true));
        const response = await client.setHeatingPowerForZone(device.providerId, value, { durationInSeconds });

        await updateTargetTemperatureFromOverlay(device, response);
      },

      async setIsOn(device: Device, isOn: boolean) {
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

      async getNextScheduledChange(device: Device): Promise<ScheduledChange | null> {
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

      async getScheduledTemperatureAtTime(device: Device, timestamp: Date): Promise<number | null> {
        let timetableBlocks = deviceTimetableCache.get(device.providerId);

        if (timetableBlocks === undefined) {
          const client = new TadoClient(await getAccessToken(), config.tado.home_id);
          const activeTimetableId = await client.getActiveTimetableId(device.providerId);

          timetableBlocks = await client.getTimetableBlocks(device.providerId, activeTimetableId);
          deviceTimetableCache.set(device.providerId, timetableBlocks);
        }

        return getTimetabledTemperature(timetableBlocks, dayjs(timestamp));
      },

      async getWarmupRate(device: Device): Promise<number> {
        const thermostat = device.getThermostatCapability();
        const until = new Date();
        const since = dayjs(until).subtract(90, 'days').toDate();

        const powerHistory = await thermostat.getPowerHistory({ since, until, value: { eq: 100 }, limit: 20 });
        const fullPowerPeriods = powerHistory.filter(e => e.end !== null);

        if (fullPowerPeriods.length === 0) {
          return 0;
        }

        const warmupRates = (
          await Promise.all(fullPowerPeriods.map(async ({ start, end }) => {
            const tempHistory = await thermostat.getCurrentTemperatureHistory({ since: start, until: end! });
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
        const hasLowBattery = zone.devices.some(d => d.batteryState === 'LOW');
        let knownDevice = await Device.findByProviderId('tado', zoneId);

        if (!knownDevice) {
          knownDevice = Device.build({
            provider: 'tado',
            providerId: zoneId
          });
        }

        knownDevice.manufacturer = 'tado';
        knownDevice.model = zone.devices[0]?.deviceType ?? 'Unknown';
        knownDevice.name = `${zone.name} Thermostat`;

        await knownDevice.save();
        await knownDevice.getThermostatCapability().setSetbackTemperatureState(await client.getMinimumAwayTemperatureForZone(zoneId));
        await knownDevice.getBatteryLowIndicatorCapability().setIsBatteryLowState(hasLowBattery);
      }
    }
  }
});

nowAndSetCron(createBackgroundTransaction('tado:sync', async () => {
  const client = new TadoClient(await getAccessToken(), config.tado.home_id);
  const devices = await Device.findByProvider('tado');
  const zonesState = await client.getZonesState();
  const uncalibratedValveZoneIds = await getUncalibratedValveZoneIds(client);

  for (const device of devices) {
    const thermostatCapability = device.getThermostatCapability();
    const zoneState = zonesState[Number(device.providerId)];

    if (zoneState === undefined) {
      logger.warn(`Tado: No zone state found for device ${device.name} (provider id ${device.providerId})`);
      continue;
    }

    await Promise.all([
      device.getHumiditySensorCapability().setHumidityState(zoneState.sensorDataPoints.humidity.percentage, new Date(zoneState.sensorDataPoints.humidity.timestamp)),

      thermostatCapability.setPowerState(zoneState.activityDataPoints.heatingPower.percentage, new Date(zoneState.activityDataPoints.heatingPower.timestamp)),
      thermostatCapability.setIsOnState(zoneState.activityDataPoints.heatingPower.percentage > 0, new Date(zoneState.activityDataPoints.heatingPower.timestamp)),
      thermostatCapability.setCurrentTemperatureState(zoneState.sensorDataPoints.insideTemperature.celsius, new Date(zoneState.sensorDataPoints.insideTemperature.timestamp)),
      thermostatCapability.setTargetTemperatureState(zoneState.setting.power === 'ON' ? zoneState.setting.temperature.celsius : 0, new Date()),
      thermostatCapability.setIsPassiveState(config.tado.passive_zone_names.includes(device.name)),
      device.getConnectivityCapability().setIsConnectedState(zoneState.link.state === 'ONLINE' && !uncalibratedValveZoneIds.has(Number(device.providerId)))
    ]);
  }
}), config.tado.sync_cron);
