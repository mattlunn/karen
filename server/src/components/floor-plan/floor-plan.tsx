import React from 'react';
import type { FloorPlan as FloorPlanData, RestDeviceResponse } from '../../api/types';
import FloorPlanDrawing from './floor-plan-drawing';

interface FloorPlanProps {
  plan: FloorPlanData;
  devicesById: Map<number, RestDeviceResponse>;
  scale: number;
}

export default function FloorPlan({ plan, devicesById, scale }: FloorPlanProps) {
  const [, , width, height] = plan.viewBox;

  return (
    <div style={{ position: 'relative', width: width * scale, height: height * scale }}>
      <FloorPlanDrawing plan={plan} devicesById={devicesById} />
    </div>
  );
}
