import { z } from 'zod';
import { timeString } from './schema';
import { Device, Log } from '../models';
import dayjs from '../dayjs';
import logger from '../logger';
import scheduleDaily from '../helpers/schedule-daily';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { joinWithAnd, pluralise } from '../helpers/array';
import { askYesOrNo, cropImage } from '../services/bins/detection';

const fraction = z.number().min(0).max(1);

export const parameters = z.object({
  cameraName: z.string(),
  crop: z.object({
    left: fraction,
    top: fraction,
    width: fraction.positive(),
    height: fraction.positive()
  }).refine(({ left, top, width, height }) => left + width <= 1 && top + height <= 1, 'must fit within the image'),
  question: z.string(),
  checkTimes: z.array(timeString)
});

export default function ({ cameraName, crop, question, checkTimes }: z.infer<typeof parameters>) {
  let lastCollectionSeenOut: string | null = null;

  const remindUnlessOut = createBackgroundTransaction('automations:bins-out-check', async () => {
    const tomorrow = dayjs().add(1, 'day');
    const collection = tomorrow.format('YYYY-MM-DD');

    if (lastCollectionSeenOut === collection) {
      return;
    }

    const bins = (await Device.findByCapabilityType('BIN_COLLECTION')).filter((device) => {
      const next = device.getCapabilityInstance('BIN_COLLECTION').getNextCollectionDate(tomorrow.toDate());

      return next !== null && dayjs(next.date).isSame(tomorrow, 'day');
    });

    if (bins.length === 0) {
      return;
    }

    const names = `${joinWithAnd(bins.map((bin) => bin.name))} bin${pluralise(bins)}`;
    const verb = bins.length === 1 ? 'is' : 'are';
    let message = `🗑️ Couldn't check whether the ${names} ${verb} out - collection tomorrow`;
    let image: Buffer | undefined;

    try {
      const camera = await Device.findByNameOrError(cameraName);

      image = await cropImage(await camera.getCapabilityInstance('CAMERA').getSnapshot(), crop);

      if (await askYesOrNo(image, question)) {
        lastCollectionSeenOut = collection;
        logger.info({ collection }, 'Bins are out');
        return;
      }

      message = `🗑️ The ${names} ${verb}n't out yet - collection tomorrow`;
    } catch (e) {
      logger.error(e, 'Failed to check whether the bins are out');
    }

    await Log.notify({ severity: 'notice', audience: 'all', devices: bins, message, image });
  });

  for (const time of checkTimes) {
    scheduleDaily(remindUnlessOut, time);
  }
}
