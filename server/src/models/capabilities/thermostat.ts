import { ThermostatBaseCapability } from './capabilities.gen';
import { ScheduledChange } from './index';

export class ThermostatCapability extends ThermostatBaseCapability {
  setTargetTemperatureUntilNextScheduledChange(value: number): Promise<void> {
    return this.provider.provideThermostatCapability!()
      .setTargetTemperatureUntilNextScheduledChange(this.providerDevice, value);
  }

  setTargetTemperatureUntil(value: number, until: Date): Promise<void> {
    return this.provider.provideThermostatCapability!()
      .setTargetTemperatureUntil(this.providerDevice, value, until);
  }

  async getNextScheduledChange(): Promise<ScheduledChange | null> {
    return this.provider.provideThermostatCapability!()
      .getNextScheduledChange(this.providerDevice);
  }

  async getScheduledTemperatureAtTime(timestamp: Date): Promise<number | null> {
    return this.provider.provideThermostatCapability!()
      .getScheduledTemperatureAtTime(this.providerDevice, timestamp);
  }

  async getWarmupRate(): Promise<number> {
    return this.provider.provideThermostatCapability!()
      .getWarmupRate(this.providerDevice);
  }
}
