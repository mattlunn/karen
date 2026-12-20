import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Popover, Text, UnstyledButton } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBatteryQuarter, faBolt, faFire, faLightbulb, faLock, faLockOpen, faStar, faTree, faTv } from '@fortawesome/free-solid-svg-icons';
import classNames from 'classnames';
import type { FloorPlanDeviceGroup, FloorPlanDeviceIcon, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';
import { updateDeviceCache, updateLight, updateLock, updateSwitch } from '../capabilities/registry';
import { AMBER, GRAY_9, GREEN, ORANGE } from './colors';
import styles from './floor-plan.module.css';

const ICONS = { bulb: faLightbulb, candles: faStar, tree: faTree, fire: faFire, tv: faTv };
const ON_COLORS = { bulb: AMBER, candles: AMBER, tree: GREEN, fire: ORANGE, tv: GRAY_9 };
const LOW_BATTERY_PERCENTAGE = 25;

interface DeviceGroupProps {
  group: FloorPlanDeviceGroup;
  devicesById: Map<number, RestDeviceResponse>;
  isOutside: boolean;
  left: number;
  top: number;
}

export default function DeviceGroup({ group, devicesById, isOutside, left, top }: DeviceGroupProps) {
  const devices = group.devices.flatMap(({ deviceId, icon }) => {
    const device = devicesById.get(deviceId);

    return device ? [{ device, icon }] : [];
  });
  const [first] = devices;
  const position = { left, top };

  if (!first) {
    return null;
  }

  if (findCapability(first.device, 'LOCK')) {
    return <LockButton device={first.device} style={position} />;
  }

  if (findCapability(first.device, 'ELECTRIC_VEHICLE')) {
    return <VehicleButton device={first.device} style={position} />;
  }

  if (isOutside) {
    return <OutsideLightButton device={first.device} style={position} />;
  }

  return (
    <div className={classNames(styles.group, group.direction === 'vertical' && styles.groupVertical)} style={position}>
      {devices.map(({ device, icon }) => <DeviceButton key={device.id} device={device} icon={icon} />)}
    </div>
  );
}

export function useToggle(device: RestDeviceResponse) {
  const queryClient = useQueryClient();
  const light = findCapability(device, 'LIGHT');
  const isOn = light ? light.isOn.value === true : findCapability(device, 'SWITCH')?.isOn.value === true;

  const toggle = async () => {
    const data = light ? await updateLight(device.id, { isOn: !isOn }) : await updateSwitch(device.id, { isOn: !isOn });

    updateDeviceCache(queryClient, device.id, data);
  };

  return { isOn, brightness: light?.brightness.value ?? null, toggle };
}

function DeviceButton({ device, icon = 'bulb' }: { device: RestDeviceResponse; icon?: FloorPlanDeviceIcon }) {
  const navigate = useNavigate();
  const { isOn, brightness, toggle } = useToggle(device);
  const showsBrightness = isOn && icon === 'bulb' && brightness !== null && brightness < 100;
  const onClick = icon === 'tv' ? () => navigate(`/device/${device.id}`) : toggle;

  return (
    <UnstyledButton
      className={classNames(styles.item, isOn && styles.itemOn)}
      onClick={onClick}
      aria-label={`${device.name}: ${isOn ? 'on' : 'off'}${showsBrightness ? `, ${brightness}%` : ''}`}
    >
      <FontAwesomeIcon icon={ICONS[icon]} color={isOn ? ON_COLORS[icon] : undefined} />
      {showsBrightness && <span className={styles.itemValue}>{brightness}%</span>}
    </UnstyledButton>
  );
}

function OutsideLightButton({ device, style }: { device: RestDeviceResponse; style: React.CSSProperties }) {
  const { isOn, toggle } = useToggle(device);

  return (
    <UnstyledButton className={styles.outsideLight} style={style} onClick={toggle} aria-label={`${device.name}: ${isOn ? 'on' : 'off'}`}>
      <FontAwesomeIcon icon={faLightbulb} color={isOn ? AMBER : undefined} />
    </UnstyledButton>
  );
}

function LockButton({ device, style }: { device: RestDeviceResponse; style: React.CSSProperties }) {
  const queryClient = useQueryClient();
  const [isConfirming, setIsConfirming] = useState(false);
  const isLocked = findCapability(device, 'LOCK')?.isLocked.value === true;
  const battery = findCapability(device, 'BATTERY_LEVEL_INDICATOR')?.batteryPercentage.value ?? null;
  const isBatteryLow = battery !== null && battery <= LOW_BATTERY_PERCENTAGE;

  const setLocked = async (locked: boolean) => {
    setIsConfirming(false);
    updateDeviceCache(queryClient, device.id, await updateLock(device.id, { isLocked: locked }));
  };

  return (
    <Popover opened={isConfirming} onChange={setIsConfirming} position="bottom" withArrow shadow="md">
      <Popover.Target>
        <UnstyledButton
          className={classNames(styles.pill, isLocked ? styles.locked : styles.unlocked)}
          style={style}
          onClick={() => isLocked ? setIsConfirming(true) : setLocked(true)}
          aria-label={`${device.name}: ${isLocked ? 'locked' : 'unlocked'}${isBatteryLow ? `, battery ${battery}%` : ''}`}
        >
          <FontAwesomeIcon icon={isLocked ? faLock : faLockOpen} />
          {!isLocked && <span>Unlocked</span>}
          {isBatteryLow && <span className={styles.lowBattery}><FontAwesomeIcon icon={faBatteryQuarter} /> {battery}%</span>}
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <Text size="sm" mb="xs">Unlock {device.name}?</Text>
        <Button size="xs" color="orange" onClick={() => setLocked(false)}>Unlock</Button>
      </Popover.Dropdown>
    </Popover>
  );
}

function VehicleButton({ device, style }: { device: RestDeviceResponse; style: React.CSSProperties }) {
  const navigate = useNavigate();
  const vehicle = findCapability(device, 'ELECTRIC_VEHICLE');
  const charge = vehicle?.chargePercentage.value === null || vehicle?.chargePercentage.value === undefined ? null : Math.round(vehicle.chargePercentage.value);
  const target = vehicle?.chargeSchedule?.targetPercentage ?? null;
  const isCharging = vehicle?.isCharging.value === true;
  const isPluggedIn = vehicle?.isCableConnected.value === true;

  return (
    <UnstyledButton
      className={classNames(styles.pill, styles.vehicle)}
      style={style}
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
