import React from 'react';
import { Link } from 'react-router';
import { Modal } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronRight } from '@fortawesome/free-solid-svg-icons';
import classNames from 'classnames';
import type { FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';
import { getCapabilityConfig, getDeviceIcon, getDeviceMetrics, getMetricIconColor, MetricDisplayProvider } from '../capabilities';
import type { RoomGroup } from '../capabilities';
import { getRoomClimate } from './helpers';
import { RED } from './colors';
import styles from './floor-plan.module.css';

const GROUP_ORDER: RoomGroup[] = ['Doors', 'Heating', 'Lights', 'Switches', 'Media', 'Sensors', 'Appliances', 'Other'];
const STATE_METRIC_COUNT = 3;

function summarise(device: RestDeviceResponse) {
  const metrics = getDeviceMetrics(device);
  const configs = device.capabilities.flatMap((capability) => capability.type ? [getCapabilityConfig(capability.type)] : []);

  return {
    group: GROUP_ORDER.find((group) => configs.some((config) => config.group === group)) ?? 'Other',
    RoomControl: configs.find((config) => config.RoomControl)?.RoomControl,
    metrics,
    hasProblem: findCapability(device, 'CONTACT_SENSOR')?.isOpen.value === true || metrics.some((metric) => metric.isIssue),
  };
}

interface RoomModalProps {
  room: FloorPlanRoom | null;
  devices: RestDeviceResponse[];
  devicesById: Map<number, RestDeviceResponse>;
  onClose: () => void;
}

export default function RoomModal({ room, devices, devicesById, onClose }: RoomModalProps) {
  const roomDevices = devices.filter((device) => room && device.roomId === room.roomId).map((device) => ({ device, ...summarise(device) }));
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
      <MetricDisplayProvider value="compact">
        {GROUP_ORDER.map((groupName) => {
          const rows = roomDevices.filter(({ group }) => group === groupName);

          if (rows.length === 0) {
            return null;
          }

          return (
            <section key={groupName}>
              <div className={styles.rowGroup}>{groupName}</div>
              {rows.map(({ device, RoomControl, metrics, hasProblem }) => (
                <div key={device.id} className={styles.row}>
                  <div className={classNames(styles.rowIcon, hasProblem && styles.rowIconProblem)}>
                    <FontAwesomeIcon icon={getDeviceIcon(device)} color={hasProblem ? RED : getMetricIconColor(metrics[0])} />
                  </div>
                  <div className={styles.rowName}>{device.name}</div>
                  <div className={styles.rowState}>
                    {metrics.slice(0, STATE_METRIC_COUNT).map((metric, i) => <span key={i} className={styles.rowValue}>{metric.value}</span>)}
                  </div>
                  {RoomControl ? <RoomControl device={device} /> : (
                    <Link to={`/device/${device.id}`} className={styles.rowLink} aria-label={`${device.name} details`}>
                      <FontAwesomeIcon icon={faChevronRight} />
                    </Link>
                  )}
                </div>
              ))}
            </section>
          );
        })}
      </MetricDisplayProvider>
    </Modal>
  );
}
