import express from 'express';
import { CapabilityInstance, Device, ProviderDevice, Room } from '../../models';
import {
  RestDeviceResponse,
  BrokenDeviceResponse,
  HomeRoom,
  DevicesApiResponse,
  UnplacedCapabilityInstanceApiResponse
} from '../../api/types';
import { mapDeviceToResponse, mapProviderDeviceToResponse } from './device-helpers';
import logger from '../../logger';

const router = express.Router();

function getUnplacedCapabilityInstances(devices: Device[], providerDevices: ProviderDevice[]): UnplacedCapabilityInstanceApiResponse[] {
  const placedCapabilityInstanceIds = new Set(devices.flatMap((device) => (device.capabilityInstances ?? []).map(({ id }) => id)));

  return providerDevices.filter(({ provider }) => ProviderDevice.isProviderRegistered(provider)).flatMap((providerDevice) => {
    try {
      return (providerDevice.capabilityInstances ?? [])
        .filter(({ id, type, providerInstanceId }) => !placedCapabilityInstanceIds.has(id) && providerDevice.declaresCapabilityInstance(type, providerInstanceId))
        .map(({ id, type, providerInstanceId }) => ({
          capabilityInstanceId: id,
          type,
          providerInstanceId,
          providerInstanceName: providerDevice.getCapabilityInstance(type, providerInstanceId).providerInstanceName,
          providerDevice: mapProviderDeviceToResponse(providerDevice)
        }));
    } catch (e) {
      logger.error(e, `Failed to list the capabilities of ${providerDevice.provider} ${providerDevice.providerId}`);

      return [];
    }
  });
}

router.get<Record<string, never>, DevicesApiResponse>('/', async (req, res) => {
  const [allDevices, allRooms, allProviderDevices] = await Promise.all([
    Device.findAll(),
    Room.findAll(),
    ProviderDevice.findAll({ include: [{ model: CapabilityInstance, as: 'capabilityInstances' }] })
  ]);

  const devices: RestDeviceResponse[] = [];
  const brokenDevices: BrokenDeviceResponse[] = [];
  const rooms: HomeRoom[] = allRooms
    .sort((a, b) => (a.displayWeight ?? 0) - (b.displayWeight ?? 0))
    .map(room => ({
      id: room.id as number,
      name: room.name,
      displayIconName: room.displayIconName,
      displayWeight: room.displayWeight
    }));

  await Promise.all(
    allDevices.map((device) => {
      return mapDeviceToResponse(device).then((device) => {
        devices.push(device);
      }).catch((e) => {
        const providerDevices = new Map((device.capabilityInstances ?? []).flatMap(({ providerDevice }) => providerDevice ? [[providerDevice.id, providerDevice]] : []));

        logger.error(e, `Failed to map device with ID ${device.id} (${device.name})`);

        brokenDevices.push({
          id: device.id,
          name: device.name,
          providerDevices: [...providerDevices.values()].map(mapProviderDeviceToResponse)
        });
      });
    })
  );

  res.json({
    rooms,
    devices,
    brokenDevices,
    unplacedCapabilityInstances: getUnplacedCapabilityInstances(allDevices, allProviderDevices)
  });
});

export default router;
