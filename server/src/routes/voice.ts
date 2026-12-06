import express from 'express';
import { timingSafeEqual } from 'crypto';
import config from '../config';
import { handleWebhook } from '../services/voice';
import { isSoundName, soundWav } from '../services/voice/sounds';
import type { VoiceWebhookRequest } from '../api/types';

const router = express.Router();

function isAuthorised(header: string | undefined): boolean {
  const expected = Buffer.from(`Bearer ${config.voice.webhook_token}`);
  const actual = Buffer.from(header ?? '');

  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Unauthenticated: the satellites fetch these themselves, and they're only generated tones.
router.get('/sounds/:name.wav', (req, res) => {
  if (!isSoundName(req.params.name)) {
    res.sendStatus(404);

    return;
  }

  res.type('wav').send(soundWav(req.params.name));
});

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
