import { TelevisionBaseInstance } from './capabilities.gen';
import { TelevisionSource } from './index';

export class TelevisionInstance extends TelevisionBaseInstance {
  getAvailableSources(): TelevisionSource[] {
    return this.provider.provideTelevisionCapability!()
      .getAvailableSources(this.providerDevice);
  }
}
