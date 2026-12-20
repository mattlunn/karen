import React from 'react';
import { ActionIcon, NativeSelect, NumberInput, Switch } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import type { CapabilityApiResponse, DeviceApiResponse, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';
import { updateDeviceCache, updateLight, updateLock, updateSwitch, updateTelevision } from '../../helpers/device-updates';
import { useThermostatMutation } from '../../hooks/mutations/use-device-mutations';
import type { MetricDisplayVariant } from './types';
import styles from './controls.module.css';

const TARGET_STEP = 0.5;
const MIN_TARGET = 5;
const MAX_TARGET = 25;
const TARGET_WHEN_TURNED_ON = 18;

export const MetricDisplayContext = React.createContext<MetricDisplayVariant>('compact');

export const MetricDisplayProvider = MetricDisplayContext.Provider;

type TelevisionCapability = Extract<CapabilityApiResponse, { type: 'TELEVISION' }>;

export function NumberInputControl({ deviceId, initialValue, onSubmit }: {
  deviceId: number;
  initialValue: number | null;
  onSubmit: (value: number) => Promise<DeviceApiResponse>;
}) {
  const queryClient = useQueryClient();
  const variant = React.useContext(MetricDisplayContext);
  const [value, setValue] = React.useState<number | string>(initialValue ?? '');

  const submit = async () => {
    if (typeof value !== 'number' || value === initialValue) {
      return;
    }

    const result = await onSubmit(value);
    updateDeviceCache(queryClient, deviceId, result);
  };

  return (
    <NumberInput
      value={value}
      onChange={setValue}
      onBlur={submit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      min={0}
      allowDecimal={false}
      allowNegative={false}
      hideControls
      placeholder="-"
      size={variant === 'compact' ? 'xs' : 'xl'}
      w={variant === 'compact' ? 70 : 120}
      display={variant === 'compact' ? 'inline-block' : 'block'}
    />
  );
}

export function NumericControl({ deviceId, selectedValue, min, max, increment, formatLabel = String, onClick }: {
  deviceId: number;
  selectedValue: number;
  min: number;
  max: number;
  increment: number;
  formatLabel?: (value: number) => string;
  onClick: (value: number) => Promise<DeviceApiResponse>;
}) {
  const queryClient = useQueryClient();
  const variant = React.useContext(MetricDisplayContext);
  const data: { value: string; label: string }[] = [];
  let selected: string | undefined;

  for (let i = min; i <= max; i += increment) {
    const shouldSelect = i === selectedValue || (selectedValue < i && selected === undefined);
    if (shouldSelect) {
      selected = String(i);
    }
    data.push({ value: String(i), label: formatLabel(i) });
  }

  return (
    <NativeSelect
      data={data}
      defaultValue={selected}
      onChange={async (e) => {
        const result = await onClick(Number(e.target.value));
        updateDeviceCache(queryClient, deviceId, result);
      }}
      size={variant === 'compact' ? 'xs' : 'xl'}
      w="fit-content"
      display={variant === 'compact' ? 'inline-block' : 'block'}
    />
  );
}

export function SourceControl({ device, capability }: { device: RestDeviceResponse; capability: TelevisionCapability }) {
  const queryClient = useQueryClient();
  const variant = React.useContext(MetricDisplayContext);

  const guide = capability.availableSources.filter(s => s.kind === 'guide').map(s => s.label);
  const channels = capability.availableSources.filter(s => s.kind === 'channel').map(s => s.label);

  // CurrentSource is write-only (there's no way to read the TV's actual source
  // back), so this control always starts on a blank placeholder rather than
  // whichever source happens to be listed first. Without it, selecting that
  // first-listed source (e.g. the guide) wouldn't fire onChange at all.
  const data: ({ value: string; label: string } | { group: string; items: string[] })[] = [{ value: '', label: '-' }];
  if (guide.length > 0) data.push({ group: 'Guide', items: guide });
  if (channels.length > 0) data.push({ group: 'Channels', items: channels });

  return (
    <NativeSelect
      data={data}
      defaultValue=""
      onChange={async (e) => {
        const result = await updateTelevision(device.id, { source: e.target.value });
        updateDeviceCache(queryClient, device.id, result);
      }}
      size={variant === 'compact' ? 'xs' : 'xl'}
      w="fit-content"
      display={variant === 'compact' ? 'inline-block' : 'block'}
    />
  );
}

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
