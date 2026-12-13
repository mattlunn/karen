import { DishwasherBaseCapability } from './capabilities.gen';
import { DishwasherScheduledRun } from './index';

export class DishwasherCapability extends DishwasherBaseCapability {
  getScheduledRun(): DishwasherScheduledRun | null {
    return this.provider.provideDishwasherCapability!()
      .getScheduledRun(this.providerDevice);
  }

  scheduleToFinishBy(finishBy: Date): Promise<DishwasherScheduledRun> {
    return this.provider.provideDishwasherCapability!()
      .scheduleToFinishBy(this.providerDevice, finishBy);
  }
}
