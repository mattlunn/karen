import { useDevices } from './use-devices';
import { forDeviceCapabilityInstance } from '../../helpers/device';

export interface CameraDevice {
  id: number;
  name: string;
  snapshotUrl: string;
}

export function useCameraDevices(): { cameras: CameraDevice[]; isLoading: boolean } {
  // Selecting keeps the same array until a camera itself changes, however often other devices update.
  const { data: cameras, isLoading } = useDevices(({ devices }) => forDeviceCapabilityInstance(devices, 'CAMERA', (device, capability): CameraDevice => ({
    id: device.id,
    name: device.name,
    snapshotUrl: capability.snapshotUrl.value,
  })));

  return { cameras: cameras ?? [], isLoading: isLoading || !cameras };
}
