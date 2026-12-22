import express from 'express';
import { Device } from '../../models';
import {
  RestDeviceResponse,
  BrokenDeviceResponse,
  DevicesApiResponse
} from '../../api/types';
import { mapDeviceToResponse, mapProviderDeviceToResponse } from './device-helpers';
import logger from '../../logger';

const router = express.Router();

router.get<Record<string, never>, DevicesApiResponse>('/', async (req, res) => {
  const allDevices = await Device.findAll();
  const devices: RestDeviceResponse[] = [];
  const brokenDevices: BrokenDeviceResponse[] = [];

  await Promise.all(
    allDevices.map((device) => {
      return mapDeviceToResponse(device).then((device) => {
        devices.push(device);
      }).catch((e) => {
        logger.error(e, `Failed to map device with ID ${device.id} (${device.name})`);

        brokenDevices.push({
          id: device.id,
          name: device.name,
          providerDevices: device.getProviderDevices().map(mapProviderDeviceToResponse)
        });
      });
    })
  );

  res.json({ devices, brokenDevices });
});

export default router;
