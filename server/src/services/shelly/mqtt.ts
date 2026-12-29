import { connect, MqttClient } from 'mqtt';
import { ProviderDevice } from '../../models';
import config from '../../config';
import logger from '../../logger';

const TOPIC_PREFIX = 'shellies';

// Fixed "src" identifying this app instance to devices for RPC request/response
// correlation - Shelly Gen2+ devices publish their reply to `${src}/rpc`.
const RPC_SRC = 'karen';
const RPC_TIMEOUT_MS = 10000;

type PendingRpcRequest = {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
};

const pendingRpcRequests = new Map<number, PendingRpcRequest>();
let nextRpcRequestId = 1;

let client: MqttClient | null = null;

function getClient(): MqttClient {
  if (client === null) {
    client = connect(`mqtt://${config.shelly.mqtt.url}`, {
      username: config.shelly.mqtt.user,
      password: config.shelly.mqtt.password,
      reconnectPeriod: 5000,
    });

    client.on('connect', () => {
      logger.info('Shelly MQTT connected');

      client!.subscribe([
        `${TOPIC_PREFIX}/+/online`,
        `${TOPIC_PREFIX}/+/light/0/status`,
        `${TOPIC_PREFIX}/+/light/0/power`,
        `${TOPIC_PREFIX}/+/input_event/0`,
        `${TOPIC_PREFIX}/+/input/0`,
        `${TOPIC_PREFIX}/+/status/+`,
        `${TOPIC_PREFIX}/+/events/rpc`,
        `${RPC_SRC}/rpc`,
      ], (err) => {
        if (err) {
          logger.error(err, 'Shelly MQTT subscribe failed');
        }
      });
    });

    client.on('error', (err) => {
      logger.error(err, 'Shelly MQTT error');
    });

    client.on('message', (topic, payload, { retain }) => {
      if (topic === `${RPC_SRC}/rpc`) {
        handleRpcResponse(payload.toString());
        return;
      }

      // The broker replays each dimmer's last press whenever we subscribe.
      if (retain && topic.endsWith('/input_event/0')) {
        return;
      }

      handleMessage(topic, payload.toString()).catch((err) => {
        logger.error(err, `Shelly MQTT failed to handle ${topic}`);
      });
    });
  }

  return client;
}

function handleRpcResponse(payload: string): void {
  const message = JSON.parse(payload);
  const pending = pendingRpcRequests.get(message.id);

  if (!pending) {
    return;
  }

  pendingRpcRequests.delete(message.id);

  if (message.error) {
    pending.reject(new Error(message.error.message ?? JSON.stringify(message.error)));
  } else {
    pending.resolve(message.result);
  }
}

// An energy meter's CT clamp channels are provider devices of their own, `<mqttId>:channel<n>`, so the meter has none under its mqttId.
async function handlePossibleEnergyMeterMessage(mqttId: string, subtopic: string, payload: string): Promise<void> {
  if (subtopic.startsWith('status/em1:')) {
    const channel = await ProviderDevice.findByProviderId('shelly', `${mqttId}:channel${subtopic.slice('status/em1:'.length)}`);
    const data = JSON.parse(payload);

    // Status notifications carry only what changed, so act_power isn't always present.
    if (channel !== null && typeof data.act_power === 'number') {
      // A clamp around an appliance circuit can't see export, so a negative reading is a
      // phase-error artefact of reactive standby current near the bottom of the clamp's range.
      await channel.getCapabilityInstance('ENERGY_MONITOR').setCurrentPowerState(Math.max(0, data.act_power));
    }

    return;
  }

  if (subtopic === 'online') {
    const channels = (await ProviderDevice.findByProvider('shelly')).filter(({ providerId }) => providerId.startsWith(`${mqttId}:`));

    for (const channel of channels) {
      await channel.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(payload === 'true');
    }
  }
}

async function handleMessage(topic: string, payload: string): Promise<void> {
  const segments = topic.split('/');
  const mqttId = segments[1];
  const subtopic = segments.slice(2).join('/');

  const providerDevice = await ProviderDevice.findByProviderId('shelly', mqttId);

  if (providerDevice === null) {
    await handlePossibleEnergyMeterMessage(mqttId, subtopic, payload);
    return;
  }

  if (subtopic === 'online') {
    await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(payload === 'true');
    return;
  }

  if (subtopic === 'light/0/status') {
    const data = JSON.parse(payload);

    if (providerDevice.hasCapabilityType('LIGHT')) {
      await providerDevice.getCapabilityInstance('LIGHT').setIsOnState(data.ison);
      await providerDevice.getCapabilityInstance('LIGHT').setBrightnessState(data.brightness);
    }

    return;
  }

  if (subtopic === 'light/0/power') {
    if (providerDevice.hasCapabilityType('ENERGY_MONITOR')) {
      await providerDevice.getCapabilityInstance('ENERGY_MONITOR').setCurrentPowerState(parseFloat(payload));
    }

    return;
  }

  if (subtopic === 'input_event/0') {
    if (providerDevice.hasCapabilityType('BUTTON')) {
      const button = providerDevice.getCapabilityInstance('BUTTON', 'input0');
      const { event } = JSON.parse(payload);

      // S is a short press, sent on release; L is a long one, sent while the button is still down.
      if (event === 'S') {
        await button.setPressedState(true);
      } else if (event === 'L') {
        await button.setIsHeldState(true);
      }
    }

    return;
  }

  if (subtopic === 'input/0') {
    if (providerDevice.hasCapabilityType('BUTTON') && payload === '0') {
      await providerDevice.getCapabilityInstance('BUTTON', 'input0').setIsHeldState(false);
    }

    return;
  }

  if (subtopic === 'status/switch:0') {
    const data = JSON.parse(payload);

    if (providerDevice.hasCapabilityType('SWITCH')) {
      await providerDevice.getCapabilityInstance('SWITCH').setIsOnState(data.output);
    } else if (providerDevice.hasCapabilityType('LIGHT')) {
      await providerDevice.getCapabilityInstance('LIGHT').setIsOnState(data.output);
    }

    // Not every switch is metered, so apower is absent on some models.
    if (providerDevice.hasCapabilityType('ENERGY_MONITOR') && typeof data.apower === 'number') {
      await providerDevice.getCapabilityInstance('ENERGY_MONITOR').setCurrentPowerState(data.apower);
    }

    return;
  }

  if (subtopic === 'status/pm1:0') {
    const data = JSON.parse(payload);

    if (providerDevice.hasCapabilityType('ENERGY_MONITOR') && typeof data.apower === 'number') {
      await providerDevice.getCapabilityInstance('ENERGY_MONITOR').setCurrentPowerState(data.apower);
    }

    return;
  }

  if (subtopic === 'status/input:0' && providerDevice.hasCapabilityType('ALARM_SENSOR')) {
    const data = JSON.parse(payload);

    await providerDevice.getCapabilityInstance('ALARM_SENSOR').setIsTriggeredState(data.state);

    return;
  }

  // BLU (Bluetooth) sensors are relayed under their pairing gateway's own topic,
  // keyed by a small integer the gateway assigns locally when the sensor is
  // bound (see BTHome.AddDevice) rather than by the sensor's own MAC. That id
  // isn't unique across Shelly devices — only within one gateway — so it can't
  // be the child's providerId; and the gateway's own providerId is already
  // taken by the gateway device itself. So each BLU child stores its pairing
  // in meta (`gatewayProviderId` + `sensors: { [sensorId]: property }`) and we
  // look it up by that pair.
  // The Presence Gen4 publishes one status topic per configured zone. Each zone
  // is an instance of this device's MOTION_SENSOR capability (zones are regions
  // of one sensor's field of view, not separate hardware), so the zone id from
  // the topic addresses the instance directly.
  if (subtopic.startsWith('status/presencezone:')) {
    const zoneId = `zone${subtopic.slice('status/presencezone:'.length)}`;
    const data = JSON.parse(payload);

    if (providerDevice.hasCapabilityType('MOTION_SENSOR')) {
      await providerDevice.getCapabilityInstance('MOTION_SENSOR', zoneId).setHasMotionState(data.value);
    }

    return;
  }

  if (subtopic.startsWith('status/bthomesensor:')) {
    const sensorId = subtopic.slice('status/bthomesensor:'.length);
    const data = JSON.parse(payload);
    const children = await ProviderDevice.findByProvider('shelly');
    const child = children.find((d) => d.meta.gatewayProviderId === mqttId && (d.meta.sensors as Record<string, string> | undefined)?.[sensorId]);

    if (child) {
      await setBluSensorValue(child, sensorId, data.value);
    }

    return;
  }

  // Since Shelly firmware 1.6, BLU buttons get no `bthomesensor`; each press is a NotifyEvent
  // from the gateway's `bthomedevice` instead, with a 0-based button `idx`.
  if (subtopic === 'events/rpc') {
    const message = JSON.parse(payload);

    if (message.method !== 'NotifyEvent') {
      return;
    }

    for (const event of message.params.events as BTHomeDeviceEvent[]) {
      if (!event.component.startsWith('bthomedevice:') || !event.event.endsWith('_push')) {
        continue;
      }

      const children = await ProviderDevice.findByProvider('shelly');
      const child = children.find((d) => d.meta.gatewayProviderId === mqttId && d.meta.bthomeDeviceId === event.id);

      if (!child) {
        continue;
      }

      await child.getCapabilityInstance('BUTTON', `button${event.idx + 1}`).setPressedState(true, new Date(event.ts * 1000));

      // The gateway only publishes a sensor's status when its value changes, so this is the
      // only regular battery report.
      for (const readings of Object.values(event.sensors ?? {})) {
        for (const reading of readings) {
          await setBluSensorValue(child, String(reading.id), reading.value);
        }
      }
    }
  }
}

type BTHomeDeviceEvent = {
  component: string;
  id: number;
  event: string;
  idx: number;
  ts: number;
  sensors?: Record<string, { id: number; value: number | boolean }[]>;
};

async function setBluSensorValue(child: ProviderDevice, sensorId: string, value: unknown): Promise<void> {
  const property = (child.meta.sensors as Record<string, string>)[sensorId];

  if (property === 'contact') {
    await child.getCapabilityInstance('CONTACT_SENSOR').setIsOpenState(Boolean(value));
  } else if (property === 'battery') {
    await child.getCapabilityInstance('BATTERY_LEVEL_INDICATOR').setBatteryPercentageState(value as number);
  }
}

export function publishCommand(topic: string, payload: string): Promise<void> {
  return new Promise((resolve, reject) => {
    getClient().publish(topic, payload, { qos: 1 }, (err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

// Gen2+ JSON-RPC request/response over MQTT: publish a request to the device's
// `/rpc` topic and wait for its reply on our own `${RPC_SRC}/rpc` topic,
// correlated by request id. Kept private - callers use the named helpers below.
function sendRpcRequest(deviceId: string, method: string, params?: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = nextRpcRequestId++;

    const timeout = setTimeout(() => {
      if (pendingRpcRequests.delete(id)) {
        reject(new Error(`Timed out waiting for a response to ${method} on ${deviceId}`));
      }
    }, RPC_TIMEOUT_MS);

    pendingRpcRequests.set(id, {
      resolve: (result) => {
        clearTimeout(timeout);
        resolve(result);
      },
      reject: (err) => {
        clearTimeout(timeout);
        reject(err);
      },
    });

    getClient().publish(`${TOPIC_PREFIX}/${deviceId}/rpc`, JSON.stringify({ id, src: RPC_SRC, method, params }), { qos: 1 }, (err) => {
      if (err) {
        pendingRpcRequests.delete(id);
        clearTimeout(timeout);
        reject(err);
      }
    });
  });
}

// The Presence sensor's SNR threshold: the minimum signal-over-noise required
// to count as a detection. Lower is more sensitive; range 10-100.
export async function getSensorSnr(deviceId: string): Promise<number | undefined> {
  const config = await sendRpcRequest(deviceId, 'Shelly.GetConfig') as { presence?: { sensor?: { snr?: number } } };

  return config.presence?.sensor?.snr;
}

export async function setSensorSnr(deviceId: string, snr: number): Promise<void> {
  await sendRpcRequest(deviceId, 'Presence.SetConfig', { config: { sensor: { snr } } });
}

getClient();
