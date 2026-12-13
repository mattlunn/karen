import { ProviderDevice, ProviderInstance } from '../../models';
import { CapabilityType } from '../../models/capabilities';
import logger from '../../logger';
import { publishCommand, getSensorSnr, setSensorSnr } from './mqtt';
import { watchApplianceRuns } from './appliance-runs';

const TOPIC_PREFIX = 'shellies';

// Shelly Presence: lower SNR = more sensitive (range 10-100, threshold for how
// much signal-over-noise is required to count as a detection).
// App model: higher value = more sensitive (range 0-100)
function snrToSensitivity(snr: number): number {
  return Math.round((100 - snr) / (100 - 10) * 100);
}

function sensitivityToSnr(sensitivity: number): number {
  return Math.round(100 - sensitivity / 100 * (100 - 10));
}

ProviderDevice.registerProvider('shelly', {
  getCapabilityTypes(device) {
    switch (device.model) {
      case 'SHDM-2':       // Shelly Dimmer 2
        return ['LIGHT', 'ENERGY_MONITOR', 'CONNECTIVITY'];

      case 'SNPL-00112UK': { // Shelly Plus Plug UK - a generic relay, so what it's wired to determines whether it behaves as a light or a switch
        const capabilityType = device.meta.capabilityType as ('light' | 'switch' | undefined);

        if (capabilityType === 'light') {
          return ['LIGHT', 'ENERGY_MONITOR', 'CONNECTIVITY'];
        }

        if (capabilityType === 'switch') {
          return device.meta.isAppliance === true
            ? ['SWITCH', 'ENERGY_MONITOR', 'CONNECTIVITY', 'APPLIANCE']
            : ['SWITCH', 'ENERGY_MONITOR', 'CONNECTIVITY'];
        }

        // Installed, but not yet told what it's wired to.
        return ['ENERGY_MONITOR', 'CONNECTIVITY'];
      }

      case 'S3SW-001X8EU': // Shelly Plus 1 Mini (Heating)
        return ['SWITCH', 'CONNECTIVITY'];

      case 'S4SW-001X8EU': // Shelly 1 Mini Gen4 (Fire Alarm)
        return ['ALARM_SENSOR', 'CONNECTIVITY'];

      case 'S3PM-001PCEU16': // Shelly PM Mini Gen3
        return device.meta.isAppliance === true
          ? ['ENERGY_MONITOR', 'CONNECTIVITY', 'APPLIANCE']
          : ['ENERGY_MONITOR', 'CONNECTIVITY'];

      case 'SBDW-002C':    // Shelly BLU Door/Window (via BLE gateway)
        return ['CONTACT_SENSOR', 'BATTERY_LEVEL_INDICATOR'];

      case 'SBBT-104CUS':  // Shelly BLU RC Button 4 (via BLE gateway)
        return ['BUTTON', 'BATTERY_LEVEL_INDICATOR'];

      case 'S3EM-002CXCEU': // Shelly EM Gen3 (two CT clamp channels)
        return ['ENERGY_MONITOR', 'CONNECTIVITY'];

      case 'S4SN-0U61X': // Shelly Presence Gen4 (mmWave, multi-zone)
        return ['MOTION_SENSOR', 'MOTION_SENSOR_SENSITIVITY', 'CONNECTIVITY'];

      default:
        throw new Error(`Cannot infer capabilities for device ${device.id} (${device.model})`);
    }
  },

  getProviderInstances(device: ProviderDevice, capability: CapabilityType): ProviderInstance[] {
    // For Shelly Presence Gen4.
    if (capability === 'MOTION_SENSOR' && Array.isArray(device.meta.zones)) {
      return (device.meta.zones as { id: string; name: string }[]).map(({ id, name }) => ({ providerInstanceId: id, providerInstanceName: name }));
    }

    // For Shelly EM Gen3.
    if (capability === 'ENERGY_MONITOR' && Array.isArray(device.meta.channels)) {
      return (device.meta.channels as { id: string; name: string }[]).map(({ id, name }) => ({ providerInstanceId: id, providerInstanceName: name }));
    }

    if (capability === 'BUTTON' && device.model === 'SBBT-104CUS') {
      return [1, 2, 3, 4].map((button) => ({ providerInstanceId: `button${button}`, providerInstanceName: `Button ${button}` }));
    }

    return [{ providerInstanceId: null, providerInstanceName: null }];
  },

  provideLightCapability() {
    return {
      setBrightness(device: ProviderDevice, brightness: number) {
        if (device.model === 'SNPL-00112UK') {
          throw new Error('Shelly Plus Plug UK has no dimming - it\'s a relay, not a dimmer');
        }

        return publishCommand(
          `${TOPIC_PREFIX}/${device.providerId}/light/0/set`,
          JSON.stringify({ turn: brightness > 0 ? 'on' : 'off', brightness })
        );
      },

      setIsOn(device: ProviderDevice, isOn: boolean) {
        if (device.model === 'SNPL-00112UK') {
          return device.getCapabilityInstance('SWITCH').setIsOn(isOn);
        }

        return publishCommand(
          `${TOPIC_PREFIX}/${device.providerId}/light/0/command`,
          isOn ? 'on' : 'off'
        );
      },
    };
  },

  provideSwitchCapability() {
    return {
      setIsOn(device: ProviderDevice, isOn: boolean) {
        return publishCommand(
          `${TOPIC_PREFIX}/${device.providerId}/command/switch:0`,
          isOn ? 'on' : 'off'
        );
      },
    };
  },

  provideMotionSensorSensitivityCapability() {
    return {
      // Presence Gen4 is WiFi/mains-powered rather than a sleeping battery node, so
      // a write is confirmed by its RPC response before setSensitivity even returns.
      // There's never an unconfirmed write to report.
      getPendingSensitivity() {
        return null;
      },

      async setSensitivity(device: ProviderDevice, sensitivity: number) {
        await setSensorSnr(device.providerId, sensitivityToSnr(sensitivity));

        await device.getCapabilityInstance('MOTION_SENSOR_SENSITIVITY').setSensitivityState(sensitivity);
      }
    };
  },

  provideApplianceCapability() {
    return {
      async setTabletsLastCounted(device: ProviderDevice, value: number) {
        await device.getCapabilityInstance('APPLIANCE').setTabletsLastCountedState(value);
      },
    };
  },

  async synchronize() {
    const devices = await ProviderDevice.findByProvider('shelly');

    for (const device of devices) {
      try {
        if (!device.getCapabilityTypes().includes('MOTION_SENSOR_SENSITIVITY')) {
          continue;
        }

        // Read every sync rather than only when unset: nothing pushes presence
        // config changes to us (the device's status topics only carry zone
        // occupancy), so polling is the only way a change made on the device
        // itself flows back into Karen.
        const snr = await getSensorSnr(device.providerId);

        if (typeof snr === 'number') {
          const event = await device.getCapabilityInstance('MOTION_SENSOR_SENSITIVITY').setSensitivityState(snrToSensitivity(snr));

          if (event !== null) {
            logger.info(`Sensitivity for shelly motion sensor device ${device.id} is now ${event.value}%`);
          }
        }
      } catch (e) {
        // Don't let one misbehaving device (unreachable, unknown model, etc.)
        // abort sync for every device after it.
        logger.error(e, `Failed to synchronize shelly device ${device.id}`);
      }
    }
  },
});

watchApplianceRuns();
