import express from 'express';
import { Device } from '../../../models';
import { LightUpdateRequest, DeviceApiResponse, ApiErrorResponse } from '../../../api/types';
import { mapDeviceToResponse } from '../device-helpers';

const router = express.Router({ mergeParams: true });

router.put<Record<string, never>, DeviceApiResponse | ApiErrorResponse, LightUpdateRequest>('/', async (req, res) => {
  const device = await Device.findById(Number(req.params.id));

  if (!device) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }

  const light = device.getCapabilityInstance('LIGHT');
  if (!light) {
    res.status(400).json({ error: 'Device does not have light capability' });
    return;
  }

  const body = req.body;

  if ('brightness' in body && body.brightness !== undefined) {
    await light.setBrightness(body.brightness);
  } else if ('isOn' in body && body.isOn !== undefined) {
    await light.setIsOn(body.isOn);
  }

  const deviceResponse = await mapDeviceToResponse(device);

  const response: DeviceApiResponse = {
    device: deviceResponse
  };

  res.json(response);
});

export default router;
