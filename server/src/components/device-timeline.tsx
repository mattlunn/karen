import React, { useState, useMemo } from 'react';
import { Checkbox, Group, Title } from '@mantine/core';
import { useDeviceTimeline } from '../hooks/queries/use-device-timeline';
import { useDateRange, DateRangeSelector } from './date-range';
import { DateRange, DateRangePreset } from './date-range/types';
import Timeline from './timeline/timeline';
import { mapEventToTimelineItem } from './timeline/entries';
import { getCapabilityInstanceQualifier } from '../helpers/device';
import type { RestDeviceResponse } from '../api/types';

type DeviceTimelineProps = {
  device: RestDeviceResponse;
};

export function DeviceTimeline({ device }: DeviceTimelineProps) {
  const { globalRange } = useDateRange();
  const [usePageRange, setUsePageRange] = useState(true);
  const [localPreset, setLocalPreset] = useState<DateRangePreset>('last6hours');
  const [localRange, setLocalRange] = useState<DateRange | null>(null);

  const effectiveRange = usePageRange ? globalRange : (localRange ?? globalRange);

  const params = useMemo(() => ({
    since: effectiveRange.since.toISOString(),
    until: effectiveRange.until.toISOString()
  }), [effectiveRange.since, effectiveRange.until]);

  const { data, isPending, isError } = useDeviceTimeline(device.id, params);

  const handleUsePageRangeChange = (checked: boolean) => {
    if (!checked && !localRange) {
      setLocalRange(globalRange);
    }
    setUsePageRange(checked);
  };

  if (isPending) {
    return <div>Loading timeline...</div>;
  }

  if (isError) {
    return <div>Error loading timeline</div>;
  }

  if (!data) {
    return null;
  }

  const timelineItems = data.events.map((event) => mapEventToTimelineItem(
    event,
    event.type === 'log' ? null : getCapabilityInstanceQualifier(device, event.capabilityInstanceId)
  ));

  return (
    <div className="timeline-section">
      <Group justify="space-between" className="device-graph__controls" mt="lg">
        <Title order={3}>Timeline</Title>
        <Group justify="flex-end" className="timeline-section__controls">
          {!usePageRange && localRange && (
            <DateRangeSelector
              preset={localPreset}
              range={localRange}
              onPresetChange={setLocalPreset}
              onRangeChange={setLocalRange}
            />
          )}

          <Checkbox
            label="Use page date range"
            checked={usePageRange}
            onChange={(e) => handleUsePageRangeChange(e.currentTarget.checked)}
          />
        </Group>
      </Group>

      {timelineItems.length > 0
        ? <Timeline items={timelineItems} dayHeaderOrder={4} />
        : <p>No events in this time range</p>}
    </div>
  );
}
