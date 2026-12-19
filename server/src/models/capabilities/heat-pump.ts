import { HeatPumpBaseCapability } from './capabilities.gen';
import { Device } from '..';
import { DHWPlannedWindow, DHWBoostSchedule } from './index';
import type { DHWBoostMinutes } from '../../api/types';

export class HeatPumpCapability extends HeatPumpBaseCapability {
  getPlannedDHWWindow(): DHWPlannedWindow | null {
    return Device.getProviderCapabilities(this.device.provider)
      .provideHeatPumpCapability!()
      .getPlannedDHWWindow(this.device);
  }

  getDHWBoostSchedule(): DHWBoostSchedule | null {
    return Device.getProviderCapabilities(this.device.provider)
      .provideHeatPumpCapability!()
      .getDHWBoostSchedule(this.device);
  }

  setDHWBoostMinutes(minutes: DHWBoostMinutes): Promise<void> {
    return Device.getProviderCapabilities(this.device.provider)
      .provideHeatPumpCapability!()
      .setDHWBoostMinutes(this.device, minutes);
  }

  getLegionellaCycles(since: Date, until: Date, limit?: number): Promise<Date[]> {
    return Device.getProviderCapabilities(this.device.provider)
      .provideHeatPumpCapability!()
      .getLegionellaCycles(this.device, since, until, limit);
  }
}
