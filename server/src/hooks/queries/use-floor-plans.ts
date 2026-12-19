import { useQuery } from '@tanstack/react-query';
import type { FloorPlansApiResponse } from '../../api/types';
import { fetchApi } from '../fetch-api';

export function useFloorPlans() {
  return useQuery({
    queryKey: ['floor-plans'],
    queryFn: () => fetchApi<FloorPlansApiResponse>('/floor-plans'),
  });
}
