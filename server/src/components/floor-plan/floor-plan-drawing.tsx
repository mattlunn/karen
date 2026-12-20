import React from 'react';
import type { FloorPlan, FloorPlanLine, FloorPlanPoint, FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import { findCapability } from '../../helpers/device';
import { getDoorShape, getLightTints, WALL_THICKNESS } from './helpers';
import styles from './floor-plan.module.css';
import { AMBER, GRAY_0, GRAY_1, GRAY_3, GRAY_6, LIGHT_TINT_BRIGHT, LIGHT_TINT_DIM, RED, RED_TINT, STRIP_BLUE, WALL } from './colors';

const SURFACE_FILL = { floor: '#fff', tile: GRAY_0, garage: GRAY_1 };
const FIXTURE_STYLE = {
  unit: { fill: GRAY_1, stroke: GRAY_3, strokeWidth: 3 },
  carBody: { fill: '#d6dae1' },
  carRoof: { fill: '#c9ced6' },
  carGlass: { fill: '#bcc2cc' },
};
const CANDLES_PER_BRIDGE = 7;

const points = (polygon: FloorPlanPoint[]) => polygon.map(([x, y]) => `${x},${y}`).join(' ');
const lineProps = ([x1, y1, x2, y2]: FloorPlanLine) => ({ x1, y1, x2, y2 });

interface FloorPlanDrawingProps {
  plan: FloorPlan;
  devicesById: Map<number, RestDeviceResponse>;
  onRoomClick: (room: FloorPlanRoom) => void;
}

export default function FloorPlanDrawing({ plan, devicesById, onRoomClick }: FloorPlanDrawingProps) {
  const isOn = (deviceId: number) => findCapability(devicesById.get(deviceId), 'LIGHT')?.isOn.value === true;
  const isOpen = (deviceId: number) => findCapability(devicesById.get(deviceId), 'CONTACT_SENSOR')?.isOpen.value === true;
  const fixtures = (kinds: string[]) => plan.fixtures.filter((fixture) => kinds.includes(fixture.kind)).map((fixture, i) => (
    <path key={i} d={fixture.path} {...FIXTURE_STYLE[fixture.kind]} />
  ));

  return (
    <svg viewBox={plan.viewBox.join(' ')} width="100%" height="100%" overflow="visible" aria-hidden="true" style={{ display: 'block' }}>
      <defs>
        <pattern id="floor-plan-hatch" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="24" stroke="#e3e7ec" strokeWidth="6" />
        </pattern>
      </defs>

      {plan.outdoor.map((area, i) => <polygon key={i} points={points(area)} fill="#eef0f3" />)}
      {fixtures(['carBody', 'carRoof', 'carGlass'])}

      <polygon points={points(plan.walls.outer)} fill={WALL} />
      <polygon points={points(plan.walls.inner)} fill="#fff" />
      {plan.rooms.map((room) => (
        <React.Fragment key={room.name}>
          <polygon points={points(room.floor)} fill={SURFACE_FILL[room.surface]} />
          {room.surface === 'garage' && <polygon points={points(room.floor)} fill="url(#floor-plan-hatch)" />}
        </React.Fragment>
      ))}
      {getLightTints(plan, devicesById).map((tint, i) => (
        <polygon key={i} points={points(tint.area)} fill={tint.isBright ? LIGHT_TINT_BRIGHT : LIGHT_TINT_DIM} />
      ))}
      {fixtures(['unit'])}

      {plan.walls.interior.map((wall, i) => <line key={i} {...lineProps(wall)} stroke={WALL} strokeWidth={11} />)}
      {plan.windows.map((window, i) => (
        <g key={i}>
          <line {...lineProps(window)} stroke="#fff" strokeWidth={16} />
          <line {...lineProps(window)} stroke={STRIP_BLUE} strokeWidth={5} />
        </g>
      ))}
      {plan.mullions.map((mullion, i) => <line key={i} {...lineProps(mullion)} stroke={WALL} strokeWidth={5} />)}

      {plan.candleBridges.filter((bridge) => isOn(bridge.deviceId)).map((bridge) => {
        const [x1, y1, x2, y2] = bridge.window;

        return Array.from({ length: CANDLES_PER_BRIDGE }, (_, i) => {
          const along = i / (CANDLES_PER_BRIDGE - 1);

          return <circle key={`${bridge.deviceId}-${i}`} cx={x1 + (x2 - x1) * along} cy={y1 + (y2 - y1) * along} r={7} fill={AMBER} stroke="#fff" strokeWidth={3} />;
        });
      })}

      {plan.doors.map((door) => {
        const shape = getDoorShape(door);

        if (!isOpen(door.deviceId)) {
          return (
            <g key={door.deviceId}>
              <line {...lineProps(shape.gap)} stroke="#fff" strokeWidth={WALL_THICKNESS} />
              <line {...lineProps(shape.gap)} stroke={GRAY_6} strokeWidth={7} />
            </g>
          );
        }

        return (
          <g key={door.deviceId}>
            <line {...lineProps(shape.gap)} stroke={RED_TINT} strokeWidth={WALL_THICKNESS} />
            <path d={shape.swingArc} fill="none" stroke={RED} strokeWidth={4} strokeDasharray="10 8" />
            <line {...lineProps(shape.leaf)} stroke={RED} strokeWidth={11} strokeLinecap="round" />
            <circle cx={shape.hinge[0]} cy={shape.hinge[1]} r={9} fill={RED} />
          </g>
        );
      })}

      {plan.rooms.filter((room) => room.roomId !== null).map((room) => (
        <polygon key={room.name} points={points(room.floor)} className={styles.roomTarget} onClick={() => onRoomClick(room)} />
      ))}
    </svg>
  );
}
