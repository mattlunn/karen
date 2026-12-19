import React, { useMemo } from 'react';
import { useElementSize, useMediaQuery } from '@mantine/hooks';
import type { FloorPlan as FloorPlanData, RestDeviceResponse } from '../../api/types';
import FloorPlan from './floor-plan';
import PhoneScroller, { toProblemPixels } from './phone-scroller';
import { getOpenDoorPoints } from './helpers';
import styles from './floor-plan.module.css';

const MAX_WIDTH = 760;
const PHONE_SCALE = 0.318;

interface FloorPlanSectionProps {
  plans: FloorPlanData[];
  devices: RestDeviceResponse[];
}

export default function FloorPlanSection({ plans, devices }: FloorPlanSectionProps) {
  const { ref, width } = useElementSize();
  const isPhone = useMediaQuery('(max-width: 48em)');
  const devicesById = useMemo(() => new Map(devices.map((device) => [device.id, device])), [devices]);
  const plan = plans[0];
  const scale = Math.min(width, MAX_WIDTH) / plan.viewBox[2];

  if (isPhone) {
    return (
      <section className={styles.section}>
        <PhoneScroller
          contentWidth={plan.viewBox[2] * PHONE_SCALE}
          problems={toProblemPixels(getOpenDoorPoints(plan, devicesById), plan.viewBox, PHONE_SCALE)}
        >
          <FloorPlan plan={plan} devicesById={devicesById} scale={PHONE_SCALE} />
        </PhoneScroller>
      </section>
    );
  }

  return (
    <section className={styles.section}>
      <div ref={ref} className={styles.plan}>
        {width > 0 && <FloorPlan plan={plan} devicesById={devicesById} scale={scale} />}
      </div>
    </section>
  );
}
