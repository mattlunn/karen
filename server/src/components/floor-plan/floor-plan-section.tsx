import React, { useMemo, useState } from 'react';
import classNames from 'classnames';
import { SegmentedControl } from '@mantine/core';
import { useElementSize, useMediaQuery } from '@mantine/hooks';
import type { FloorPlan as FloorPlanData, FloorPlanRoom, RestDeviceResponse } from '../../api/types';
import FloorPlan from './floor-plan';
import RoomModal from './room-modal';
import PhoneScroller, { toProblemPixels } from './phone-scroller';
import { getOpenDoorPoints } from './helpers';
import styles from './floor-plan.module.css';

const FLOOR_SPACING = 40;
const PHONE_SCALE = 0.318;

interface FloorPlanSectionProps {
  plans: FloorPlanData[];
  devices: RestDeviceResponse[];
}

export default function FloorPlanSection({ plans, devices }: FloorPlanSectionProps) {
  const { ref, width } = useElementSize();
  const isPhone = useMediaQuery('(max-width: 48em)');
  const isSideBySide = useMediaQuery('(min-width: 88em)');
  const [planName, setPlanName] = useState(plans[0].name);
  const [openRoom, setOpenRoom] = useState<FloorPlanRoom | null>(null);
  const devicesById = useMemo(() => new Map(devices.map((device) => [device.id, device])), [devices]);
  const plan = plans.find((candidate) => candidate.name === planName) ?? plans[0];
  const floorSwitch = plans.length > 1 && (
    <SegmentedControl value={plan.name} onChange={setPlanName} data={plans.map((candidate) => candidate.name)} />
  );

  const roomModal = <RoomModal room={openRoom} devices={devices} devicesById={devicesById} onClose={() => setOpenRoom(null)} />;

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

  const scale = isSideBySide
    ? (width - FLOOR_SPACING * (plans.length - 1)) / plans.reduce((total, candidate) => total + candidate.viewBox[2], 0)
    : width / Math.max(...plans.map((candidate) => candidate.viewBox[2]));
  const topY = Math.min(...plans.map((candidate) => candidate.viewBox[1]));

  return (
    <section className={styles.section}>
      <div ref={ref} className={classNames(styles.floors, { [styles.sideBySide]: isSideBySide })} style={{ gap: FLOOR_SPACING }}>
        {width > 0 && plans.map((candidate) => (
          <div key={candidate.name}>
            <div className={styles.floorName}>{candidate.name}</div>
            <div style={{ paddingTop: isSideBySide ? (candidate.viewBox[1] - topY) * scale : 0 }}>
              <FloorPlan plan={candidate} devicesById={devicesById} scale={scale} onRoomClick={setOpenRoom} />
            </div>
          </div>
        ))}
      </div>
      {roomModal}
    </section>
  );
}
