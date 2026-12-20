import React from 'react';
import { Link } from 'react-router';
import { ActionIcon, Modal, Switch } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronRight, faQuestion } from '@fortawesome/free-solid-svg-icons';
import classNames from 'classnames';
import type { FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';
import { useThermostatMutation } from '../../hooks/mutations/use-device-mutations';
import { getDeviceMetrics, getMetricIconColor, MetricDisplayProvider } from '../capabilities';
import type { CapabilityType } from '../capabilities';
import { useToggle } from './device-group';
import { getRoomClimate } from './helpers';
import { AMBER, RED } from './colors';
import styles from './floor-plan.module.css';

const GROUPS: [string, CapabilityType[]][] = [
  ['Doors', ['CONTACT_SENSOR', 'LOCK']],
  ['Heating', ['THERMOSTAT', 'HEAT_PUMP']],
  ['Lights', ['LIGHT']],
  ['Switches', ['SWITCH']],
  ['Media', ['MEDIA_PLAYER', 'SPEAKER', 'TELEVISION', 'CAMERA']],
  ['Sensors', ['MOTION_SENSOR', 'TEMPERATURE_SENSOR', 'HUMIDITY_SENSOR', 'LIGHT_SENSOR', 'ALARM_SENSOR']],
  ['Appliances', ['OVEN', 'DISHWASHER', 'APPLIANCE']],
];
const GROUP_NAMES = [...GROUPS.map(([name]) => name), 'Other'];
const STATE_METRIC_COUNT = 3;
const TARGET_STEP = 0.5;
const MIN_TARGET = 5;
const TARGET_WHEN_TURNED_ON = 18;

function summarise(device: RestDeviceResponse) {
  const metrics = getDeviceMetrics(device);

  return {
    group: GROUPS.find(([, types]) => device.capabilities.some((capability) => capability.type && types.includes(capability.type)))?.[0] ?? 'Other',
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
        {GROUP_NAMES.map((groupName) => {
          const rows = roomDevices.filter(({ group }) => group === groupName);

          if (rows.length === 0) {
            return null;
          }

          return (
            <section key={groupName}>
              <div className={styles.rowGroup}>{groupName}</div>
              {rows.map(({ device, group, metrics, hasProblem }) => (
                <div key={device.id} className={styles.row}>
                  <div className={classNames(styles.rowIcon, hasProblem && styles.rowIconProblem)}>
                    <FontAwesomeIcon icon={metrics[0]?.icon ?? faQuestion} color={hasProblem ? RED : getMetricIconColor(metrics[0])} />
                  </div>
                  <div className={styles.rowText}>
                    <div className={styles.rowName}>{device.name}</div>
                    <div className={styles.rowState}>
                      {metrics.slice(0, STATE_METRIC_COUNT).map((metric, i) => <span key={i} className={styles.rowValue}>{metric.value}</span>)}
                    </div>
                  </div>
                  {(group === 'Lights' || group === 'Switches') && <ToggleControl device={device} />}
                  {group === 'Heating' && findCapability(device, 'THERMOSTAT') && <TargetStepper device={device} />}
                  {group !== 'Lights' && group !== 'Switches' && group !== 'Heating' && (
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

function ToggleControl({ device }: { device: RestDeviceResponse }) {
  const { isOn, toggle } = useToggle(device);

  return <Switch checked={isOn} onChange={toggle} color={AMBER} aria-label={device.name} />;
}

function TargetStepper({ device }: { device: RestDeviceResponse }) {
  const target = findCapability(device, 'THERMOSTAT')?.targetTemperature.value ?? null;
  const { mutate, isPending } = useThermostatMutation(device.id);
  const lower = target === null || target <= MIN_TARGET ? 0 : target - TARGET_STEP;
  const raise = target === null ? TARGET_WHEN_TURNED_ON : target + TARGET_STEP;

  return (
    <div className={styles.stepper}>
      <ActionIcon variant="default" disabled={target === null || isPending} onClick={() => mutate({ targetTemperature: lower })} aria-label="Lower target">−</ActionIcon>
      <span className={styles.stepperValue}>{target === null ? 'Off' : `${target.toFixed(1)}°`}</span>
      <ActionIcon variant="default" disabled={isPending} onClick={() => mutate({ targetTemperature: raise })} aria-label="Raise target">+</ActionIcon>
    </div>
  );
}
