import React, { useMemo } from 'react';
import { useElementSize } from '@mantine/hooks';
import type { FloorPlan as FloorPlanData, RestDeviceResponse } from '../../api/types';
import FloorPlan from './floor-plan';
import styles from './floor-plan.module.css';

const MAX_WIDTH = 760;

interface FloorPlanSectionProps {
  plans: FloorPlanData[];
  devices: RestDeviceResponse[];
}

export default function FloorPlanSection({ plans, devices }: FloorPlanSectionProps) {
  const { ref, width } = useElementSize();
  const devicesById = useMemo(() => new Map(devices.map((device) => [device.id, device])), [devices]);
  const plan = plans[0];
  const scale = Math.min(width, MAX_WIDTH) / plan.viewBox[2];

  return (
    <section className={styles.section}>
      <div ref={ref} className={styles.plan}>
        {width > 0 && <FloorPlan plan={plan} devicesById={devicesById} scale={scale} />}
      </div>
    </section>
  );
}
