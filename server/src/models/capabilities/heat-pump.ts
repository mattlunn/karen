import { HeatPumpBaseCapability } from './capabilities.gen';
import { DHWPlannedWindow } from './index';

export class HeatPumpCapability extends HeatPumpBaseCapability {
  getPlannedDHWWindow(): DHWPlannedWindow | null {
    return this.provider.provideHeatPumpCapability!()
      .getPlannedDHWWindow(this.providerDevice);
  }

  getLegionellaCycles(since: Date, until: Date, limit?: number): Promise<Date[]> {
    return this.provider.provideHeatPumpCapability!()
      .getLegionellaCycles(this.providerDevice, since, until, limit);
  }
}
