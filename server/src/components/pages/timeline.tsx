import React, { useMemo } from 'react';
import { Box, Group, Title } from '@mantine/core';
import { useTimeline } from '../../hooks/queries/use-timeline';
import { useDevices } from '../../hooks/queries/use-devices';
import { DateRangeProvider, DateRangeSelector, useDateRange } from '../date-range';
import FilterableTimeline from '../timeline/filterable-timeline';
import { ALL_TIMELINE_KINDS, mapTimelineEventToEntry } from '../timeline/entries';
import PageLoader from '../page-loader';

const INITIAL_KINDS = ALL_TIMELINE_KINDS.filter((kind) => kind !== 'CONNECTIVITY');

function TimelineSection() {
  const { globalRange } = useDateRange();

  const { data, isPending, isError, isPlaceholderData } = useTimeline({
    since: globalRange.since.toISOString(),
    until: globalRange.until.toISOString(),
  });
  const devices = useDevices();

  const entries = useMemo(() => data?.events.map((event) => mapTimelineEventToEntry(event, devices.data?.devices ?? [])) ?? [], [data, devices.data]);

  if (isPending || devices.isPending) {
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
        dayHeaderOrder={4}
      />
    </Box>
  );
}

export default function TimelinePage() {
  return (
    <DateRangeProvider defaultPreset="today">
      <Group justify="space-between" mb="md" wrap="wrap">
        <Title order={2}>Timeline</Title>
        <DateRangeSelector />
      </Group>

      <TimelineSection />
    </DateRangeProvider>
  );
}
