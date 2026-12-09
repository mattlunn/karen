import React, { ReactNode, useMemo, useState } from 'react';
import { Button, Checkbox, Group, Menu, Text, TitleOrder } from '@mantine/core';
import Timeline, { TimelineItem } from './timeline';
import { TIMELINE_KIND_LABELS, TimelineKind } from './entries';

const PAGE_SIZE = 300;

// A zone of a multi-instance device (e.g. one zone of a presence sensor) is a sensor of its own.
export type TimelineSensor = {
  key: string;
  name: string;
  deviceId: number;
};

export type FilterableTimelineEntry = {
  kind: TimelineKind;
  sensors: TimelineSensor[];
  item: TimelineItem;
};

type FilterableTimelineProps = {
  heading?: ReactNode;
  entries: FilterableTimelineEntry[];
  kinds: TimelineKind[];
  initialKinds?: TimelineKind[];
  initialDeviceIds?: number[];
  dayHeaderOrder?: TitleOrder;
};

function toggle<T>(selected: Set<T> | null, all: T[], value: T): Set<T> {
  const next = new Set(selected ?? all);

  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }

  return next;
}

function FilterMenu<T extends string>({ label, options, isSelected, onToggle }: {
  label: string;
  options: { value: T; name: string }[];
  isSelected: (value: T) => boolean;
  onToggle: (value: T) => void;
}) {
  return (
    <Menu closeOnItemClick={false} shadow="md">
      <Menu.Target>
        <Button variant="default" size="xs">{label}</Button>
      </Menu.Target>
      <Menu.Dropdown mah={400} style={{ overflowY: 'auto' }}>
        {options.map(({ value, name }) => (
          <Menu.Item key={value} onClick={() => onToggle(value)}>
            <Group gap="xs" wrap="nowrap">
              <Checkbox.Indicator size="xs" checked={isSelected(value)} />
              <Text size="xs">{name}</Text>
            </Group>
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

export default function FilterableTimeline({
  heading,
  entries,
  kinds,
  initialKinds,
  initialDeviceIds,
  dayHeaderOrder,
}: FilterableTimelineProps) {
  const kindEntries = useMemo(() => entries.filter((entry) => kinds.includes(entry.kind)), [entries, kinds]);

  const sensorOptions = useMemo(() => {
    const sensors = new Map<string, TimelineSensor>();

    for (const sensor of kindEntries.flatMap((entry) => entry.sensors)) {
      sensors.set(sensor.key, sensor);
    }

    return [...sensors.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [kindEntries]);

  const [selectedKinds, setSelectedKinds] = useState<Set<TimelineKind> | null>(() => initialKinds ? new Set(initialKinds) : null);
  const [selectedSensors, setSelectedSensors] = useState<Set<string> | null>(() => initialDeviceIds
    ? new Set(sensorOptions.filter((sensor) => initialDeviceIds.includes(sensor.deviceId)).map((sensor) => sensor.key))
    : null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const filtered = useMemo(() => kindEntries
    .filter((entry) => (selectedKinds === null || selectedKinds.has(entry.kind))
      && (selectedSensors === null || entry.sensors.length === 0 || entry.sensors.some((sensor) => selectedSensors.has(sensor.key))))
    .toSorted((a, b) => new Date(b.item.timestamp).getTime() - new Date(a.item.timestamp).getTime()),
  [kindEntries, selectedKinds, selectedSensors]);

  const selectedKindCount = selectedKinds === null ? kinds.length : selectedKinds.size;
  const selectedSensorCount = selectedSensors === null ? sensorOptions.length : selectedSensors.size;

  return (
    <>
      <Group justify={heading ? 'space-between' : 'flex-end'} mb="md" wrap="wrap">
        {heading}

        <Group gap="xs">
          <FilterMenu
            label={`${selectedKindCount}/${kinds.length} types`}
            options={kinds.map((kind) => ({ value: kind, name: TIMELINE_KIND_LABELS[kind] }))}
            isSelected={(kind) => selectedKinds === null || selectedKinds.has(kind)}
            onToggle={(kind) => setSelectedKinds(toggle(selectedKinds, kinds, kind))}
          />

          <FilterMenu
            label={`${selectedSensorCount}/${sensorOptions.length} devices`}
            options={sensorOptions.map((sensor) => ({ value: sensor.key, name: sensor.name }))}
            isSelected={(key) => selectedSensors === null || selectedSensors.has(key)}
            onToggle={(key) => setSelectedSensors(toggle(selectedSensors, sensorOptions.map((sensor) => sensor.key), key))}
          />
        </Group>
      </Group>

      {filtered.length === 0 ? (
        <Text c="dimmed">No events in this range.</Text>
      ) : (
        <Timeline items={filtered.slice(0, visibleCount).map((entry) => entry.item)} dayHeaderOrder={dayHeaderOrder} />
      )}

      {filtered.length > visibleCount && (
        <Group justify="center" mt="md">
          <Button variant="default" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
            Show {Math.min(PAGE_SIZE, filtered.length - visibleCount)} more
          </Button>
        </Group>
      )}
    </>
  );
}
