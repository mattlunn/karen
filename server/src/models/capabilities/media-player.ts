import { MediaPlayerBaseCapability } from './capabilities.gen';
import { Device } from '..';
import { MediaSearchResult, MediaType, PlaybackAction } from './index';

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

  getAccounts(): string[] {
    return Device.getProviderCapabilities(this.device.provider)
      .provideMediaPlayerCapability!()
      .getAccounts(this.device);
  }

  searchMedia(query: string, type: MediaType, account: string | null, signal?: AbortSignal): Promise<MediaSearchResult | null> {
    return Device.getProviderCapabilities(this.device.provider)
      .provideMediaPlayerCapability!()
      .searchMedia(this.device, query, type, account, signal);
  }
}
