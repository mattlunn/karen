import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ThermostatUpdateRequest, VehicleUpdateRequest } from '../../api/types';
import { updateDeviceCache, updateThermostat, updateVehicle } from '../../helpers/device-updates';

export function useThermostatMutation(deviceId: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: ThermostatUpdateRequest) => updateThermostat(deviceId, data),
    onSuccess: (data) => updateDeviceCache(queryClient, deviceId, data),
  });
}

export function useVehicleMutation(deviceId: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: VehicleUpdateRequest) => updateVehicle(deviceId, data),
    onSuccess: (data) => updateDeviceCache(queryClient, deviceId, data),
  });
}
