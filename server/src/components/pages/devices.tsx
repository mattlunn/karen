import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import { Link } from 'react-router';
import { Alert, Anchor, List, Table, Title } from '@mantine/core';
import PageLoader from '../page-loader';
import { useDevices } from '../../hooks/queries/use-devices';
import dayjs from '../../dayjs';
import { humanDate } from '../../helpers/date';
import IssuesIndicator from '../issues-indicator';
import { getDeviceIcon } from '../capabilities';
import { getHasConnectivityIssues } from '../capabilities/helpers';
import type { BrokenDeviceResponse, ProviderDeviceApiResponse, RestDeviceResponse, UnplacedCapabilityInstanceApiResponse } from '../../api/types';

function formatLastSeen(lastSeen: string): string {
  const date = dayjs(lastSeen);

  return `${date.format('HH:mm')} ${humanDate(date)}`;
}

function Lines({ lines }: { lines: string[] }) {
  return lines.map((line, idx) => (
    <React.Fragment key={idx}>
      {idx > 0 && <br />}
      {line}
    </React.Fragment>
  ));
}

function describeHardware({ manufacturer, model }: ProviderDeviceApiResponse): string {
  return `${manufacturer} ${model}`;
}

function describeProviderId({ provider, providerId }: ProviderDeviceApiResponse): string {
  return `${provider} ${providerId}`;
}

function DevicesTable({ devices }: { devices: RestDeviceResponse[] }) {
  return (
    <Table striped highlightOnHover>
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={1}></Table.Th>
          <Table.Th>Name</Table.Th>
          <Table.Th>Hardware</Table.Th>
          <Table.Th>Last Seen</Table.Th>
          <Table.Th></Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {devices.map((device) => (
          <Table.Tr key={device.id}>
            <Table.Td>
              <Anchor component={Link} to={`/device/${device.id}`}>
                <FontAwesomeIcon icon={getDeviceIcon(device)} />
              </Anchor>
            </Table.Td>
            <Table.Td>
              <Anchor component={Link} to={`/device/${device.id}`}>
                {device.name}
              </Anchor>
            </Table.Td>
            <Table.Td><Lines lines={device.providerDevices.map(describeHardware)} /></Table.Td>
            <Table.Td>{formatLastSeen(device.lastSeen)}</Table.Td>
            <Table.Td><IssuesIndicator device={device} /></Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function BrokenDevicesTable({ devices }: { devices: BrokenDeviceResponse[] }) {
  return (
    <Table striped highlightOnHover>
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={1}></Table.Th>
          <Table.Th>Name</Table.Th>
          <Table.Th>Hardware</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {devices.map((device) => (
          <Table.Tr key={device.id}>
            <Table.Td>{device.id}</Table.Td>
            <Table.Td>
              <Anchor component={Link} to={`/device/${device.id}`}>
                {device.name}
              </Anchor>
            </Table.Td>
            <Table.Td><Lines lines={device.providerDevices.map(describeProviderId)} /></Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function UnplacedCapabilityInstancesTable({ capabilityInstances }: { capabilityInstances: UnplacedCapabilityInstanceApiResponse[] }) {
  return (
    <Table striped highlightOnHover>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Capability</Table.Th>
          <Table.Th>Hardware</Table.Th>
          <Table.Th>Provider</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {capabilityInstances.map((capabilityInstance) => (
          <Table.Tr key={capabilityInstance.capabilityInstanceId}>
            <Table.Td>{[capabilityInstance.type, capabilityInstance.providerInstanceName ?? capabilityInstance.providerInstanceId].filter(Boolean).join(' · ')}</Table.Td>
            <Table.Td>{describeHardware(capabilityInstance.providerDevice)}</Table.Td>
            <Table.Td>{describeProviderId(capabilityInstance.providerDevice)}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

export default function Devices() {
  const { data, isPending } = useDevices();

  if (isPending || !data) {
    return <PageLoader />;
  }

  const { brokenDevices, unplacedCapabilityInstances } = data;
  const { active, old } = data.devices
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .reduce<{ active: RestDeviceResponse[]; old: RestDeviceResponse[] }>((acc, device) => {
      acc[getHasConnectivityIssues(device) ? 'old' : 'active'].push(device);

      return acc;
    }, { active: [], old: [] });

  return (
    <>
      <Title order={2}>Devices</Title>

      {old.length > 0 ? (
        <Alert
          variant="light"
          color="orange"
          icon={<FontAwesomeIcon icon={faExclamationTriangle} />}
          mt="md"
          mb="md"
        >
          {`${old.length} device(s) are offline:`}
          <List size="sm" mt="xs">
            {old.map((device) => (
              <List.Item key={device.id}>{device.name}</List.Item>
            ))}
          </List>
        </Alert>
      ) : null}

      <DevicesTable devices={active} />

      {old.length > 0 ? (
        <>
          <Title id="offline-devices" order={3} mt="md">Offline Devices</Title>
          <DevicesTable devices={old} />
        </>
      ) : null}

      {brokenDevices.length > 0 ? (
        <>
          <Title order={3} mt="lg">Broken Devices</Title>
          <Alert
            variant="light"
            color="red"
            icon={<FontAwesomeIcon icon={faExclamationTriangle} />}
            mt="md"
            mb="md"
          >
            {`${brokenDevices.length} device(s) cannot be shown due to errors mapping their capabilities`}
          </Alert>
          <BrokenDevicesTable devices={brokenDevices} />
        </>
      ) : null}

      {unplacedCapabilityInstances.length > 0 ? (
        <>
          <Title order={3} mt="lg">Unplaced Capabilities</Title>
          <Alert
            variant="light"
            color="orange"
            icon={<FontAwesomeIcon icon={faExclamationTriangle} />}
            mt="md"
            mb="md"
          >
            {`${unplacedCapabilityInstances.length} capability instances aren't shown on any device`}
          </Alert>
          <UnplacedCapabilityInstancesTable capabilityInstances={unplacedCapabilityInstances} />
        </>
      ) : null}
    </>
  );
}
