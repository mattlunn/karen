import type { DevicesApiResponse } from '../../api/types';
import { useDevices } from './use-devices';
import { forDeviceCapabilityInstance } from '../../helpers/device';

export interface CameraDevice {
  id: number;
  name: string;
  snapshotUrl: string;
}

function selectCameras({ devices }: DevicesApiResponse): CameraDevice[] {
  return forDeviceCapabilityInstance(devices, 'CAMERA', (device, capability) => ({
    id: device.id,
    name: device.name,
    snapshotUrl: capability.snapshotUrl.value,
  }));
}

export function useCameraDevices(): { cameras: CameraDevice[]; isLoading: boolean } {
  // Selecting keeps the same array until a camera itself changes, however often other devices update.
  const { data: cameras, isLoading } = useDevices(selectCameras);

  return { cameras: cameras ?? [], isLoading: isLoading || !cameras };
}
