import 'newrelic';

import logger from './logger';
import express from 'express';
import alexaRoutes from './routes/alexa';
import apiRoutes from './routes/api';
import locationRoutes from './routes/location';
import authenticationRoutes from './routes/authentication';
import synologyRoutes from './routes/synology';
import homeConnectRoutes from './routes/homeconnect';
import tadoRoutes from './routes/tado';
import versionRoutes from './routes/version';
import einkRoutes from './routes/eink';
import kioskRoutes from './routes/kiosk';
import auth from './middleware/auth';
import buildVersion from './middleware/build-version';
import setCron from './helpers/set-cron';
import { Device } from './models';
import config from './config';
import { watchFile } from 'fs';
import { join } from 'path';
import cookieParser from 'cookie-parser';
import { createServer } from 'http';
import compression from 'compression';
import { createBackgroundTransaction } from './helpers/newrelic';
import { deleteUndefinedTimers } from './helpers/durable-timer';
import state from './state';

state.importMissingKeysFrom(join(__dirname, '../config/state.json'));

require('./services/synology');
require('./services/unifi');
require('./services/tplink');
require('./services/tuya');
require('./services/tado');
require('./services/alexa');
require('./services/zwave');
require('./services/pushover');
require('./services/twilio');
require('./services/shelly');
require('./services/sony-bravia');
require('./services/ebusd');
require('./services/homeconnect');
require('./services/vehicle');
require('./services/bins');
require('./services/octopus');
require('./services/energy');
require('./services/eink');

require('./automations');

deleteUndefinedTimers();

const app = express();

const httpServer = createServer(app);

app.set('trust proxy', config.trust_proxy);
app.use(compression());
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.text());
app.use(cookieParser());
app.use(buildVersion);

app.use('/alexa', alexaRoutes);
app.use('/api', auth, apiRoutes);
app.use('/authentication', authenticationRoutes);
app.use('/location', locationRoutes);
app.use('/synology', synologyRoutes);
app.use('/homeconnect', homeConnectRoutes);
app.use('/tado', tadoRoutes);
app.use('/version', versionRoutes);
app.use('/eink', einkRoutes);
app.use('/kiosk/api', kioskRoutes);
app.use('/', express.static(__dirname + '/static'));

app.use((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.sendStatus(404);

    return;
  }

  res.sendFile('index.html', {
    root: __dirname + '/static'
  });
});

httpServer.listen(config.port, () => {
  logger.info(`Listening on ${config.port}`);
});

// Services and automations read config at load time with no teardown path, so a restart (by the
// container's restart policy, or nodemon in dev) is the only way to apply a change.
watchFile(join(__dirname, '../config/app.json'), { interval: 5000 }, () => {
  logger.info('config/app.json changed; exiting to restart and apply new config');
  process.exit(0);
});

setCron(createBackgroundTransaction('device:synchronize', () => Device.synchronize()), '0 0 * * *');
