import { Device } from '../device';
import { SpeakerBaseCapability } from './capabilities.gen';
import type { Announcement } from '.';

export class SpeakerCapability extends SpeakerBaseCapability {
  emitSound(announcements: Announcement[]): Promise<void> {
    return Device.getProviderCapabilities(this.device.provider).provideSpeakerCapability!().emitSound(this.device, announcements);
  }
}
