import { SpeakerBaseCapability } from './capabilities.gen';
import type { Announcement } from '.';

export class SpeakerCapability extends SpeakerBaseCapability {
  emitSound(announcements: Announcement[]): Promise<void> {
    return this.provider.provideSpeakerCapability!().emitSound(this.providerDevice, announcements);
  }
}
