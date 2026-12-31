import dayjs from '../../dayjs';
import { ProviderDevice, Device } from '../../models';
import { CapabilityType } from '../../models/capabilities';
import ZWaveClient from './lib/client';
import logger from '../../logger';
import config from '../../config';
import newrelic from 'newrelic';
import sleep from '../../helpers/sleep';
import nowAndSetCron from '../../helpers/now-and-set-cron';
import { createBackgroundTransaction } from '../../helpers/newrelic';

// Z-Wave Fibaro FGMS-001: lower value = more sensitive (range 8-255, default 15)
// App model: higher value = more sensitive (range 0-100)
function zwaveToSensitivity(zwaveValue: number): number {
  return Math.round((255 - zwaveValue) / (255 - 8) * 100);
}

function sensitivityToZwave(sensitivity: number): number {
  return Math.round(255 - sensitivity / 100 * (255 - 8));
}

const deviceCapabilitiesMap = new Map<string, CapabilityType[]>([
  ['Fibargroup FGMS-001', ['LIGHT_SENSOR', 'TEMPERATURE_SENSOR', 'MOTION_SENSOR', 'MOTION_SENSOR_SENSITIVITY', 'BATTERY_LEVEL_INDICATOR', 'BATTERY_LOW_INDICATOR', 'CONNECTIVITY']],
  ['Fibargroup FGD-212', ['LIGHT', 'ENERGY_MONITOR', 'CONNECTIVITY']],
  ['Zooz ZSE44', ['TEMPERATURE_SENSOR', 'HUMIDITY_SENSOR', 'BATTERY_LEVEL_INDICATOR', 'BATTERY_LOW_INDICATOR', 'CONNECTIVITY']],
  ['Yale SD-L1000-CH', ['LOCK', 'BATTERY_LEVEL_INDICATOR', 'BATTERY_LOW_INDICATOR', 'CONNECTIVITY']],
  ['Fibargroup FGPB-101', ['BUTTON', 'BATTERY_LEVEL_INDICATOR', 'BATTERY_LOW_INDICATOR']]
]);

// zwave-js NodeStatus: 0=Unknown, 1=Asleep, 2=Awake, 3=Dead, 4=Alive.
const ZWAVE_NODE_STATUS_DEAD = 3;
const WAKE_UP_COMMAND_CLASS = 132;

type DeviceHandler<T extends boolean | number | string = boolean | number | string> = {
  propertyKey: string,
  propertyMapper(providerDevice: ProviderDevice, value: T): Promise<unknown>,
};

const deviceHandlers = new Map<string, DeviceHandler<any>[]>();

const BATTERY_COMMAND_CLASS = 128;

// zwave-js reports a low battery as a "battery low" notification rather than a level,
// so any level report means the battery is no longer low.
const batteryLevelHandler: DeviceHandler<number> = {
  propertyKey: 'Battery.level',
  propertyMapper(providerDevice: ProviderDevice, value: number) {
    return Promise.all([
      providerDevice.getCapabilityInstance('BATTERY_LEVEL_INDICATOR').setBatteryPercentageState(value),
      providerDevice.getCapabilityInstance('BATTERY_LOW_INDICATOR').setIsBatteryLowState(false)
    ]);
  }
};

deviceHandlers.set('Fibargroup FGMS-001', [
  // One motion change arrives as several frames (which ones depends on firmware), and any of them can be lost.
  {
    propertyKey: 'Notification.Home Security.Motion sensor status',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('MOTION_SENSOR').setHasMotionState(value !== 0);
    }
  },
  {
    propertyKey: 'Binary Sensor.Any',
    propertyMapper(providerDevice: ProviderDevice, value: boolean) {
      return providerDevice.getCapabilityInstance('MOTION_SENSOR').setHasMotionState(value);
    }
  },
  {
    propertyKey: 'Basic.currentValue',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('MOTION_SENSOR').setHasMotionState(value !== 0);
    }
  },
  {
    propertyKey: 'Multilevel Sensor.Air temperature',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('TEMPERATURE_SENSOR').setCurrentTemperatureState(value);
    }
  },
  {
    propertyKey: 'Multilevel Sensor.Illuminance',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('LIGHT_SENSOR').setIlluminanceState(value);
    }
  },
  batteryLevelHandler,
  {
    propertyKey: 'Configuration.1',
    async propertyMapper(providerDevice: ProviderDevice, value: number) {
      providerDevice.meta.pendingSensitivity = undefined;
      await providerDevice.save();

      return providerDevice.getCapabilityInstance('MOTION_SENSOR_SENSITIVITY').setSensitivityState(zwaveToSensitivity(value));
    }
  }
]);

deviceHandlers.set('AEON Labs ZW100', [
  {
    propertyKey: 'Binary Sensor.Any',
    propertyMapper(providerDevice: ProviderDevice, value: boolean) {
      return providerDevice.getCapabilityInstance('MOTION_SENSOR').setHasMotionState(value);
    }
  },
  {
    propertyKey: 'Multilevel Sensor.Air temperature',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('TEMPERATURE_SENSOR').setCurrentTemperatureState(value);
    }
  },
  {
    propertyKey: 'Multilevel Sensor.Humidity',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('HUMIDITY_SENSOR').setHumidityState(value);
    }
  },
  {
    propertyKey: 'Multilevel Sensor.Illuminance',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('LIGHT_SENSOR').setIlluminanceState(value);
    }
  }
]);

deviceHandlers.set('Fibargroup FGD-212', [
  {
    propertyKey: 'Multilevel Switch.currentValue',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return Promise.all([
        providerDevice.getCapabilityInstance('LIGHT').setBrightnessState(value),
        providerDevice.getCapabilityInstance('LIGHT').setIsOnState(value !== 0)
      ]);
    }
  },
  {
    // The Fibaro Dimmer 2 reports live power (W) via Multilevel Sensor CC,
    // not via the Meter CC (which carries the cumulative kWh reading).
    propertyKey: 'Multilevel Sensor.Power',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('ENERGY_MONITOR').setCurrentPowerState(value);
    }
  }
]);

deviceHandlers.set('Zooz ZSE44', [
  {
    propertyKey: 'Multilevel Sensor.Humidity',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('HUMIDITY_SENSOR').setHumidityState(value);
    }
  },
  {
    propertyKey: 'Multilevel Sensor.Air temperature',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      return providerDevice.getCapabilityInstance('TEMPERATURE_SENSOR').setCurrentTemperatureState(value);
    }
  },
  batteryLevelHandler
]);

deviceHandlers.set('Fibargroup FGPB-101', [
  batteryLevelHandler
]);

deviceHandlers.set('Yale SD-L1000-CH', [
  {
    propertyKey: 'Door Lock.boltStatus',
    propertyMapper(providerDevice: ProviderDevice, value: string) {
      return providerDevice.getCapabilityInstance('LOCK').setIsLockedState(value === 'locked');
    }
  },
  {
    propertyKey: 'Notification.Access Control',
    propertyMapper(providerDevice: ProviderDevice, value: number) {
      // is_jammed is a momentary event, so only record an occurrence when the
      // lock reports a jam (value 11); other notifications are not "un-jams".
      if (value === 11) {
        return providerDevice.getCapabilityInstance('LOCK').setIsJammedState(true);
      }

      return Promise.resolve();
    }
  },
  batteryLevelHandler
]);

const getClient = (function () {
  // Pending during a connection attempt, rejected while waiting to retry after a disconnect.
  let currentClient: Promise<ZWaveClient>;

  (async function () {
    const BACKOFFS = [1, 5, 60];
    let backoffIndex = 0;

    // eslint-disable-next-line no-constant-condition
    while (true) {
      logger.info('Starting ZWave client...');

      try {
        await new Promise((_, rej) => {
          const client = new ZWaveClient(config.zwave);

          client.on('disconnected', (e: Error) => {
            rej(e);
          });

          client.on('event', async (data: any) => {
            if (data.source === 'node' && (data.event === 'alive' || data.event === 'dead')) {
              const providerDevice = await ProviderDevice.findByProviderId('zwave', data.nodeId);

              if (providerDevice !== null && providerDevice.hasCapabilityType('CONNECTIVITY')) {
                await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(data.event === 'alive');
              }
            }

            if (data.source === 'node' && data.event === 'value updated') {
              const deviceId = data.nodeId;
              const providerDevice = await ProviderDevice.findByProviderIdOrError('zwave', deviceId);
              const nodeType = `${providerDevice.manufacturer} ${providerDevice.model}`;
              const handlers = deviceHandlers.get(nodeType);

              if (handlers === undefined) {
                logger.warn(`No Z-Wave deviceHandlers registered for node type "${nodeType}" (Device Id ${deviceId})`);
              } else {
                const { commandClassName, property, propertyKey } = data.args;
                const eventHandler = handlers.find(x => x.propertyKey === `${commandClassName}.${property}` || x.propertyKey === `${commandClassName}.${property}.${propertyKey}`);

                if (eventHandler) {
                  eventHandler.propertyMapper(providerDevice, data.args.newValue);
                }
              }
            }

            if (data.source === 'node' && data.event === 'notification' && data.ccId === BATTERY_COMMAND_CLASS && data.args.eventType === 'battery low') {
              const providerDevice = await ProviderDevice.findByProviderIdOrError('zwave', data.nodeId);

              await providerDevice.getCapabilityInstance('BATTERY_LOW_INDICATOR').setIsBatteryLowState(true);
            }

            if (data.source === 'node' && data.event === 'value notification') {
              // Central Scene key attribute values: 0=single press, 1=released, 2=held, 3+=multi-press
              if (data.args.commandClassName === 'Central Scene' && data.args.value !== 1) {
                const providerDevice = await ProviderDevice.findByProviderIdOrError('zwave', data.nodeId);
                const pressedAt = new Date();

                await providerDevice.getCapabilityInstance('BUTTON').setPressedState(true, pressedAt);
              }
            }
          });

          currentClient = client.connect().then(() => client);
          currentClient.then(() => {
            logger.info('ZWave client connection established');
            backoffIndex = 0;
          }, rej);
        });
      } catch (e) {
        const timeout = BACKOFFS[Math.min(backoffIndex++, BACKOFFS.length - 1)];

        currentClient = Promise.reject(e);
        currentClient.catch(() => {});

        newrelic.noticeError(e as Error);
        logger.error(e, `Zwave client disconnected; waiting ${timeout} seconds before retrying...`);

        await sleep(timeout * 1000);
      }
    }
  }());

  return () => currentClient;
}());

ProviderDevice.registerProvider('zwave', {
  provideLightCapability() {
    return {
      async setIsOn(providerDevice: ProviderDevice, isOn: boolean) {
        const { makeRequest } = await getClient();

        await makeRequest('node.set_value', {
          nodeId: Number(providerDevice.providerId),
          valueId: {
            commandClass: 38,
            endpoint: 1,
            property: "targetValue",
          },
          value: isOn ? 99 : 0
        });
      },

      async setBrightness(providerDevice: ProviderDevice, brightness: number) {
        const { makeRequest } = await getClient();

        await makeRequest('node.set_value', {
          nodeId: Number(providerDevice.providerId),
          valueId: {
            commandClass: 38,
            endpoint: 1,
            property: "targetValue",
          },
          value: Math.min(brightness, 99)
        });
      }
    };
  },

  provideMotionSensorSensitivityCapability() {
    return {
      getPendingSensitivity(providerDevice: ProviderDevice) {
        return (providerDevice.meta.pendingSensitivity as number | undefined) ?? null;
      },

      async setSensitivity(providerDevice: ProviderDevice, sensitivity: number) {
        providerDevice.meta.pendingSensitivity = sensitivity;
        await providerDevice.save();

        const { makeRequest } = await getClient();

        // FGMS-001 is battery-powered and sleeps between check-ins; if it's asleep,
        // this command is queued and it's unconfirmed how long the underlying
        // promise takes to settle. Don't let the caller (the API request) hang on
        // that - confirmation arrives later via the Configuration.1 propertyMapper
        // once zwave-js's cache actually reflects the change, whenever that is.
        const result = await Promise.race([
          makeRequest('node.set_value', {
            nodeId: Number(providerDevice.providerId),
            valueId: {
              commandClass: 112,
              endpoint: 0,
              property: 1,
            },
            value: sensitivityToZwave(sensitivity)
          }).then(() => 'sent' as const),
          sleep(5000).then(() => 'timeout' as const)
        ]);

        if (result === 'timeout') {
          logger.warn(`Timed out waiting for Z-Wave to confirm the sensitivity change was sent to device ${providerDevice.id}; it may still be queued for delivery`);
        }
      }
    };
  },

  provideLockCapability() {
    return {
      async setIsLocked(providerDevice: ProviderDevice, isLocked: boolean): Promise<void> {
        const client = await getClient();

        await client.makeRequest('node.set_value', {
          nodeId: Number(providerDevice.providerId),
          valueId: {
            commandClass: 98,
            endpoint: 0,
            property: "targetMode",
          },
          value: isLocked ? 255 : 0
        });
      }
    };
  },

  getCapabilityTypes(providerDevice) {
    const deviceKey = `${providerDevice.manufacturer} ${providerDevice.model}`;
    const capabilities = deviceCapabilitiesMap.get(deviceKey);

    if (!capabilities) {
      throw new Error(`Z-Wave device ${providerDevice.id} has unknown manufacturer/model: ${deviceKey}`);
    }

    return capabilities;
  },

  async synchronize() {
    const client = await getClient();

    /*
      {
        nodeId: 7,
        index: 0,
        status: 1,
        ready: true,
        isListening: false,
        isRouting: true,
        isSecure: false,
        manufacturerId: 271,
        productId: 4097,
        productType: 2048,
        firmwareVersion: '2.7',
        deviceConfig: {
          filename: '/cache/db/devices/0x010f/fgms001.json',
          isEmbedded: true,
          manufacturer: 'Fibargroup',
          manufacturerId: 271,
          label: 'FGMS001',
          description: 'Motion Sensor',
          devices: [Array],
          firmwareVersion: [Object],
          associations: {},
          paramInformation: [Object]
        },
        label: 'FGMS001',
        interviewAttempts: 1,
        endpoints: [ [Object] ],
        values: [ [Object], [Object], [Object], [Object]],
        isFrequentListening: false,
        maxDataRate: 40000,
        supportedDataRates: [ 40000 ],
        protocolVersion: 3,
        supportsBeaming: true,
        supportsSecurity: false,
        nodeType: 1,
        deviceClass: {
          basic: [Object],
          generic: [Object],
          specific: [Object],
          mandatorySupportedCCs: [Array],
          mandatoryControlledCCs: []
        },
        interviewStage: 'Complete',
        deviceDatabaseUrl: 'https://devices.zwave-js.io/?jumpTo=0x010f:0x0800:0x1001:2.7',
        statistics: {
          commandsTX: 66,
          commandsRX: 169,
          commandsDroppedRX: 0,
          commandsDroppedTX: 0,
          timeoutResponse: 0,
          rtt: 30.3
        },
        highestSecurityClass: -1,
        isControllerNode: false,
        keepAwake: false
      }
    */

    for (const node of await client.getNodes()) {
      if (node.ready) {
        const manufacturer = node.deviceConfig.manufacturer;
        const model = node.deviceConfig.label;
        const deviceKey = `${manufacturer} ${model}`;
        const deviceId = node.nodeId;
        const deviceCapabilities = deviceCapabilitiesMap.get(deviceKey);

        if (typeof deviceCapabilities === 'undefined') {
          logger.warn(`ZWave does not know how to handle a device of type "${deviceKey}" (Device Id ${deviceId})`);
        } else {
          try {
            const providerDevice = await ProviderDevice.findOrBuildByProviderId('zwave', deviceId);

            providerDevice.manufacturer = manufacturer;
            providerDevice.model = model;

            await providerDevice.saveWithDevice(node.name || `${deviceKey} (${deviceId})`);

            if (providerDevice.hasCapabilityType('MOTION_SENSOR_SENSITIVITY')) {
              // Read every sync rather than only when unset: nothing pushes a
              // Configuration.1 report to us outside of our own writes (the
              // device doesn't send one unprompted), so re-checking the cached
              // value zwave-js already has is the only way a change made on the
              // device itself (or by another controller) flows into Karen.
              const sensitivityValue = node.values?.find((v: any) => v.commandClass === 112 && v.property === 1);

              if (typeof sensitivityValue?.value === 'number') {
                const event = await providerDevice.getCapabilityInstance('MOTION_SENSOR_SENSITIVITY').setSensitivityState(zwaveToSensitivity(sensitivityValue.value));

                if (event !== null) {
                  logger.info(`Sensitivity for zwave motion sensor device ${providerDevice.id} is now ${event.value}%`);
                }
              }
            }
          } catch (e) {
            // Don't let a single misbehaving node (e.g. a stale DB row) abort
            // sync for every node that follows it in iteration order.
            newrelic.noticeError(e as Error);
            logger.error(e, `Failed to synchronize zwave device ${deviceId}`);
          }
        }
      }
    }
  }
});

nowAndSetCron(createBackgroundTransaction('zwave:connectivity', async () => {
  const { getNodes, makeRequest } = await getClient();

  for (const node of await getNodes()) {
    const providerDevice = await ProviderDevice.findByProviderId('zwave', node.nodeId);

    if (providerDevice === null || !providerDevice.hasCapabilityType('CONNECTIVITY')) {
      continue;
    }

    const lastSeen = node.statistics?.lastSeen ? dayjs(node.statistics.lastSeen) : null;
    let isConnected: boolean;

    if (node.status === ZWAVE_NODE_STATUS_DEAD) {
      isConnected = false;
    } else if (node.isListening || node.isFrequentListening) {
      // zwave-js only marks a node Dead when a message to it fails, so a quiet node has to be sent one.
      isConnected = lastSeen?.isAfter(dayjs().subtract(config.zwave.ping_after_quiet_hours, 'hour')) || (await makeRequest('node.ping', { nodeId: node.nodeId }) as { responded: boolean }).responded;
    } else {
      // A sleeping node can't be pinged; the ping just waits for its next wake-up.
      const wakeUpIntervalSeconds = node.values.find((value: any) => value.commandClass === WAKE_UP_COMMAND_CLASS && value.property === 'wakeUpInterval')?.value ?? 0;

      isConnected = lastSeen?.isAfter(dayjs().subtract(wakeUpIntervalSeconds, 'second')) ?? false;
    }

    await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(isConnected);
  }
}), '0 * * * *');
