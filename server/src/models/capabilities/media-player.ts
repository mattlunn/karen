import { MediaPlayerBaseCapability } from './capabilities.gen';
import { Device } from '..';
import { PlaybackAction } from './index';

export class MediaPlayerCapability extends MediaPlayerBaseCapability {
  playMedia(uri: string): Promise<void> {
    return Device.getProviderCapabilities(this.device.provider)
      .provideMediaPlayerCapability!()
      .playMedia(this.device, uri);
  }

  controlPlayback(action: PlaybackAction): Promise<void> {
    return Device.getProviderCapabilities(this.device.provider)
      .provideMediaPlayerCapability!()
      .controlPlayback(this.device, action);
  }
}
