import React from 'react';
import type { FloorPlan as FloorPlanData, FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import FloorPlanDrawing from './floor-plan-drawing';
import RoomHeader from './room-header';
import DeviceGroup from './device-group';
import { findRoomAt, getRoomClimate } from './helpers';
import styles from './floor-plan.module.css';

interface FloorPlanProps {
  plan: FloorPlanData;
  devicesById: Map<number, RestDeviceResponse>;
  scale: number;
  onRoomClick: (room: FloorPlanRoom) => void;
}

export default function FloorPlan({ plan, devicesById, scale, onRoomClick }: FloorPlanProps) {
  const [x, y, width, height] = plan.viewBox;
  const toPixels = ([px, py]: [number, number]) => ({ left: (px - x) * scale, top: (py - y) * scale });

  return (
    <div style={{ position: 'relative', width: width * scale, height: height * scale }}>
      <FloorPlanDrawing plan={plan} devicesById={devicesById} onRoomClick={onRoomClick} />
      <div className={styles.overlay}>
        {plan.rooms.map((room) => (
          <RoomHeader
            key={room.name}
            room={room}
            climate={room.climateDeviceId === null ? null : getRoomClimate(devicesById.get(room.climateDeviceId))}
            scale={scale}
            onClick={room.roomId === null ? undefined : () => onRoomClick(room)}
            {...toPixels(room.header)}
          />
        ))}
        {plan.deviceGroups.map((group) => (
          <DeviceGroup
            key={group.devices.map((device) => device.deviceId).join('-')}
            group={group}
            devicesById={devicesById}
            isOutside={!findRoomAt(plan, group.at)}
            {...toPixels(group.at)}
          />
        ))}
      </div>
    </div>
  );
}
