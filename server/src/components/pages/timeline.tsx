import React, { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { Box, Group, Title } from '@mantine/core';
import { useTimeline } from '../../hooks/queries/use-timeline';
import { DateRangeProvider, DateRangeSelector, useDateRange } from '../date-range';
import FilterableTimeline from '../timeline/filterable-timeline';
import { ALL_TIMELINE_KINDS, mapTimelineEventToEntry } from '../timeline/entries';
import PageLoader from '../page-loader';

const INITIAL_KINDS = ALL_TIMELINE_KINDS.filter((kind) => kind !== 'connectivity');

function TimelineSection({ initialDeviceIds }: { initialDeviceIds: number[] | undefined }) {
  const { globalRange } = useDateRange();

  const { data, isPending, isError, isPlaceholderData } = useTimeline({
    since: globalRange.since.toISOString(),
    until: globalRange.until.toISOString(),
  });

  const entries = useMemo(() => data?.events.map(mapTimelineEventToEntry) ?? [], [data]);

  if (isPending) {
    return <PageLoader />;
  }

  if (isError) {
    return <div>Error loading timeline</div>;
  }

  return (
    <Box style={{ opacity: isPlaceholderData ? 0.5 : 1 }}>
      <FilterableTimeline
        entries={entries}
        kinds={ALL_TIMELINE_KINDS}
        initialKinds={INITIAL_KINDS}
        initialDeviceIds={initialDeviceIds}
        dayHeaderOrder={4}
      />
    </Box>
  );
}

export default function TimelinePage() {
  const [searchParams] = useSearchParams();
  const deviceParams = searchParams.getAll('device');

  return (
    <DateRangeProvider defaultPreset="today">
      <Group justify="space-between" mb="md" wrap="wrap">
        <Title order={2}>Timeline</Title>
        <DateRangeSelector />
      </Group>

      <TimelineSection initialDeviceIds={deviceParams.length > 0 ? deviceParams.map(Number) : undefined} />
    </DateRangeProvider>
  );
}
