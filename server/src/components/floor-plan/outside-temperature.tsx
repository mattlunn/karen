import React from 'react';
import { useNavigate } from 'react-router';
import { UnstyledButton } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faTemperatureQuarter } from '@fortawesome/free-solid-svg-icons';
import classNames from 'classnames';
import type { RestDeviceResponse } from '../../api/types';
import { findCapabilityInstance } from '../../helpers/device';
import { formatValueOrUnknown as v } from '../../helpers/format';
import { INSET } from './room-header';
import styles from './floor-plan.module.css';

interface OutsideTemperatureProps {
  device: RestDeviceResponse;
  left: number;
  top: number;
}

export default function OutsideTemperature({ device, left, top }: OutsideTemperatureProps) {
  const navigate = useNavigate();
  const temperature = findCapabilityInstance(device, 'HEAT_PUMP')?.outsideTemperature.value ?? null;

  return (
    <UnstyledButton className={styles.roomHeader} style={{ left: left + INSET, top: top + INSET }} onClick={() => navigate(`/device/${device.id}`)}>
      <span className={classNames(styles.roomName, styles.outsideName)}>Outside</span>
      <span className={styles.climate}>
        <FontAwesomeIcon icon={faTemperatureQuarter} className={styles.thermometer} />
        <strong>{v(temperature, (value) => `${value.toFixed(1)}°`)}</strong>
      </span>
    </UnstyledButton>
  );
}
