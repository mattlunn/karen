import React from 'react';
import { ActionIcon, Switch } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import type { DeviceApiResponse, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';
import { updateDeviceCache, updateLight, updateLock, updateSwitch } from '../../helpers/device-updates';
import { useThermostatMutation } from '../../hooks/mutations/use-device-mutations';
import type { MetricDisplayVariant } from './types';
import styles from './controls.module.css';

const TARGET_STEP = 0.5;
const MIN_TARGET = 5;
const MAX_TARGET = 25;
const TARGET_WHEN_TURNED_ON = 18;

export const MetricDisplayContext = React.createContext<MetricDisplayVariant>('compact');

export function useToggle(device: RestDeviceResponse) {
  const queryClient = useQueryClient();
  const light = findCapability(device, 'LIGHT');
  const lock = findCapability(device, 'LOCK');
  const isOn = lock ? lock.isLocked.value === false : (light ?? findCapability(device, 'SWITCH'))?.isOn.value === true;

  const toggle = async () => {
    let data: DeviceApiResponse;

    if (lock) {
      data = await updateLock(device.id, { isLocked: isOn });
    } else if (light) {
      data = await updateLight(device.id, { isOn: !isOn });
    } else {
      data = await updateSwitch(device.id, { isOn: !isOn });
    }

    updateDeviceCache(queryClient, device.id, data);
  };

  return { isOn, brightness: light?.brightness.value ?? null, toggle };
}

export function ToggleControl({ device, color }: { device: RestDeviceResponse; color: string }) {
  const { isOn, toggle } = useToggle(device);
  const variant = React.useContext(MetricDisplayContext);

  return <Switch checked={isOn} onChange={toggle} color={color} size={variant === 'compact' ? 'sm' : 'xl'} display="inline-block" aria-label={device.name} />;
}

export function TargetStepper({ device }: { device: RestDeviceResponse }) {
  const target = findCapability(device, 'THERMOSTAT')?.targetTemperature.value ?? 0;
  const { mutate, isPending } = useThermostatMutation(device.id);
  const size = React.useContext(MetricDisplayContext) === 'compact' ? 'sm' : 'xl';
  const isOff = target < MIN_TARGET;
  const lower = target <= MIN_TARGET ? 0 : target - TARGET_STEP;
  const raise = isOff ? TARGET_WHEN_TURNED_ON : target + TARGET_STEP;

  return (
    <div className={styles.stepper}>
      <ActionIcon variant="default" size={size} disabled={isOff || isPending} onClick={() => mutate({ targetTemperature: lower })} aria-label="Lower target">−</ActionIcon>
      <span className={styles.stepperValue}>{isOff ? 'Off' : `${target.toFixed(1)}°`}</span>
      <ActionIcon variant="default" size={size} disabled={target >= MAX_TARGET || isPending} onClick={() => mutate({ targetTemperature: raise })} aria-label="Raise target">+</ActionIcon>
    </div>
  );
}
