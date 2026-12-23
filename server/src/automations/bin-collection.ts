import { z } from 'zod';
import { timeString } from './schema';
import { Device, Log } from '../models';
import config from '../config';
import dayjs from '../dayjs';
import logger from '../logger';
import scheduleDaily from '../helpers/schedule-daily';
import { createBackgroundTransaction } from '../helpers/newrelic';
import { joinWithAnd, pluralise } from '../helpers/array';
import { askYesOrNo, cropImage } from '../services/bins/detection';

const fraction = z.number().min(0).max(1);

export const parameters = z.object({
  reminderTime: timeString,
  outCheck: z.object({
    times: z.array(timeString),
    cameraName: z.string(),
    crop: z.object({
      left: fraction,
      top: fraction,
      width: fraction.positive(),
      height: fraction.positive()
    }).refine(({ left, top, width, height }) => left + width <= 1 && top + height <= 1, 'must fit within the image'),
    question: z.string()
  }).optional()
});

function scheduleOutChecks({ times, cameraName, crop, question }: NonNullable<z.infer<typeof parameters>['outCheck']>) {
  let lastCollectionSeenOut: string | null = null;

  const remindUnlessOut = createBackgroundTransaction('automations:bin-collection:out-check', async () => {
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

    try {
      const camera = await Device.findByNameOrError(cameraName);
      const image = await cropImage(await camera.getCapabilityInstance('CAMERA').getSnapshot(), crop);

      if (await askYesOrNo(image, question)) {
        lastCollectionSeenOut = collection;
        logger.info({ collection }, 'Bins are out');
        return;
      }

      message = `🗑️ The ${names} ${verb}n't out yet - collection tomorrow`;
    } catch (e) {
      logger.error(e, 'Failed to check whether the bins are out');
    }

    await Log.notify({ severity: 'notice', audience: 'all', devices: bins, message });
  });

  for (const time of times) {
    scheduleDaily(remindUnlessOut, time);
  }
}

export default function ({ reminderTime, outCheck }: z.infer<typeof parameters>) {
  scheduleDaily(async () => {
    try {
      const devices = await Device.findByCapabilityType('BIN_COLLECTION');
      const tomorrow = dayjs().add(1, 'day');
      const tomorrowStr = tomorrow.format('YYYY-MM-DD');

      const overrideFromTomorrow = config.bins.overrides.find(o => o.originalDate === tomorrowStr);
      const overrideToTomorrow = config.bins.overrides.find(o => o.newDate === tomorrowStr);

      const collectTomorrow: Device[] = [];
      const movedFromTomorrow: Device[] = [];
      const overrideTomorrow: Device[] = [];
      const names = (bins: Device[]) => joinWithAnd(bins.map(bin => bin.name));

      for (const device of devices) {
        const cap = device.getCapabilityInstance('BIN_COLLECTION');
        const next = cap.getNextCollectionDate();

        if (next && dayjs(next.date).isSame(tomorrow, 'day')) {
          if (next.isOverride) {
            overrideTomorrow.push(device);
          } else {
            collectTomorrow.push(device);
          }
        }

        if (overrideFromTomorrow && cap.getOverrideForOriginalDate(tomorrow.toDate())) {
          movedFromTomorrow.push(device);
        }
      }

      if (collectTomorrow.length > 0) {
        await Log.notify({
          severity: 'notice',
          audience: 'all',
          devices: collectTomorrow,
          message: `🗑️ Put out the ${names(collectTomorrow)} bin${pluralise(collectTomorrow)} - collection tomorrow (${tomorrow.format('ddd D MMM')})`,
        });
      }

      if (overrideTomorrow.length > 0) {
        const movedFrom = overrideToTomorrow
          ? `, moved from ${dayjs(overrideToTomorrow.originalDate).format('ddd D MMM')}`
          : '';
        await Log.notify({
          severity: 'notice',
          audience: 'all',
          devices: overrideTomorrow,
          message: `🗑️ Put out the ${names(overrideTomorrow)} bin${pluralise(overrideTomorrow)} - collection tomorrow (${tomorrow.format('ddd D MMM')}${movedFrom})`,
        });
      }

      if (movedFromTomorrow.length > 0) {
        const newDate = dayjs(overrideFromTomorrow!.newDate);
        await Log.notify({
          severity: 'notice',
          audience: 'all',
          devices: movedFromTomorrow,
          message: `🗑️ ${names(movedFromTomorrow)} bin collection moved to ${newDate.format('ddd D MMM')}`,
        });
      }
    } catch (e) {
      logger.error(e, 'Failed to send bin collection reminders');
    }
  }, reminderTime);

  if (outCheck) {
    scheduleOutChecks(outCheck);
  }
}
