import React from 'react';
import { Link } from 'react-router';
import { Group, Modal } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronRight } from '@fortawesome/free-solid-svg-icons';
import classNames from 'classnames';
import type { FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import { getCapabilityConfig, getDeviceIcon, getDeviceMetrics, getMetricIconColor, MetricDisplayProvider } from '../capabilities';
import type { RoomGroup } from '../capabilities';
import { RED } from './colors';
import styles from './floor-plan.module.css';

const GROUP_ORDER: RoomGroup[] = ['Doors', 'Heating', 'Lights', 'Switches', 'Media', 'Sensors', 'Appliances', 'Other'];
const STATE_METRIC_COUNT = 3;

function summarise(device: RestDeviceResponse) {
  const metrics = getDeviceMetrics(device);
  const control = metrics.find((metric) => metric.isPrimaryControl);
  const configs = device.capabilityInstances.map((capability) => getCapabilityConfig(capability.type));

  return {
    group: configs.filter((config) => config.group).sort((a, b) => a.priority - b.priority)[0]?.group ?? 'Other',
    metrics,
    control,
    hasProblem: metrics.some((metric) => metric.isIssue),
  };
}

interface RoomModalProps {
  room: FloorPlanRoom | null;
  devices: RestDeviceResponse[];
  onClose: () => void;
}

export default function RoomModal({ room, devices, onClose }: RoomModalProps) {
  const roomDevices = devices.filter((device) => room && device.room?.id === room.roomId).map((device) => ({ device, ...summarise(device) }));

  return (
    <Modal
      opened={room !== null}
      onClose={onClose}
      size={560}
      radius={12}
      centered
      overlayProps={{ color: '#1a2236', backgroundOpacity: 0.55 }}
      title={room && <span className={styles.modalTitle}>{room.name}</span>}
    >
      <MetricDisplayProvider value="compact">
        {GROUP_ORDER.map((groupName) => {
          const rows = roomDevices.filter(({ group }) => group === groupName);

          if (rows.length === 0) {
            return null;
          }

          return (
            <section key={groupName}>
              <div className={styles.rowGroup}>{groupName}</div>
              {rows.map(({ device, metrics, control, hasProblem }) => (
                <div key={device.id} className={styles.row}>
                  <div className={classNames(styles.rowIcon, hasProblem && styles.rowIconProblem)}>
                    <FontAwesomeIcon icon={getDeviceIcon(device)} color={hasProblem ? RED : getMetricIconColor(metrics[0])} />
                  </div>
                  <div className={styles.rowName}>{device.name}</div>
                  <div className={styles.rowState}>
                    {metrics.filter((metric) => metric !== control).slice(0, STATE_METRIC_COUNT).map((metric, i) => <span key={i} className={styles.rowValue}>{metric.value}</span>)}
                  </div>
                  <Group gap="xs" wrap="nowrap">
                    {control?.value}
                    <Link to={`/device/${device.id}`} className={styles.rowLink} aria-label={`${device.name} details`}>
                      <FontAwesomeIcon icon={faChevronRight} />
                    </Link>
                  </Group>
                </div>
              ))}
            </section>
          );
        })}
      </MetricDisplayProvider>
    </Modal>
  );
}
