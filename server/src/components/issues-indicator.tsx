import React from 'react';
import { Group } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBatteryEmpty, faSignal } from '@fortawesome/free-solid-svg-icons';
import type { RestDeviceResponse } from '../api/types';
import { getHasConnectivityIssues } from './capabilities/helpers';

export function getIsBatteryLow(device: RestDeviceResponse): boolean {
  const batteryLowCapability = device.capabilityInstances.find(x => x.type === 'BATTERY_LOW_INDICATOR');

  if (batteryLowCapability) {
    return batteryLowCapability.isLow.value === true;
  }

  return false;
}

export default function IssuesIndicator({ device }: { device: RestDeviceResponse }) {
  const issues: React.ReactNode[] = [];

  if (getHasConnectivityIssues(device)) {
    issues.push(<FontAwesomeIcon key="signal" icon={faSignal} color="red" title="Not connected" />);
  }

  if (getIsBatteryLow(device)) {
    issues.push(<FontAwesomeIcon key="battery" icon={faBatteryEmpty} color="red" title="Battery Low" />);
  }

  if (issues.length === 0) {
    return null;
  }

  return (
    <Group gap={8} display="inline-flex">
      {issues}
    </Group>
  );
}
