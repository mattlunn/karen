import { LightBaseCapability } from './capabilities.gen';

export class LightCapability extends LightBaseCapability {
  setBrightness(brightness: number): Promise<void> { 
    if (brightness === 0) {
      return this.provider.provideLightCapability!().setIsOn(this.providerDevice, false);
    } else {
      return this.provider.provideLightCapability!().setBrightness(this.providerDevice, brightness);
    }
  }
}