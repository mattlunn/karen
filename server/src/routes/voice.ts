import express from 'express';
import { timingSafeEqual } from 'crypto';
import config from '../config';
import { handleWebhook } from '../services/voice';
import type { VoiceWebhookRequest } from '../api/types';

const router = express.Router();

function isAuthorised(header: string | undefined): boolean {
  const expected = Buffer.from(`Bearer ${config.voice.webhook_token}`);
  const actual = Buffer.from(header ?? '');

  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

router.use((req, res, next) => {
  if (!isAuthorised(req.get('Authorization'))) {
    res.sendStatus(401);

    return;
  }

  next();
});

router.post('/webhook', async (req, res) => {
  const response = await handleWebhook(req.body as VoiceWebhookRequest);

  if (response === null) {
    res.sendStatus(204);

    return;
  }

  res.json(response);
});

export default router;
