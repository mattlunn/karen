import express from 'express';
import { Device } from '../../../models';
import { LockUpdateRequest, DeviceApiResponse, ApiErrorResponse } from '../../../api/types';
import { mapDeviceToResponse } from '../device-helpers';

const router = express.Router({ mergeParams: true });

router.put<Record<string, never>, DeviceApiResponse | ApiErrorResponse, LockUpdateRequest>('/', async (req, res) => {
  const device = await Device.findById(Number(req.params.id));

  if (!device) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }

  const lock = device.getCapabilityInstance('LOCK');
  if (!lock) {
    res.status(400).json({ error: 'Device does not have lock capability' });
    return;
  }

  const body = req.body;

  if ('isLocked' in body) {
    await lock.setIsLocked(body.isLocked);
  }

  const deviceResponse = await mapDeviceToResponse(device);

  const response: DeviceApiResponse = {
    device: deviceResponse
  };

  res.json(response);
});

export default router;
