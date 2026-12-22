import React from 'react';
import { Anchor, Title, Text, Box, Table, Group } from '@mantine/core';
import { useDevices } from '../../hooks/queries/use-devices';
import PageLoader from '../page-loader';
import BinScheduleCalendar from '../bin-schedule-calendar';
import dayjs from '../../dayjs';
import { forDeviceCapabilityInstance } from '../../helpers/device';
import { Link } from 'react-router';

export default function InsightsBins() {
  const { data, isPending } = useDevices();

  if (isPending || !data) {
    return <PageLoader />;
  }

  const bins = forDeviceCapabilityInstance(data.devices, 'BIN_COLLECTION', (device, capability) => ({
    id: device.id,
    name: device.name,
    capability,
  })).sort((a, b) => (a.capability.nextCollection?.date ?? '9999').localeCompare(b.capability.nextCollection?.date ?? '9999'));

  if (bins.length === 0) {
    return (
      <>
        <Title order={2}>Bin Collections</Title>
        <Text mt="md">No bin collection devices configured.</Text>
      </>
    );
  }

  return (
    <>
      <Title order={2}>Bin Collections</Title>

      <Table mt="md">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Name</Table.Th>
            <Table.Th>Next Collection</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {bins.map(({ id, name, capability: cap }) => {
            const next = cap.nextCollection;
            const originalDate = next?.isOverride
              ? cap.overrides.find(o => o.newDate === next.date)!.originalDate
              : null;

            return (
              <Table.Tr key={id}>
                <Table.Td>
                  <Anchor component={Link} to={`/device/${id}`}>{name}</Anchor>
                </Table.Td>
                <Table.Td>
                  <Group gap="xs">
                    {originalDate && (
                      <Text component="span" td="line-through" c="dimmed">
                        {dayjs(originalDate).format('ddd D MMM')}
                      </Text>
                    )}
                    <Text component="span">{next ? dayjs(next.date).format('ddd D MMM') : 'None scheduled'}</Text>
                  </Group>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>

      <Text mt="sm" size="sm" c="dimmed">
        Schedule known until {dayjs(bins[0].capability.until).format('ddd D MMM YYYY')}
      </Text>

      <Box mt="xl">
        <BinScheduleCalendar bins={bins} />
      </Box>
    </>
  );
}
