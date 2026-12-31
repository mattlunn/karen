import { useQuery } from '@tanstack/react-query';
import type { DevicesApiResponse } from '../../api/types';
import { fetchApi } from '../fetch-api';

export function useDevices<T = DevicesApiResponse>(select?: (data: DevicesApiResponse) => T) {
  return useQuery({
    queryKey: ['devices'],
    queryFn: () => fetchApi<DevicesApiResponse>('/devices'),
    select,
  });
}
