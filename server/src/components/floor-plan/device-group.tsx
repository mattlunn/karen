import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Popover, Text, UnstyledButton } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBolt, faLock, faLockOpen } from '@fortawesome/free-solid-svg-icons';
import classNames from 'classnames';
import type { DeviceIcon, FloorPlanDeviceGroup, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';
import { getCapabilityConfig, getDeviceIcon, getDeviceMetrics, getMetricIconColor } from '../capabilities';
import { useLockMutation } from '../../hooks/mutations/use-device-mutations';
import { useToggle } from '../capabilities/room-controls';
import { AMBER, GREEN, ORANGE } from './colors';
import styles from './floor-plan.module.css';

const ON_COLORS: Record<DeviceIcon, string> = { star: AMBER, tree: GREEN, fire: ORANGE };

function getOnColor(device: RestDeviceResponse) {
  if (device.icon) {
    return ON_COLORS[device.icon];
  }

  return getMetricIconColor(getDeviceMetrics(device)[0]);
}

function DeviceButton({ device }: { device: RestDeviceResponse }) {
  const { isOn, brightness, toggle } = useToggle(device);
  const showsBrightness = isOn && device.icon === null && brightness !== null && brightness < 100;

  return (
    <UnstyledButton
      className={classNames(styles.item, isOn && styles.itemOn)}
      onClick={toggle}
      aria-label={`${device.name}: ${isOn ? 'on' : 'off'}${showsBrightness ? `, ${brightness}%` : ''}`}
    >
      <FontAwesomeIcon icon={getDeviceIcon(device)} color={isOn ? getOnColor(device) : undefined} />
      {showsBrightness && <span className={styles.itemValue}>{brightness}%</span>}
    </UnstyledButton>
  );
}

function LockButton({ device }: { device: RestDeviceResponse }) {
  const { mutate } = useLockMutation(device.id);
  const [isConfirming, setIsConfirming] = useState(false);
  const lock = findCapability(device, 'LOCK');
  const battery = findCapability(device, 'BATTERY_LEVEL_INDICATOR');
  const lockMetric = lock && getCapabilityConfig('LOCK').getCapabilityMetrics(lock, device)[0];
  const lowBatteryMetric = battery && getCapabilityConfig('BATTERY_LEVEL_INDICATOR').getCapabilityMetrics(battery, device).find((metric) => metric.isIssue);
  const isLocked = lock?.isLocked.value === true;

  const setLocked = (locked: boolean) => {
    setIsConfirming(false);
    mutate({ isLocked: locked });
  };

  return (
    <Popover opened={isConfirming} onChange={setIsConfirming} position="bottom" withArrow shadow="md">
      <Popover.Target>
        <UnstyledButton
          className={styles.pill}
          style={{ color: getMetricIconColor(lockMetric) }}
          onClick={() => isLocked ? setIsConfirming(true) : setLocked(true)}
          aria-label={`${device.name}: ${isLocked ? 'locked' : 'unlocked'}${lowBatteryMetric ? `, battery ${battery?.batteryPercentage.value}%` : ''}`}
        >
          <FontAwesomeIcon icon={isLocked ? faLock : faLockOpen} />
          {!isLocked && <strong>Unlocked</strong>}
          {lowBatteryMetric && <strong style={{ color: getMetricIconColor(lowBatteryMetric) }}><FontAwesomeIcon icon={lowBatteryMetric.icon} /> {lowBatteryMetric.value}</strong>}
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <Text size="sm" mb="xs">Unlock {device.name}?</Text>
        <Button size="xs" color="orange" onClick={() => setLocked(false)}>Unlock</Button>
      </Popover.Dropdown>
    </Popover>
  );
}

function VehicleButton({ device }: { device: RestDeviceResponse }) {
  const navigate = useNavigate();
  const vehicle = findCapability(device, 'ELECTRIC_VEHICLE');
  const charge = vehicle?.chargePercentage.value === null || vehicle?.chargePercentage.value === undefined ? null : Math.round(vehicle.chargePercentage.value);
  const target = vehicle?.chargeSchedule?.targetPercentage ?? null;
  const isCharging = vehicle?.isCharging.value === true;
  const isPluggedIn = vehicle?.isCableConnected.value === true;

  return (
    <UnstyledButton
      className={classNames(styles.pill, styles.vehicle)}
      onClick={() => navigate(`/device/${device.id}`)}
      aria-label={`${device.name}: ${charge ?? '-'}%${isCharging ? ', charging' : ''}`}
    >
      <div className={styles.vehicleReading}>
        <FontAwesomeIcon icon={faBolt} color={isCharging ? GREEN : undefined} />
        <strong>{charge ?? '-'}%</strong>
        {isCharging && target !== null && <span>→ {target}%</span>}
        {!isCharging && isPluggedIn && <span>plugged in</span>}
      </div>
      {isCharging && (
        <div className={styles.chargeBar}>
          <div style={{ width: `${charge ?? 0}%` }} />
          {target !== null && <i style={{ left: `${target}%` }} />}
        </div>
      )}
    </UnstyledButton>
  );
}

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
      {devices.map((device) => {
        if (findCapability(device, 'LOCK')) {
          return <LockButton key={device.id} device={device} />;
        }

        if (findCapability(device, 'ELECTRIC_VEHICLE')) {
          return <VehicleButton key={device.id} device={device} />;
        }

        return <DeviceButton key={device.id} device={device} />;
      })}
    </div>
  );
}
