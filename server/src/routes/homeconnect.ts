import express from 'express';
import { randomBytes } from 'crypto';
import config from '../config';
import auth from '../middleware/auth';
import { exchangeAuthorizationCode } from '../services/homeconnect/lib/auth';

const router = express.Router();

let pendingState: string | null = null;

router.get('/authorize', auth, (req, res) => {
  pendingState = randomBytes(32).toString('hex');

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.homeconnect.client_id,
    state: pendingState
  });

  res.redirect(`https://api.home-connect.com/security/oauth/authorize?${params}`);
});

// The login cookie is SameSite=Strict, so it isn't sent on Home Connect's redirect back here; the state check stands in for it.
router.get('/callback', async (req, res) => {
  if (pendingState === null || req.query.state !== pendingState || typeof req.query.code !== 'string') {
    res.sendStatus(400);

    return;
  }

  pendingState = null;

  await exchangeAuthorizationCode(req.query.code);

  res.send('Home Connect authorised. You can close this tab.');
});

export default router;
