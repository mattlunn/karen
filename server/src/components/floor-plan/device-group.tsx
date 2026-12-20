import React from 'react';
import classNames from 'classnames';
import type { FloorPlanDeviceGroup, RestDeviceResponse } from '../../api/types';
import { getFloorPlanButton } from '../capabilities';
import styles from './floor-plan.module.css';

interface DeviceGroupProps {
  group: FloorPlanDeviceGroup;
  devicesById: Map<number, RestDeviceResponse>;
  left: number;
  top: number;
}

export default function DeviceGroup({ group, devicesById, left, top }: DeviceGroupProps) {
  const devices = group.devices.flatMap(({ deviceId }) => devicesById.get(deviceId) ?? []);

  if (devices.length === 0) {
    return null;
  }

  return (
    <div className={classNames(styles.group, group.direction === 'vertical' && styles.groupVertical)} style={{ left, top }}>
      {devices.map((device) => <React.Fragment key={device.id}>{getFloorPlanButton(device)}</React.Fragment>)}
    </div>
  );
}
