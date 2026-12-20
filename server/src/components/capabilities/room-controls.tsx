import React from 'react';
import { ActionIcon, Switch } from '@mantine/core';
import type { RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';
import { useLightMutation, useLockMutation, useSwitchMutation, useThermostatMutation } from '../../hooks/mutations/use-device-mutations';
import { AMBER } from '../floor-plan/colors';
import styles from './room-controls.module.css';

const TARGET_STEP = 0.5;
const MIN_TARGET = 5;
const TARGET_WHEN_TURNED_ON = 18;

export function useToggle(device: RestDeviceResponse) {
  const lightMutation = useLightMutation(device.id);
  const switchMutation = useSwitchMutation(device.id);
  const lockMutation = useLockMutation(device.id);
  const light = findCapability(device, 'LIGHT');
  const lock = findCapability(device, 'LOCK');
  const isOn = lock ? lock.isLocked.value === false : (light ?? findCapability(device, 'SWITCH'))?.isOn.value === true;

  const toggle = () => {
    if (lock) {
      lockMutation.mutate({ isLocked: isOn });
    } else if (light) {
      lightMutation.mutate({ isOn: !isOn });
    } else {
      switchMutation.mutate({ isOn: !isOn });
    }
  };

  return { isOn, brightness: light?.brightness.value ?? null, toggle };
}

export function ToggleControl({ device }: { device: RestDeviceResponse }) {
  const { isOn, toggle } = useToggle(device);

  return <Switch checked={isOn} onChange={toggle} color={AMBER} aria-label={device.name} />;
}

export function TargetStepper({ device }: { device: RestDeviceResponse }) {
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
