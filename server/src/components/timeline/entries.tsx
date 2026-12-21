import React from 'react';
import { Link } from 'react-router';
import { Text } from '@mantine/core';
import {
  faLightbulb,
  faPersonWalking,
  faFireBurner,
  faHandPointer,
  faSignal,
  faDoorOpen,
  faToggleOn,
  faToggleOff,
  faRotate,
  faFire,
  faSnowflake,
  faCircleInfo,
  faBell,
  faTriangleExclamation,
  faLock,
  faLockOpen,
  faShieldHalved,
  faHouse,
  faPersonWalkingArrowRight,
} from '@fortawesome/free-solid-svg-icons';
import type { IconProp } from '@fortawesome/fontawesome-svg-core';
import type { TimelineItem } from './timeline';
import type { FilterableTimelineEntry } from './filterable-timeline';
import type { DeviceTimelineEventApiResponse, HouseTimelineEventApiResponse, LogSeverity, LogTimelineEventApiResponse, RestDeviceResponse, TimelineCapability, TimelineEventApiResponse } from '../../api/types';
import { formatDuration } from '../../helpers/date';
import { getCapabilityInstanceQualifier } from '../../helpers/device';

const LOG_SEVERITY_ICONS: Record<LogSeverity, { icon: IconProp; iconColor?: string }> = {
  info: { icon: faCircleInfo },
  notice: { icon: faBell, iconColor: '#04A7F4' },
  warning: { icon: faTriangleExclamation, iconColor: '#ffa24d' },
  critical: { icon: faTriangleExclamation, iconColor: '#cc3333' },
};

function describeLogRecipients(event: LogTimelineEventApiResponse): string | null {
  if (event.severity === 'info') {
    return null;
  }

  switch (event.audience) {
    case 'admins':
      return 'Sent to admins';
    case 'all':
      return 'Sent to everyone';
    case 'absent':
      return 'Sent to everyone away';
    case 'user':
      return `Sent to ${event.userHandle}`;
  }
}

function mapLogToTimelineItem(event: LogTimelineEventApiResponse): TimelineItem {
  const recipients = describeLogRecipients(event);

  return {
    ...LOG_SEVERITY_ICONS[event.severity],
    timestamp: event.timestamp,
    title: (
      <>
        {event.message}
        {recipients && <Text span c="dimmed" size="sm"> &middot; {recipients}</Text>}
      </>
    ),
  };
}

function viewLink(togglePanel: (panel: string) => void) {
  return <a key="view" href="#" onClick={(e) => { e.preventDefault(); togglePanel('view'); }}>view</a>;
}

export function mapEventToTimelineItem(event: DeviceTimelineEventApiResponse | HouseTimelineEventApiResponse, qualifier: string | null): TimelineItem {
  switch (event.type) {
    case 'light-on':
      return { icon: faLightbulb, title: 'Light turned on', timestamp: event.timestamp, iconColor: '#ffa24d' };
    case 'light-off':
      return { icon: faLightbulb, title: 'Light turned off', timestamp: event.timestamp };
    case 'motion-start': {
      const { recordingId } = event;

      return {
        icon: faPersonWalking,
        title: qualifier ? `Motion detected (${qualifier})` : 'Motion detected',
        timestamp: event.timestamp,
        renderControls: recordingId !== null ? ({ togglePanel }) => [
          viewLink(togglePanel),
          <a key="download" href={`/api/recording/${recordingId}?download=true`}>download</a>,
        ] : undefined,
        panels: recordingId !== null ? {
          view: <video width="100%" controls src={`/api/recording/${recordingId}`} />,
        } : undefined,
      };
    }
    case 'motion-end':
      return { icon: faPersonWalking, title: qualifier ? `Motion ended (${qualifier})` : 'Motion ended', timestamp: event.timestamp };
    case 'heatpump-mode':
      return { icon: faFireBurner, title: `Mode changed to ${event.value}`, timestamp: event.timestamp };
    case 'button-press':
      return { icon: faHandPointer, title: 'Button pressed', timestamp: event.timestamp };
    case 'connectivity-online':
      return { icon: faSignal, title: qualifier ? `Device came online (${qualifier})` : 'Device came online', timestamp: event.timestamp, iconColor: '#33aa33' };
    case 'connectivity-offline':
      return { icon: faSignal, title: qualifier ? `Device went offline (${qualifier})` : 'Device went offline', timestamp: event.timestamp, iconColor: '#cc3333' };
    case 'contact-opened':
      return {
        icon: faDoorOpen,
        title: event.durationSeconds === null
          ? 'Opened'
          : `Opened for ${formatDuration(event.durationSeconds)}`,
        timestamp: event.timestamp,
        iconColor: '#04A7F4',
      };
    case 'lock-locked':
      return { icon: faLock, title: 'Locked', timestamp: event.timestamp };
    case 'lock-unlocked':
      return { icon: faLockOpen, title: 'Unlocked', timestamp: event.timestamp };
    case 'doorbell-ring':
      return {
        icon: faBell,
        title: 'Doorbell rang',
        timestamp: event.timestamp,
        renderControls: ({ togglePanel }) => [viewLink(togglePanel)],
        panels: { view: <img width="100%" src={`/api/event/${event.eventId}/thumbnail`} /> },
      };
    case 'switch-on':
      return { icon: faToggleOn, title: 'Turned on', timestamp: event.timestamp, iconColor: '#04A7F4' };
    case 'switch-off':
      return { icon: faToggleOff, title: `Turned off after ${formatDuration(event.durationSeconds)}`, timestamp: event.timestamp };
    case 'appliance-started':
      return { icon: faRotate, title: 'Started running', timestamp: event.timestamp, iconColor: '#04A7F4' };
    case 'appliance-finished':
      return { icon: faRotate, title: `Finished after ${formatDuration(event.durationSeconds)}`, timestamp: event.timestamp };
    case 'preheating-started':
      return { icon: faFire, title: 'Preheating started', timestamp: event.timestamp, iconColor: '#ff6f22' };
    case 'preheating-stopped':
      return { icon: faFire, title: `Preheating stopped after ${formatDuration(event.durationSeconds)}`, timestamp: event.timestamp };
    case 'precooling-started':
      return { icon: faSnowflake, title: 'Precooling started', timestamp: event.timestamp, iconColor: '#04A7F4' };
    case 'precooling-stopped':
      return { icon: faSnowflake, title: `Precooling stopped after ${formatDuration(event.durationSeconds)}`, timestamp: event.timestamp };
    case 'log':
      return mapLogToTimelineItem(event);
    case 'alarm-armed':
      return { icon: faShieldHalved, title: `Alarm set to ${event.mode === 'AWAY' ? 'Away' : 'Night'}`, timestamp: event.timestamp };
    case 'alarm-disarmed':
      return { icon: faShieldHalved, title: 'Alarm turned off', timestamp: event.timestamp };
    case 'alarm-activated':
      return { icon: faBell, title: 'Alarm triggered', timestamp: event.timestamp, iconColor: '#cc3333' };
    case 'arrival':
      return { icon: faHouse, title: `${event.userHandle} arrived home`, timestamp: event.timestamp };
    case 'departure':
      return { icon: faPersonWalkingArrowRight, title: `${event.userHandle} left the house`, timestamp: event.timestamp };
  }
}

export type TimelineKind = TimelineCapability | 'arming' | 'activation' | 'presence' | 'log';

export const TIMELINE_KIND_LABELS: Record<TimelineKind, string> = {
  LIGHT: 'Lights',
  SWITCH: 'Switches',
  MOTION_SENSOR: 'Motion',
  BUTTON: 'Buttons',
  CONTACT_SENSOR: 'Doors & windows',
  LOCK: 'Locks',
  DOORBELL: 'Doorbell',
  APPLIANCE: 'Appliances',
  HEAT_PUMP: 'Heat pump',
  ELECTRIC_VEHICLE: 'Vehicle',
  CONNECTIVITY: 'Connectivity',
  arming: 'Alarm arming',
  activation: 'Alarm triggered',
  presence: 'People',
  log: 'Notifications',
};

export const ALL_TIMELINE_KINDS = Object.keys(TIMELINE_KIND_LABELS) as TimelineKind[];

function kindOf(event: TimelineEventApiResponse): TimelineKind {
  if ('capability' in event) {
    return event.capability;
  }

  switch (event.type) {
    case 'alarm-armed':
    case 'alarm-disarmed':
      return 'arming';
    case 'alarm-activated':
      return 'activation';
    case 'arrival':
    case 'departure':
      return 'presence';
    case 'log':
      return 'log';
  }
}

export function mapTimelineEventToEntry(event: TimelineEventApiResponse, devices: RestDeviceResponse[]): FilterableTimelineEntry {
  const qualifiers = event.devices.map((device) => 'capability' in event
    ? getCapabilityInstanceQualifier(devices.find(({ id }) => id === device.id), event.capabilityInstanceId)
    : null);
  const source = event.devices.length === 0 ? undefined : event.devices.map((device, idx) => (
    <React.Fragment key={device.id}>
      {idx > 0 && ', '}
      <Link to={`/device/${device.id}`}>{device.name}</Link>
    </React.Fragment>
  ));

  return {
    kind: kindOf(event),
    // Each of several same-type capability instances on a device (e.g. one zone of a presence sensor) is filtered on its own.
    devices: event.devices.map((device, idx) => 'capability' in event && qualifiers[idx] !== null
      ? { key: `${device.id}:${event.capabilityInstanceId}`, name: `${device.name} · ${qualifiers[idx]}` }
      : { key: `device:${device.id}`, name: device.name }),
    item: { ...mapEventToTimelineItem(event, qualifiers.find((qualifier) => qualifier !== null) ?? null), source },
  };
}
