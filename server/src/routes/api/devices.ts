import express from 'express';
import { CapabilityInstance, Device, ProviderDevice } from '../../models';
import {
  RestDeviceResponse,
  BrokenDeviceResponse,
  DevicesApiResponse,
  UnplacedCapabilityInstanceApiResponse
} from '../../api/types';
import { mapDeviceToResponse, mapProviderDeviceToResponse } from './device-helpers';
import logger from '../../logger';

const router = express.Router();

function getUnplacedCapabilityInstances(devices: Device[], providerDevices: ProviderDevice[]): UnplacedCapabilityInstanceApiResponse[] {
  const placedCapabilityInstanceIds = new Set(devices.flatMap((device) => (device.capabilityInstances ?? []).map(({ id }) => id)));

  return providerDevices.flatMap((providerDevice) => providerDevice.capabilityInstances!
    .filter(({ id }) => !placedCapabilityInstanceIds.has(id))
    .map(({ id, type, providerInstanceId }) => ({
      capabilityInstanceId: id,
      type,
      providerInstanceId,
      providerInstanceName: providerDevice.getCapabilityInstance(type, providerInstanceId).providerInstanceName,
      providerDevice: mapProviderDeviceToResponse(providerDevice)
    })));
}

router.get<Record<string, never>, DevicesApiResponse>('/', async (req, res) => {
  const [allDevices, allProviderDevices] = await Promise.all([
    Device.findAll(),
    ProviderDevice.findAll({ include: [{ model: CapabilityInstance, as: 'capabilityInstances' }] })
  ]);

  const devices: RestDeviceResponse[] = [];
  const brokenDevices: BrokenDeviceResponse[] = [];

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
    devices,
    brokenDevices,
    unplacedCapabilityInstances: getUnplacedCapabilityInstances(allDevices, allProviderDevices)
  });
});

export default router;
