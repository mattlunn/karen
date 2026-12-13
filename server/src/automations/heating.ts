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
    if (await triggeringDevice.getThermostatCapability().getIsPassive()) {
      return;
    }

    const target = await triggeringDevice.getThermostatCapability().getTargetTemperature();
    const current = await triggeringDevice.getTemperatureSensorCapability().getCurrentTemperature();
    const delta = target - current;

    if (delta <= temperatureDeltaSwitchOnThreshold) {
      return;
    }

    const heatingDevice = await Device.findByNameOrError(heatingSwitchName);

    if (await heatingDevice.getSwitchCapability().getIsOn()) {
      return;
    }

    await heatingDevice.getSwitchCapability().setIsOn(true);

    await Log.notify({
      severity: 'info',
      devices: [triggeringDevice, heatingDevice],
      message: `Turning heating on, as ${triggeringDevice.name} is ${delta.toFixed(1)}° below target of ${target}°C`
    });
  }

  async function evaluateTurnOff() {
    const heatingDevice = await Device.findByNameOrError(heatingSwitchName);

    if (!await heatingDevice.getSwitchCapability().getIsOn()) {
      return;
    }

    const [thermostats, heatPumps] = await Promise.all([
      Device.findByCapability('THERMOSTAT'),
      Device.findByCapability('HEAT_PUMP')
    ]);

    const compressorModulation = await heatPumps[0].getHeatPumpCapability().getCompressorModulation();

    if (compressorModulation !== 0) {
      return;
    }

    const nonPassivePowers = await asyncFilterAndMap(
      thermostats,
      async t => !await t.getThermostatCapability().getIsPassive(),
      t => t.getThermostatCapability().getPower()
    );

    if (!nonPassivePowers.every(p => p === 0)) {
      return;
    }

    await heatingDevice.getSwitchCapability().setIsOn(false);

    await Log.notify({
      severity: 'info',
      devices: [heatingDevice, heatPumps[0]],
      message: 'Turning heating off, as heat pump has modulated to 0 and no thermostats are requesting heat'
    });
  }

  DeviceCapabilityEvents.onTemperatureSensorCurrentTemperatureChanged((device) => device.getCapabilities().includes('THERMOSTAT'), createBackgroundTransaction('automations:heating:thermostat-current-temperature-changed', async (event) => {
    await evaluateTurnOn(await event.getDevice());
  }));

  DeviceCapabilityEvents.onThermostatTargetTemperatureChanged(createBackgroundTransaction('automations:heating:thermostat-target-temperature-changed', async (event) => {
    await evaluateTurnOn(await event.getDevice());
  }));

  DeviceCapabilityEvents.onThermostatPowerChanged(createBackgroundTransaction('automations:heating:thermostat-power-changed', async () => {
    await evaluateTurnOff();
  }));

  DeviceCapabilityEvents.onHeatPumpCompressorModulationChanged(createBackgroundTransaction('automations:heating:heat-pump-compressor-modulation-changed', async () => {
    await evaluateTurnOff();
  }));
}
