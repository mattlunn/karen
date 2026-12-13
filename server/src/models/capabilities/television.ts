import { TelevisionBaseCapability } from './capabilities.gen';
import { TelevisionSource } from './index';

export class TelevisionCapability extends TelevisionBaseCapability {
  getAvailableSources(): TelevisionSource[] {
    return this.provider.provideTelevisionCapability!()
      .getAvailableSources(this.providerDevice);
  }
}
