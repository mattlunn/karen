import React from 'react';
import { UnstyledButton } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faDroplet, faFire } from '@fortawesome/free-solid-svg-icons';
import type { FloorPlanPoint, FloorPlanRoom } from '../../api/types';
import { chooseClimateDetail, getHeaderSpan } from './helpers';
import type { RoomClimate } from './helpers';
import styles from './floor-plan.module.css';

const INSET = 8;
const GAP = 4;
const ICON_WITH_GAP_WIDTH = 17;
const INTERIOR_HALF_WALL = 6;

let measuringContext: CanvasRenderingContext2D | null = null;

function measure(text: string, size: number, weight: number) {
  measuringContext ??= document.createElement('canvas').getContext('2d');

  if (!measuringContext) {
    return 0;
  }

  measuringContext.font = `${weight} ${size}px ${getComputedStyle(document.body).fontFamily}`;

  return measuringContext.measureText(text).width;
}

interface RoomHeaderProps {
  room: FloorPlanRoom;
  header: FloorPlanPoint;
  climate: RoomClimate | null;
  scale: number;
  left: number;
  top: number;
  onClick?: () => void;
}

export default function RoomHeader({ room, header, climate, scale, left, top, onClick }: RoomHeaderProps) {
  const temperature = climate && `${climate.temperature.toFixed(1)}°`;
  const target = climate && (climate.target === null ? 'off' : `→ ${climate.target}°`);
  const humidity = climate?.humidity !== null && climate?.humidity !== undefined ? `${Math.round(climate.humidity)}%` : null;
  const detail = climate && temperature && target
    ? chooseClimateDetail({
      temperature: measure(temperature, 14, 700) + (climate.isHeating ? ICON_WITH_GAP_WIDTH : 0),
      target: GAP + measure(target, 10.5, 400),
      humidity: humidity ? GAP + ICON_WITH_GAP_WIDTH + measure(humidity, 10.5, 400) : 0,
    }, (getHeaderSpan(room.floor, header) - INTERIOR_HALF_WALL) * scale - INSET * 2)
    : null;

  return (
    <UnstyledButton className={styles.roomHeader} style={{ left: left + INSET, top: top + INSET }} onClick={onClick} disabled={!onClick}>
      <span className={styles.roomName}>{room.name}</span>
      {climate && (
        <span className={styles.climate}>
          {climate.isHeating && <FontAwesomeIcon icon={faFire} className={styles.flame} />}
          <strong>{temperature}</strong>
          {detail !== 'temperatureOnly' && <span>{target}</span>}
          {detail === 'all' && humidity && (
            <span><FontAwesomeIcon icon={faDroplet} className={styles.drop} /> {humidity}</span>
          )}
        </span>
      )}
    </UnstyledButton>
  );
}
