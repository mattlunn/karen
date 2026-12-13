import { SpeakerBaseInstance } from './capabilities.gen';
import type { Announcement } from '.';

export class SpeakerInstance extends SpeakerBaseInstance {
  emitSound(announcements: Announcement[]): Promise<void> {
    return this.provider.provideSpeakerCapability!().emitSound(this.providerDevice, announcements);
  }
}
