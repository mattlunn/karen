import React, { useMemo, useState } from 'react';
import { YearView } from '@mantine/schedule';
import type { ScheduleEventData } from '@mantine/schedule';
import type { CapabilityInstanceResponse } from '../api/types';
import dayjs from '../dayjs';

interface BinScheduleCalendarProps {
  bins: Array<{ name: string; capability: CapabilityInstanceResponse<'BIN_COLLECTION'> }>;
}

export default function BinScheduleCalendar({ bins }: BinScheduleCalendarProps) {
  const [date, setDate] = useState<string>(dayjs().format('YYYY-MM-DD'));

  const events: ScheduleEventData[] = useMemo(() => {
    const result: ScheduleEventData[] = [];

    for (const bin of bins) {
      const cap = bin.capability;
      const color = cap.color;

      // The library expands recurrences in local wall-clock time, so dtstart and exdate must both
      // be local midnight (no Z) to match across DST changes.
      const dtstartMatch = cap.rrule.match(/DTSTART:(\d{4})(\d{2})(\d{2})/);
      const dtstart = dtstartMatch ? `${dtstartMatch[1]}-${dtstartMatch[2]}-${dtstartMatch[3]} 00:00:00` : undefined;

      // Main recurring series
      result.push({
        id: `${bin.name}-series`,
        title: bin.name,
        start: dayjs().startOf('year').format('YYYY-MM-DD HH:mm:ss'),
        end: dayjs().startOf('year').add(1, 'hour').format('YYYY-MM-DD HH:mm:ss'),
        color,
        recurrence: {
          rrule: cap.rrule,
          dtstart,
          exdate: cap.exdates.map(d => `${d} 00:00:00`),
        },
      });

      // Override events as one-off events
      for (const override of cap.overrides) {
        result.push({
          id: `${bin.name}-moved-${override.originalDate}`,
          title: `${bin.name} (moved)`,
          start: `${override.originalDate} 00:00:00`,
          end: `${override.originalDate} 01:00:00`,
          color: `color-mix(in srgb, ${color} 25%, transparent)`,
        });

        result.push({
          id: `${bin.name}-override-${override.newDate}`,
          title: `${bin.name} (rescheduled)`,
          start: `${override.newDate} 00:00:00`,
          end: `${override.newDate} 01:00:00`,
          color,
        });
      }
    }

    return result;
  }, [bins]);

  const movedDates = new Set(bins.flatMap(bin => bin.capability.overrides.map(o => o.originalDate)));

  return (
    <YearView
      date={date}
      onDateChange={setDate}
      events={events}
      mode="static"
      getDayProps={(day) => movedDates.has(day)
        ? { style: { textDecoration: 'line-through', color: 'var(--mantine-color-dimmed)' } }
        : {}}
      styles={{
        yearViewDayIndicator: { width: 12, height: 12, borderRadius: 4 },
        yearViewDayIndicators: { gap: 2 },
      }}
    />
  );
}
