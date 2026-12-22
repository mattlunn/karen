import { HeatPumpBaseInstance } from './capabilities.gen';
import { DHWPlannedWindow, DHWBoostSchedule } from './index';
import type { DHWBoostMinutes } from '../../api/types';

export class HeatPumpInstance extends HeatPumpBaseInstance {
  getPlannedDHWWindow(): DHWPlannedWindow | null {
    return this.provider.provideHeatPumpCapability!()
      .getPlannedDHWWindow(this.providerDevice);
  }

  getDHWBoostSchedule(): DHWBoostSchedule | null {
    return this.provider.provideHeatPumpCapability!()
      .getDHWBoostSchedule(this.providerDevice);
  }

  setDHWBoostMinutes(minutes: DHWBoostMinutes): Promise<void> {
    return this.provider.provideHeatPumpCapability!()
      .setDHWBoostMinutes(this.providerDevice, minutes);
  }

  getLegionellaCycles(since: Date, until: Date, limit?: number): Promise<Date[]> {
    return this.provider.provideHeatPumpCapability!()
      .getLegionellaCycles(this.providerDevice, since, until, limit);
  }
}
