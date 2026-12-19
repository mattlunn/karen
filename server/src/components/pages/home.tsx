import React from 'react';
import { useMediaQuery } from '@mantine/hooks';
import Security from '../security';
import Groups from '../groups';
import FloorPlanSection from '../floor-plan/floor-plan-section';
import HouseStatus from '../house-status';
import PageLoader from '../page-loader';
import { useDevices } from '../../hooks/queries/use-devices';
import { useCameraDevices } from '../../hooks/queries/use-camera-devices';
import { useFloorPlans } from '../../hooks/queries/use-floor-plans';

export default function Home() {
  const { data, isLoading } = useDevices();
  const { data: floorPlanData, isLoading: isLoadingFloorPlans } = useFloorPlans();
  const { cameras } = useCameraDevices();
  const isDesktop = useMediaQuery('(min-width: 62em)');

  if (isLoading || isLoadingFloorPlans || !data) {
    return <PageLoader />;
  }

  return (
    <>
      {!isDesktop && <HouseStatus />}
      <Security cameras={cameras} />
      {floorPlanData?.floorPlans.length ? (
        <FloorPlanSection plans={floorPlanData.floorPlans} devices={data.devices} />
      ) : (
        <Groups
          rooms={data.rooms}
          devices={data.devices}
          loading={isLoading}
        />
      )}
    </>
  );
}
