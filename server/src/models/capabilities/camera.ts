import { CameraBaseInstance } from './capabilities.gen';

export class CameraInstance extends CameraBaseInstance {
  getSnapshot(): Promise<Buffer> {
    return this.provider.provideCameraCapability!().getSnapshot(this.providerDevice);
  }
}
