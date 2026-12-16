import React, { useState } from 'react';
import { Box, Button, Group, Slider, Text, Title } from '@mantine/core';
import { useThermostatMutation } from '../../hooks/mutations/use-device-mutations';
import { formatValueOrUnknown as v } from '../../helpers/format';
import type { RestDeviceResponse, CapabilityInstanceApiResponse } from '../../api/types';

type ThermostatInstance = Extract<CapabilityInstanceApiResponse, { type: 'THERMOSTAT' }>;

interface ThermostatModalProps {
  device: RestDeviceResponse;
  capability: ThermostatInstance;
  closeModal: () => void;
}

export default function ThermostatModal({ device, capability, closeModal }: ThermostatModalProps) {
  const temperatureSensor = device.capabilityInstances.find((c) => c.type === 'TEMPERATURE_SENSOR');
  const [targetTemperature, setTargetTemperature] = useState<number>(capability.targetTemperature.value ?? 18);
  const { mutate: updateThermostat, isPending } = useThermostatMutation(device.id);

  const handleSubmit = () => {
    updateThermostat({ targetTemperature }, {
      onSuccess: () => closeModal()
    });
  };

  return (
    <>
      <Title order={3} mb="md">Set Temperature for {device.name}</Title>

      <Text>Current Temperature: <strong>{v(temperatureSensor?.currentTemperature.value ?? null, (temp) => `${temp.toFixed(1)}°`)}</strong></Text>
      <Text mb="sm">Current Target: <strong>{v(capability.targetTemperature.value, (temp) => `${temp.toFixed(1)}°`)}</strong></Text>

      <Box my="xl">
        <Slider
          value={targetTemperature}
          onChange={setTargetTemperature}
          min={0}
          max={25}
          step={0.5}
          marks={[
            { value: 0, label: 'Off' },
            { value: 5, label: '5°' },
            { value: 10, label: '10°' },
            { value: 15, label: '15°' },
            { value: 20, label: '20°' },
            { value: 25, label: '25°' },
          ]}
          label={(value) => `${value.toFixed(1)}°`}
        />
      </Box>
      <Text ta="center" size="xl" fw={700} mt="xl">
        {targetTemperature.toFixed(1)}°
      </Text>

      <Group justify="flex-end" mt="xl">
        <Button variant="default" onClick={closeModal}>Cancel</Button>
        <Button loading={isPending} onClick={handleSubmit}>Ok</Button>
      </Group>
    </>
  );
}
