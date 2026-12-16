import { z } from 'zod';
import { Device, Log } from '../models';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { asyncFilterAndMap } from '../helpers/array';

export const parameters = z.object({
  heatingSwitchName: z.string(),
  temperatureDeltaSwitchOnThreshold: z.number()
});

export default function ({ heatingSwitchName, temperatureDeltaSwitchOnThreshold }: z.infer<typeof parameters>) {
  async function evaluateTurnOn(triggeringDevice: Device) {
    if (await triggeringDevice.getCapabilityInstance('THERMOSTAT').getIsPassive()) {
      return;
    }

    const target = await triggeringDevice.getCapabilityInstance('THERMOSTAT').getTargetTemperature();
    const current = await triggeringDevice.getCapabilityInstance('TEMPERATURE_SENSOR').getCurrentTemperature();
    const delta = target - current;

    if (delta <= temperatureDeltaSwitchOnThreshold) {
      return;
    }

    const heatingDevice = await Device.findByNameOrError(heatingSwitchName);

    if (await heatingDevice.getCapabilityInstance('SWITCH').getIsOn()) {
      return;
    }

    await heatingDevice.getCapabilityInstance('SWITCH').setIsOn(true);

    await Log.notify({
      severity: 'info',
      devices: [triggeringDevice, heatingDevice],
      message: `Turning heating on, as ${triggeringDevice.name} is ${delta.toFixed(1)}° below target of ${target}°C`
    });
  }

  async function evaluateTurnOff() {
    const heatingDevice = await Device.findByNameOrError(heatingSwitchName);

    if (!await heatingDevice.getCapabilityInstance('SWITCH').getIsOn()) {
      return;
    }

    const [thermostats, heatPumps] = await Promise.all([
      Device.findByCapabilityType('THERMOSTAT'),
      Device.findByCapabilityType('HEAT_PUMP')
    ]);

    const compressorModulation = await heatPumps[0].getCapabilityInstance('HEAT_PUMP').getCompressorModulation();

    if (compressorModulation !== 0) {
      return;
    }

    const nonPassivePowers = await asyncFilterAndMap(
      thermostats,
      async t => !await t.getCapabilityInstance('THERMOSTAT').getIsPassive(),
      t => t.getCapabilityInstance('THERMOSTAT').getPower()
    );

    if (!nonPassivePowers.every(p => p === 0)) {
      return;
    }

    await heatingDevice.getCapabilityInstance('SWITCH').setIsOn(false);

    await Log.notify({
      severity: 'info',
      devices: [heatingDevice, heatPumps[0]],
      message: 'Turning heating off, as heat pump has modulated to 0 and no thermostats are requesting heat'
    });
  }

  DeviceCapabilityEvents.onTemperatureSensorCurrentTemperatureChanged((device) => device.hasCapabilityType('THERMOSTAT'), createBackgroundTransaction('automations:heating:thermostat-current-temperature-changed', async (event) => {
    await evaluateTurnOn(await event.getCapabilityInstance().getDevice());
  }));

  DeviceCapabilityEvents.onThermostatTargetTemperatureChanged(createBackgroundTransaction('automations:heating:thermostat-target-temperature-changed', async (event) => {
    await evaluateTurnOn(await event.getCapabilityInstance().getDevice());
  }));

  DeviceCapabilityEvents.onThermostatPowerChanged(createBackgroundTransaction('automations:heating:thermostat-power-changed', async () => {
    await evaluateTurnOff();
  }));

  DeviceCapabilityEvents.onHeatPumpCompressorModulationChanged(createBackgroundTransaction('automations:heating:heat-pump-compressor-modulation-changed', async () => {
    await evaluateTurnOff();
  }));
}
