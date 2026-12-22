import express from 'express';
import { Device } from '../../../models';

const router = express.Router({ mergeParams: true });

router.get<{ id: string; capabilityInstanceId: string }>('/:capabilityInstanceId/snapshot', async (req, res) => {
  const device = await Device.findByIdOrError(Number(req.params.id));
  const camera = device.getCapabilityInstances('CAMERA').find(({ id }) => id === Number(req.params.capabilityInstanceId));

  if (!camera) {
    res.sendStatus(404);
    return;
  }

  res.type('jpeg').end(await camera.getSnapshot());
});

export default router;
