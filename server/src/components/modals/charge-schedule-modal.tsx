import React, { useState } from 'react';
import { Box, Button, Group, Slider, Text, Title } from '@mantine/core';
import { useDeviceUpdate } from '../../hooks/mutations/use-device-mutations';
import { updateVehicle } from '../../helpers/device-updates';
import { formatValueOrUnknown as v } from '../../helpers/format';
import type { RestDeviceResponse, CapabilityInstanceApiResponse, VehicleUpdateRequest } from '../../api/types';
import dayjs, { Dayjs } from '../../dayjs';
import DateTimeSelect from '../date-time-select';

type ElectricVehicleInstance = Extract<CapabilityInstanceApiResponse, { type: 'ELECTRIC_VEHICLE' }>;

interface ChargeScheduleModalProps {
  device: RestDeviceResponse;
  capability: ElectricVehicleInstance;
  closeModal: () => void;
}

export default function ChargeScheduleModal({ device, capability, closeModal }: ChargeScheduleModalProps) {
  const [targetPercentage, setTargetPercentage] = useState<number>(100);
  const [targetTime, setTargetTime] = useState<Dayjs>(dayjs().add(1, 'day').hour(7).minute(0).second(0));
  const { mutate, isPending } = useDeviceUpdate((data: VehicleUpdateRequest) => updateVehicle(device.id, data));

  const handleSubmit = () => {
    mutate({
      manualChargeSchedule: {
        targetPercentage,
        targetTime: targetTime.toISOString()
      }
    }, {
      onSuccess: () => closeModal()
    });
  };

  return (
    <>
      <Title order={3} mb="md">Schedule Charge for {device.name}</Title>

      <Text mb="sm">Current Charge: <strong>{v(capability.chargePercentage.value, (charge) => `${charge.toFixed(0)}%`)}</strong></Text>

      <Box my="xl">
        <Text size="sm" fw={500} mb="xs">Target Charge Percentage</Text>
        <Slider
          value={targetPercentage}
          onChange={setTargetPercentage}
          min={20}
          max={100}
          step={5}
          marks={[
            { value: 20, label: '20%' },
            { value: 30, label: '30%' },
            { value: 40, label: '40%' },
            { value: 50, label: '50%' },
            { value: 60, label: '60%' },
            { value: 70, label: '70%' },
            { value: 80, label: '80%' },
            { value: 90, label: '90%' },
            { value: 100, label: '100%' },
          ]}
          label={(value) => `${value}%`}
        />
      </Box>

      <Text ta="center" size="xl" fw={700} mt="md" mb="xl">
        {targetPercentage}%
      </Text>

      <Box my="xl">
        <Text size="sm" fw={500} mb="xs">Target Time</Text>
        <DateTimeSelect value={targetTime} onChange={setTargetTime} minDate={dayjs()} />
      </Box>

      <Group justify="flex-end" mt="xl">
        <Button variant="default" onClick={closeModal}>Cancel</Button>
        <Button loading={isPending} onClick={handleSubmit}>Schedule</Button>
      </Group>
    </>
  );
}
