import React from 'react';
import { Modal } from '@mantine/core';
import type { FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import DeviceControl from '../device-control';
import { getDeviceIcon, getDeviceMetrics, getMetricIconColor, MetricDisplayProvider } from '../capabilities';
import { getRoomClimate } from './helpers';
import styles from './floor-plan.module.css';

interface RoomModalProps {
  room: FloorPlanRoom | null;
  devices: RestDeviceResponse[];
  devicesById: Map<number, RestDeviceResponse>;
  onClose: () => void;
}

export default function RoomModal({ room, devices, devicesById, onClose }: RoomModalProps) {
  const climate = room?.climateDeviceId ? getRoomClimate(devicesById.get(room.climateDeviceId)) : null;

  return (
    <Modal
      opened={room !== null}
      onClose={onClose}
      size={560}
      radius={12}
      centered
      overlayProps={{ color: '#1a2236', backgroundOpacity: 0.55 }}
      title={room && (
        <>
          <span className={styles.modalTitle}>{room.name}</span>
          {climate && (
            <span className={styles.chip}>
              {climate.temperature.toFixed(1)}° · {climate.target === null ? 'heating off' : `→ ${climate.target}°`}
            </span>
          )}
        </>
      )}
    >
      <ul className={styles.deviceControls}>
        <MetricDisplayProvider value="compact">
          {devices.filter((device) => room && device.roomId === room.roomId).map((device) => {
            const metrics = getDeviceMetrics(device);
            const primary = metrics[0];

            return (
              <li className={styles.deviceControl} key={device.id}>
                <DeviceControl
                  device={device}
                  icon={primary?.icon ?? getDeviceIcon(device)}
                  color={getMetricIconColor(primary)}
                  colorIconBackground={primary?.iconHighlighted ?? false}
                  values={metrics.slice(0, 3).map((metric) => metric.value)}
                  iconOnClick={primary?.onIconClick}
                />
              </li>
            );
          })}
        </MetricDisplayProvider>
      </ul>
    </Modal>
  );
}
