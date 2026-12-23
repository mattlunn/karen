import Anthropic from '@anthropic-ai/sdk';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { z } from 'zod';
import { timeString } from './schema';
import { Device, Log } from '../models';
import config from '../config';
import dayjs from '../dayjs';
import logger from '../logger';
import scheduleDaily from '../helpers/schedule-daily';
import durableTimer from '../helpers/durable-timer';
import { normalizeTime } from '../helpers/time';
import { joinWithAnd, pluralise } from '../helpers/array';

const CLAUDE_TIMEOUT_MS = 30_000;

let client: Anthropic | undefined;

const fraction = z.number().min(0).max(1);

export const parameters = z.object({
  reminderTime: timeString,
  outCheck: z.object({
    times: z.array(timeString),
    cameraName: z.string(),
    // Fractions of the image's width and height.
    crop: z.object({
      left: fraction,
      top: fraction,
      width: fraction.positive(),
      height: fraction.positive()
    }).refine(({ left, top, width, height }) => left + width <= 1 && top + height <= 1, 'must fit within the image'),
    question: z.string()
  }).optional()
});

type OutCheck = NonNullable<z.infer<typeof parameters>['outCheck']>;

async function cropImage(image: Buffer, area: OutCheck['crop']): Promise<Buffer> {
  const source = await loadImage(image);
  const width = Math.round(source.width * area.width);
  const height = Math.round(source.height * area.height);
  const canvas = createCanvas(width, height);

  canvas.getContext('2d').drawImage(source, source.width * area.left, source.height * area.top, width, height, 0, 0, width, height);

  return canvas.toBuffer('image/jpeg');
}

async function askYesOrNo(image: Buffer, question: string): Promise<boolean> {
  client ??= new Anthropic({ apiKey: config.voice.claude.api_key, timeout: CLAUDE_TIMEOUT_MS });

  const response = await client.messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 2000,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image.toString('base64') } },
        { type: 'text', text: `${question} Reply with only YES or NO.` }
      ]
    }]
  });

  const answer = response.content
    .map((block) => block.type === 'text' ? block.text : '')
    .join('')
    .trim();

  const [, yesOrNo] = /^(yes|no)\b/i.exec(answer) ?? [];

  if (!yesOrNo) {
    throw new Error(`Expected YES or NO about the image, but got "${answer}" (${response.stop_reason})`);
  }

  return yesOrNo.toLowerCase() === 'yes';
}

const outCheckTimer = durableTimer('bin-collection-out-check', async (_time: string, { binNames, outCheck }: { binNames: string[]; outCheck: OutCheck }) => {
  const names = `${joinWithAnd(binNames)} bin${pluralise(binNames)}`;
  const verb = binNames.length === 1 ? 'is' : 'are';
  let message = `🗑️ Couldn't check whether the ${names} ${verb} out - collection tomorrow`;

  try {
    const camera = await Device.findByNameOrError(outCheck.cameraName);
    const image = await cropImage(await camera.getCapabilityInstance('CAMERA').getSnapshot(), outCheck.crop);

    if (await askYesOrNo(image, outCheck.question)) {
      outCheck.times.forEach((time) => outCheckTimer.cancel(time));
      return;
    }

    message = `🗑️ The ${names} ${verb}n't out yet - collection tomorrow`;
  } catch (e) {
    logger.error(e, 'Failed to check whether the bins are out');
  }

  await Log.notify({
    severity: 'notice',
    audience: 'all',
    devices: await Promise.all(binNames.map((name) => Device.findByNameOrError(name))),
    message
  });
});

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

      const binNames = [...collectTomorrow, ...overrideTomorrow].map(bin => bin.name);

      if (outCheck && binNames.length > 0) {
        for (const time of outCheck.times) {
          outCheckTimer.start(time, dayjs.duration(normalizeTime(time).diff(dayjs())), { binNames, outCheck });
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
}
