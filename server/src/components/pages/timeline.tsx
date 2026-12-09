import React, { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { Box, Group, SegmentedControl, Title } from '@mantine/core';
import { useTimeline } from '../../hooks/queries/use-timeline';
import { DateRangeProvider, DateRangeSelector, useDateRange } from '../date-range';
import FilterableTimeline from '../timeline/filterable-timeline';
import { mapTimelineEventToEntry } from '../timeline/entries';
import { TIMELINE_VIEWS, TimelineViewName, getKindLabels } from '../timeline/views';
import PageLoader from '../page-loader';

function isViewName(value: string | null): value is TimelineViewName {
  return value !== null && value in TIMELINE_VIEWS;
}

function TimelineSection({ viewName, onViewChange, initialDeviceIds }: {
  viewName: TimelineViewName;
  onViewChange: (viewName: TimelineViewName) => void;
  initialDeviceIds: number[] | undefined;
}) {
  const view = TIMELINE_VIEWS[viewName];
  const { globalRange } = useDateRange();

  const params = useMemo(() => ({
    since: globalRange.since.toISOString(),
    until: globalRange.until.toISOString(),
    ...(view.deviceCapabilities && { deviceCapabilities: view.deviceCapabilities.join(',') }),
  }), [globalRange.since, globalRange.until, view]);

  const { data, isPending, isError, isPlaceholderData } = useTimeline(params);
  const entries = useMemo(() => data?.events.map(mapTimelineEventToEntry) ?? [], [data]);
  const kindLabels = useMemo(() => getKindLabels(view), [view]);

  if (isPending) {
    return <PageLoader />;
  }

  if (isError) {
    return <div>Error loading timeline</div>;
  }

  return (
    <Box style={{ opacity: isPlaceholderData ? 0.5 : 1 }}>
      <FilterableTimeline
        heading={(
          <SegmentedControl
            value={viewName}
            onChange={(value) => onViewChange(value as TimelineViewName)}
            data={Object.entries(TIMELINE_VIEWS).map(([value, { label }]) => ({ value, label }))}
          />
        )}
        entries={entries}
        kindLabels={kindLabels}
        initialKinds={view.initialKinds}
        initialDeviceIds={initialDeviceIds}
        dayHeaderOrder={4}
      />
    </Box>
  );
}

export default function TimelinePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view');
  const viewName = isViewName(viewParam) ? viewParam : 'everything';
  const deviceParams = searchParams.getAll('device');

  return (
    <DateRangeProvider defaultPreset="today">
      <Group justify="space-between" mb="md" wrap="wrap">
        <Title order={2}>Timeline</Title>
        <DateRangeSelector />
      </Group>

      <TimelineSection
        key={viewName}
        viewName={viewName}
        onViewChange={(view) => setSearchParams({ view })}
        initialDeviceIds={deviceParams.length > 0 ? deviceParams.map(Number) : undefined}
      />
    </DateRangeProvider>
  );
}
