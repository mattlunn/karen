import { MediaPlayerBaseCapability } from './capabilities.gen';
import { MediaSearchResult, MediaType, PlaybackAction } from './index';

export class MediaPlayerCapability extends MediaPlayerBaseCapability {
  playMedia(uri: string): Promise<void> {
    return this.provider.provideMediaPlayerCapability!()
      .playMedia(this.providerDevice, uri);
  }

  controlPlayback(action: PlaybackAction): Promise<void> {
    return this.provider.provideMediaPlayerCapability!()
      .controlPlayback(this.providerDevice, action);
  }

  getAccounts(): string[] {
    return this.provider.provideMediaPlayerCapability!()
      .getAccounts(this.providerDevice);
  }

  searchMedia(query: string, type: MediaType, account: string | null, signal?: AbortSignal): Promise<MediaSearchResult | null> {
    return this.provider.provideMediaPlayerCapability!()
      .searchMedia(this.providerDevice, query, type, account, signal);
  }
}
