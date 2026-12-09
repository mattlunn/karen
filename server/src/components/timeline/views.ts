import { TIMELINE_KIND_LABELS, TimelineKind } from './entries';
import type { DateRange } from '../date-range';

export type TimelineView = {
  label: string;
  kinds: TimelineKind[];
  initialKinds?: TimelineKind[];
  deviceCapabilities?: string[];
};

const ALL_KINDS = Object.keys(TIMELINE_KIND_LABELS) as TimelineKind[];

export type TimelineViewName = 'everything' | 'security' | 'notifications';

export const TIMELINE_VIEWS: Record<TimelineViewName, TimelineView> = {
  everything: {
    label: 'Everything',
    kinds: ALL_KINDS,
    initialKinds: ALL_KINDS.filter((kind) => kind !== 'connectivity'),
  },
  security: {
    label: 'Security',
    kinds: ['arming', 'activation', 'motion', 'lock', 'contact', 'doorbell', 'connectivity'],
    deviceCapabilities: ['MOTION_SENSOR', 'CAMERA', 'CONTACT_SENSOR', 'LOCK', 'DOORBELL'],
  },
  notifications: {
    label: 'Notifications',
    kinds: ['log'],
  },
};

export function getKindLabels(view: TimelineView): Record<TimelineKind, string> {
  return Object.fromEntries(view.kinds.map((kind) => [kind, TIMELINE_KIND_LABELS[kind]])) as Record<TimelineKind, string>;
}

export function getTimelineParams(view: TimelineView, { since, until }: DateRange): Record<string, string> {
  return {
    since: since.toISOString(),
    until: until.toISOString(),
    ...(view.deviceCapabilities && { deviceCapabilities: view.deviceCapabilities.join(',') }),
  };
}
