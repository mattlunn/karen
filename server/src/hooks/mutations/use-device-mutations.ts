import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DeviceApiResponse } from '../../api/types';
import { updateDeviceCache } from '../../helpers/device-updates';

export function useDeviceUpdate<T>(onChange: (value: T) => Promise<DeviceApiResponse>) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: onChange,
    onSuccess: (data) => updateDeviceCache(queryClient, data),
  });
}
