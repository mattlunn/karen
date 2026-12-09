import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { TimelineApiResponse } from '../../api/types';
import { fetchApi } from '../fetch-api';

export function useTimeline(params: { since: string; until: string; deviceCapabilities?: string }) {
  return useQuery({
    queryKey: ['timeline', params],
    queryFn: () => fetchApi<TimelineApiResponse>('/timeline', params),
    placeholderData: keepPreviousData,
  });
}
