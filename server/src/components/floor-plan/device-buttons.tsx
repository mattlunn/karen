import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { UnstyledButton } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBolt, faCircleExclamation } from '@fortawesome/free-solid-svg-icons';
import classNames from 'classnames';
import type { CapabilityInstanceResponse, DeviceApiResponse, DeviceIcon, RestDeviceResponse } from '../../api/types';
import { useDeviceUpdate } from '../../hooks/mutations/use-device-mutations';
import { getDeviceIcon, getDeviceMetrics, getMetricIconColor } from '../capabilities';
import { AMBER, GREEN, ORANGE, RED } from './colors';
import styles from './floor-plan.module.css';

const ON_COLORS: Record<DeviceIcon, string> = { star: AMBER, tree: GREEN, fire: ORANGE };

function getOnColor(device: RestDeviceResponse) {
  if (device.icon) {
    return ON_COLORS[device.icon];
  }

  return getMetricIconColor(getDeviceMetrics(device)[0]);
}

const CONFIRMATION_TIMEOUT_MS = 10000;
const FAILURE_DISPLAY_MS = 10000;

// A successful request only means the device was sent the command; its new state arrives separately.
function useConfirmedToggle(isOn: boolean, onChange: (isOn: boolean) => Promise<DeviceApiResponse>) {
  const { mutate } = useDeviceUpdate(onChange);
  const [request, setRequest] = useState<{ isOn: boolean; hasFailed: boolean } | null>(null);

  if (request !== null && request.isOn === isOn) {
    setRequest(null);
  }

  useEffect(() => {
    if (request === null) {
      return;
    }

    const timeout = request.hasFailed
      ? setTimeout(() => setRequest(null), FAILURE_DISPLAY_MS)
      : setTimeout(() => setRequest({ ...request, hasFailed: true }), CONFIRMATION_TIMEOUT_MS);

    return () => clearTimeout(timeout);
  }, [request]);

  return {
    isPending: request !== null && !request.hasFailed,
    hasFailed: request !== null && request.hasFailed,
    toggle: () => {
      setRequest({ isOn: !isOn, hasFailed: false });
      mutate(!isOn, { onError: () => setRequest({ isOn: !isOn, hasFailed: true }) });
    },
  };
}

export function ToggleButton({ device, isOn, brightness = null, onChange }: {
  device: RestDeviceResponse;
  isOn: boolean;
  brightness?: number | null;
  onChange: (isOn: boolean) => Promise<DeviceApiResponse>;
}) {
  const { isPending, hasFailed, toggle } = useConfirmedToggle(isOn, onChange);
  const showsBrightness = isOn && device.icon === null && brightness !== null && brightness < 100;
  const issue = getDeviceMetrics(device).slice(1).find((metric) => metric.isIssue);

  return (
    <UnstyledButton
      className={classNames(styles.item, isOn && styles.itemOn, isPending && styles.itemPending, hasFailed && styles.itemFailed)}
      onClick={toggle}
      disabled={isPending}
      aria-busy={isPending}
      aria-label={`${device.name}: ${isOn ? 'on' : 'off'}${showsBrightness ? `, ${brightness}%` : ''}${hasFailed ? ', failed to change' : ''}`}
    >
      {hasFailed
        ? <FontAwesomeIcon icon={faCircleExclamation} color={RED} />
        : <FontAwesomeIcon icon={getDeviceIcon(device)} color={isOn ? getOnColor(device) : undefined} />}
      {showsBrightness && <span className={styles.itemValue}>{brightness}%</span>}
      {issue && (
        <span className={styles.itemValue} style={{ color: getMetricIconColor(issue) }}>
          <FontAwesomeIcon icon={issue.icon} /> {issue.value}
        </span>
      )}
    </UnstyledButton>
  );
}

export function VehicleButton({ device, vehicle }: { device: RestDeviceResponse; vehicle: CapabilityInstanceResponse<'ELECTRIC_VEHICLE'> }) {
  const navigate = useNavigate();
  const charge = vehicle.chargePercentage.value === null ? null : Math.round(vehicle.chargePercentage.value);
  const target = vehicle.chargeSchedule?.targetPercentage ?? null;
  const isCharging = vehicle.isCharging.value === true;
  const isPluggedIn = vehicle.isCableConnected.value === true;
  const isAway = vehicle.isAtHome.value === false;

  return (
    <UnstyledButton
      className={classNames(styles.pill, styles.vehicle)}
      onClick={() => navigate(`/device/${device.id}`)}
      aria-label={`${device.name}: ${charge ?? '-'}%${isCharging ? ', charging' : ''}${isAway ? ', away' : ''}`}
    >
      <div className={styles.vehicleReading}>
        <FontAwesomeIcon icon={faBolt} color={isCharging ? GREEN : undefined} />
        <strong>{charge ?? '-'}%</strong>
        {isCharging && target !== null && <span>→ {target}%</span>}
        {!isCharging && isPluggedIn && <span>plugged in</span>}
        {isAway && <span>away</span>}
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
