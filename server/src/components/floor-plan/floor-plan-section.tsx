import React, { useMemo, useState } from 'react';
import { SegmentedControl } from '@mantine/core';
import { useElementSize, useMediaQuery } from '@mantine/hooks';
import type { FloorPlan as FloorPlanData, FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import FloorPlan from './floor-plan';
import RoomModal from './room-modal';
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
  const [planName, setPlanName] = useState(plans[0].name);
  const [openRoom, setOpenRoom] = useState<FloorPlanRoom | null>(null);
  const devicesById = useMemo(() => new Map(devices.map((device) => [device.id, device])), [devices]);
  const plan = plans.find((candidate) => candidate.name === planName) ?? plans[0];
  const scale = Math.min(width, MAX_WIDTH) / plan.viewBox[2];
  const floorSwitch = plans.length > 1 && (
    <SegmentedControl size="xs" value={plan.name} onChange={setPlanName} data={plans.map((candidate) => candidate.name)} />
  );

  const roomModal = <RoomModal room={openRoom} devices={devices} devicesById={devicesById} isPhone={isPhone} onClose={() => setOpenRoom(null)} />;

  if (isPhone) {
    return (
      <section className={styles.section}>
        <PhoneScroller
          key={plan.name}
          toolbar={floorSwitch}
          contentWidth={plan.viewBox[2] * PHONE_SCALE}
          problems={toProblemPixels(getOpenDoorPoints(plan, devicesById), plan.viewBox, PHONE_SCALE)}
        >
          <FloorPlan plan={plan} devicesById={devicesById} scale={PHONE_SCALE} onRoomClick={setOpenRoom} />
        </PhoneScroller>
        {roomModal}
      </section>
    );
  }

  return (
    <section className={styles.section}>
      <div ref={ref} className={styles.plan}>
        {floorSwitch && <div className={styles.toolbar}>{floorSwitch}</div>}
        {width > 0 && <FloorPlan plan={plan} devicesById={devicesById} scale={scale} onRoomClick={setOpenRoom} />}
      </div>
      {roomModal}
    </section>
  );
}
