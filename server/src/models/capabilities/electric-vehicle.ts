import { ElectricVehicleBaseInstance } from './capabilities.gen';
import { ScheduleChargeRequest, ScheduledCharge, PlannedChargeBlock } from './index';

export class ElectricVehicleInstance extends ElectricVehicleBaseInstance {
  getNextChargeSchedule(): ScheduledCharge | null {
    return this.provider.provideElectricVehicleCapability!()
      .getNextChargeSchedule(this.providerDevice);
  }

  setManualChargeSchedule(schedule: ScheduleChargeRequest | null): Promise<void> {
    return this.provider.provideElectricVehicleCapability!()
      .setManualChargeSchedule(this.providerDevice, schedule);
  }

  getPlannedChargeBlocks(): PlannedChargeBlock[] {
    return this.provider.provideElectricVehicleCapability!()
      .getPlannedChargeBlocks(this.providerDevice);
  }
}
