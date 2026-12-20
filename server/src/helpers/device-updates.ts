import type { QueryClient } from '@tanstack/react-query';
import type { DeviceApiResponse, DevicesApiResponse, LightUpdateRequest, LockUpdateRequest, SwitchUpdateRequest, ThermostatUpdateRequest, TelevisionUpdateRequest, MotionSensorUpdateRequest, ApplianceUpdateRequest, VehicleUpdateRequest } from '../api/types';

async function put(deviceId: number, endpoint: string, data: object): Promise<DeviceApiResponse> {
  const res = await fetch(`/api/device/${deviceId}/${endpoint}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    throw new Error(`Failed to update ${endpoint}: ${res.status}`);
  }

  return res.json();
}

export const updateLight = (deviceId: number, data: LightUpdateRequest) => put(deviceId, 'light', data);
export const updateMotionSensor = (deviceId: number, data: MotionSensorUpdateRequest) => put(deviceId, 'motion-sensor', data);
export const updateAppliance = (deviceId: number, data: ApplianceUpdateRequest) => put(deviceId, 'appliance', data);
export const updateLock = (deviceId: number, data: LockUpdateRequest) => put(deviceId, 'lock', data);
export const updateSwitch = (deviceId: number, data: SwitchUpdateRequest) => put(deviceId, 'switch', data);
export const updateThermostat = (deviceId: number, data: ThermostatUpdateRequest) => put(deviceId, 'thermostat', data);
export const updateVehicle = (deviceId: number, data: VehicleUpdateRequest) => put(deviceId, 'vehicle', data);
export const updateTelevision = (deviceId: number, data: TelevisionUpdateRequest) => put(deviceId, 'television', data);

export function updateDeviceCache(queryClient: QueryClient, deviceId: number, data: DeviceApiResponse) {
  queryClient.setQueryData(['device', deviceId], data);
  queryClient.setQueryData(['devices'], (old: DevicesApiResponse | undefined) => old && {
    ...old,
    devices: old.devices.map((device) => device.id === deviceId ? data.device : device),
  });
}
