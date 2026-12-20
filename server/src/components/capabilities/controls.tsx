import React from 'react';
import { ActionIcon, NativeSelect, NumberInput, Switch } from '@mantine/core';
import type { DeviceApiResponse, TelevisionSourceApiResponse } from '../../api/types';
import { useDeviceUpdate } from '../../hooks/mutations/use-device-mutations';
import type { MetricDisplayVariant } from './types';
import styles from './controls.module.css';

const TARGET_STEP = 0.5;
const MIN_TARGET = 5;
const MAX_TARGET = 25;
const TARGET_WHEN_TURNED_ON = 18;

export const MetricDisplayContext = React.createContext<MetricDisplayVariant>('compact');

export const MetricDisplayProvider = MetricDisplayContext.Provider;

export function NumberInputControl({ initialValue, onChange }: {
  initialValue: number | null;
  onChange: (value: number) => Promise<DeviceApiResponse>;
}) {
  const { mutate, isPending } = useDeviceUpdate(onChange);
  const variant = React.useContext(MetricDisplayContext);
  const [value, setValue] = React.useState<number | string>(initialValue ?? '');

  const submit = () => {
    if (typeof value !== 'number' || value === initialValue) {
      return;
    }

    mutate(value);
  };

  return (
    <NumberInput
      value={value}
      onChange={setValue}
      onBlur={submit}
      disabled={isPending}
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

export function NumericControl({ selectedValue, min, max, increment, formatLabel = String, onChange }: {
  selectedValue: number;
  min: number;
  max: number;
  increment: number;
  formatLabel?: (value: number) => string;
  onChange: (value: number) => Promise<DeviceApiResponse>;
}) {
  const { mutate, isPending } = useDeviceUpdate(onChange);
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
      onChange={(e) => mutate(Number(e.target.value))}
      disabled={isPending}
      size={variant === 'compact' ? 'xs' : 'xl'}
      w="fit-content"
      display={variant === 'compact' ? 'inline-block' : 'block'}
    />
  );
}

export function TelevisionSourceControl({ sources, onChange }: {
  sources: TelevisionSourceApiResponse[];
  onChange: (source: string) => Promise<DeviceApiResponse>;
}) {
  const { mutate, isPending } = useDeviceUpdate(onChange);
  const variant = React.useContext(MetricDisplayContext);

  const guide = sources.filter(s => s.kind === 'guide').map(s => s.label);
  const channels = sources.filter(s => s.kind === 'channel').map(s => s.label);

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
      onChange={(e) => mutate(e.target.value)}
      disabled={isPending}
      size={variant === 'compact' ? 'xs' : 'xl'}
      w="fit-content"
      display={variant === 'compact' ? 'inline-block' : 'block'}
    />
  );
}

export function ToggleControl({ isOn, color, onChange }: {
  isOn: boolean;
  color: string;
  onChange: (isOn: boolean) => Promise<DeviceApiResponse>;
}) {
  const { mutate, isPending } = useDeviceUpdate(onChange);
  const variant = React.useContext(MetricDisplayContext);

  return <Switch checked={isOn} onChange={() => mutate(!isOn)} disabled={isPending} color={color} size={variant === 'compact' ? 'sm' : 'xl'} display="inline-block" />;
}

export function ThermostatTargetControl({ target, onChange }: {
  target: number;
  onChange: (target: number) => Promise<DeviceApiResponse>;
}) {
  const { mutate, isPending } = useDeviceUpdate(onChange);
  const size = React.useContext(MetricDisplayContext) === 'compact' ? 'sm' : 'xl';
  const isOff = target < MIN_TARGET;
  const lower = target <= MIN_TARGET ? 0 : target - TARGET_STEP;
  const raise = isOff ? TARGET_WHEN_TURNED_ON : target + TARGET_STEP;

  return (
    <div className={styles.stepper}>
      <ActionIcon variant="default" size={size} disabled={isOff || isPending} onClick={() => mutate(lower)} aria-label="Lower target">−</ActionIcon>
      <span className={styles.stepperValue}>{isOff ? 'Off' : `${target.toFixed(1)}°`}</span>
      <ActionIcon variant="default" size={size} disabled={target >= MAX_TARGET || isPending} onClick={() => mutate(raise)} aria-label="Raise target">+</ActionIcon>
    </div>
  );
}
