import dayjs, { Dayjs } from '../../dayjs';
import config from '../../config';
import logger from '../../logger';
import { ProviderDevice, Event, BooleanEvent, Recording, Stay, Log, Op } from '../../models';
import s3 from '../s3';
import makeSynologyRequest from './instance';
import { v4 as uuidv4 } from 'uuid';
import sleep from '../../helpers/sleep';
import { enqueueWorkItem } from '../../queue';
import { createBackgroundTransaction } from '../../helpers/newrelic';
import setCron from '../../helpers/set-cron';
import durableTimer from '../../helpers/durable-timer';
import state from '../../state';

// Surveillance Station camera status: 1 = Normal/Connected. Anything else (Disconnected, Disabled,
// Migrating, etc.) means the camera isn't actively reachable.
const SYNOLOGY_CAMERA_STATUS_NORMAL = 1;

const RANGE_EXPORT_FAILED_ERROR_CODE = 550;
const RANGE_EXPORT_MAX_ATTEMPTS = 5;

type SynologyCamera = { id: number; status: number; enabled: boolean; vendor: string; model: string; newName: string };

// Have a map of camera ids -> timeouts which make the last motion as ended.
// when receiving new motion, clear that timeout, and set a new one.

// On receiving motion, try find active camera event via DB query. If one exists,
// then restart timeout. If one doesn't exist, create one.

// Download footage from start -> end, +- 5 seconds.

async function extendOrCreateMotionEvent(providerDevice: ProviderDevice, now: Dayjs): Promise<BooleanEvent> {
  const motion = providerDevice.getCapabilityInstance('MOTION_SENSOR');
  const latestMotionEvent = await motion.getHasMotionEvent();
  const activeCameraEvent = latestMotionEvent && !latestMotionEvent.end ? latestMotionEvent : null;

  if (activeCameraEvent) {
    const cutoffForExtension = dayjs(now).subtract(config.synology.maximum_length_of_event_in_seconds, 's');
    const canExtendActiveCameraEvent = cutoffForExtension.isBefore(activeCameraEvent.start);

    if (canExtendActiveCameraEvent) {
      // setBooleanProperty's same-value handling just bumps lastReported rather than writing a
      // new row, so there's nothing new to return - the active event is still this one.
      await motion.setHasMotionState(true, now.toDate());

      return activeCameraEvent;
    }

    // Close out the event that's grown too long - the setHasMotionState(true, ...) call
    // below will then open a fresh one, rather than extending this one further.
    await motion.setHasMotionState(false, now.toDate());
  }

  return (await motion.setHasMotionState(true, now.toDate()))!;
}

// RangeExport pads the MP4 to a multiple of 8 MiB with junk after its last box.
function trimRangeExportPadding(video: Buffer): Buffer {
  let end = 0;

  while (end + 8 <= video.length) {
    const boxSize = video.readUInt32BE(end);

    if (boxSize < 8 || end + boxSize > video.length) {
      break;
    }

    end += boxSize;
  }

  return video.subarray(0, end);
}

// Surveillance Station intermittently fails to start an export of recent footage, and succeeds when asked again.
async function startRangeExport(params: { camId: string; fromTime: number; toTime: number; fileName: string }): Promise<{ dlid: number }> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await makeSynologyRequest('SYNO.SurveillanceStation.Recording', 'RangeExport', params);
    } catch (e) {
      if ((e as { code?: number }).code !== RANGE_EXPORT_FAILED_ERROR_CODE || attempt === RANGE_EXPORT_MAX_ATTEMPTS) {
        throw e;
      }

      logger.warn(`Synology: export of camera ${params.camId} failed to start (attempt ${attempt} of ${RANGE_EXPORT_MAX_ATTEMPTS}); retrying`);
      await sleep(3000);
    }
  }
}

async function captureRecording(eventId: number, providerId: string, startOfRecording: Dayjs, endOfRecording: Dayjs) {
  const recordingToSave = await Recording.findByEventId(eventId) || Recording.build({
    eventId,
    start: startOfRecording.toDate(),
    recording: uuidv4()
  });

  // Give Surveillance Station time to write the end of the footage.
  await sleep(endOfRecording.add(2, 's').toDate());

  const { dlid } = await startRangeExport({
    camId: providerId,
    fromTime: dayjs(recordingToSave.start).unix(),
    toTime: endOfRecording.unix(),
    fileName: recordingToSave.recording
  });

  let attemptsRemaining = 60;

  while ((await makeSynologyRequest('SYNO.SurveillanceStation.Recording', 'GetRangeExportProgress', { dlid })).progress < 100) {
    if (--attemptsRemaining === 0) {
      throw new Error(`Synology export ${dlid} of camera ${providerId} did not finish`);
    }

    await sleep(1000);
  }

  const video = trimRangeExportPadding(await makeSynologyRequest('SYNO.SurveillanceStation.Recording', 'OnRangeExportDone', {
    dlid,
    fileName: recordingToSave.recording
  }, false));

  if (video.length === 0) {
    throw new Error(`Synology export ${dlid} of camera ${providerId} returned no video`);
  }

  await s3.store(recordingToSave.recording, video, 'video/mp4');

  recordingToSave.size = video.length;
  recordingToSave.end = endOfRecording.toDate();

  await recordingToSave.save();
}

function latestMotionKey(cameraId: string): string {
  return `synology.latest-motion.${cameraId}`;
}

type MotionEnd = { cameraId: string; startOfDetectedMotion: string; eventId: number; eventStart: string };

const motionEndTimer = durableTimer('synology-motion-end', async (_key: string, { cameraId, startOfDetectedMotion, eventId, eventStart }: MotionEnd) => {
  const now = new Date();

  if (state.get<string>(latestMotionKey(cameraId)) === startOfDetectedMotion) {
    const providerDevice = await ProviderDevice.findByProviderIdOrError('synology', cameraId);

    await providerDevice.getCapabilityInstance('MOTION_SENSOR').setHasMotionState(false, now);
  }

  enqueueWorkItem(() => captureRecording(eventId, cameraId, dayjs(eventStart).subtract(2, 's'), dayjs(now).add(2, 's'))).catch((e) => {
    logger.error(e, `Synology: failed to capture recording for event ${eventId}`);
  });
});

export async function onMotionDetected(cameraId: string, startOfDetectedMotion: Dayjs) {
  const providerDevice = await ProviderDevice.findByProviderIdOrError('synology', cameraId);
  const event = await extendOrCreateMotionEvent(providerDevice, startOfDetectedMotion);
  const motionEnd: MotionEnd = {
    cameraId,
    startOfDetectedMotion: startOfDetectedMotion.toISOString(),
    eventId: event.id,
    eventStart: event.start.toISOString()
  };

  state.set(latestMotionKey(cameraId), motionEnd.startOfDetectedMotion);
  motionEndTimer.start(`${cameraId}-${startOfDetectedMotion.valueOf()}`, dayjs.duration(config.synology.length_of_motion_event_in_seconds, 'second'), motionEnd);
}

export async function onDoorbellRing(cameraId: string) {
  const now = new Date();
  const providerDevice = await ProviderDevice.findByProviderIdOrError('synology', cameraId);
  const event = await providerDevice.getCapabilityInstance('DOORBELL').setRingState(true, now);
  const image = await providerDevice.getCapabilityInstance('CAMERA').getSnapshot();

  await Log.notify({
    severity: 'notice',
    audience: 'all',
    devices: [await providerDevice.getDevice()],
    message: 'Someone is at the door',
    image,
    sound: 'doorbell'
  });

  await s3.store(event!.id.toString(), image, 'image/jpeg');
}

setCron(createBackgroundTransaction('synology:clear-old-recordings', async () => {
  if (typeof config.days_to_keep_recordings_while_home === 'number') {
    const cutoffForUnarmedRecordings = dayjs().subtract(config.days_to_keep_recordings_while_home, 'days');
    const recordings = await Recording.findAll({
      where: {
        start: {
          [Op.lt]: cutoffForUnarmedRecordings.toDate()
        }
      },
      include: [Event]
    });

    for (const recording of recordings) {
      const isHome = await Stay.checkIfSomeoneHomeAt(recording.event.start);

      if (isHome) {
        await s3.remove(recording.recording);
        await recording.destroy();
      }
    }

    logger.info('Old recordings removed. See you again tomorrow...');
  }
}), '0 0 * * *');


async function updateCamerasConnectivity(cameras: SynologyCamera[]) {
  const providerDevices = await ProviderDevice.findByProvider('synology');

  await Promise.all(providerDevices.map(async providerDevice => {
    const camera = cameras.find(c => String(c.id) === providerDevice.providerId);
    const isConnected = camera !== undefined && camera.enabled !== false && camera.status === SYNOLOGY_CAMERA_STATUS_NORMAL;
    await providerDevice.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(isConnected);
  }));
}

async function markAllCamerasDisconnected() {
  const providerDevices = await ProviderDevice.findByProvider('synology');
  await Promise.all(providerDevices.map(d => d.getCapabilityInstance('CONNECTIVITY').setIsConnectedState(false)));
}

export async function onConnectivityChanged() {
  let cameras: SynologyCamera[];

  try {
    ({ cameras } = await makeSynologyRequest('SYNO.SurveillanceStation.Camera', 'List'));
  } catch (e) {
    logger.error(e, 'Synology: failed to list cameras after connectivity webhook');
    await markAllCamerasDisconnected();
    return;
  }

  await updateCamerasConnectivity(cameras);
}

ProviderDevice.registerProvider('synology', {
  provideCameraCapability() {
    return {
      getSnapshot(providerDevice) {
        return makeSynologyRequest('SYNO.SurveillanceStation.Camera', 'GetSnapshot', { id: providerDevice.providerId }, false);
      }
    };
  },

  getCapabilityTypes(providerDevice) {
    if (providerDevice.model.includes('Doorbell')) {
      return ['CAMERA', 'CONNECTIVITY', 'MOTION_SENSOR', 'DOORBELL'];
    }

    return ['CAMERA', 'CONNECTIVITY', 'MOTION_SENSOR'];
  },

  async synchronize() {
    let cameras: SynologyCamera[];

    try {
      ({ cameras } = await makeSynologyRequest('SYNO.SurveillanceStation.Camera', 'List'));
    } catch (e) {
      await markAllCamerasDisconnected();
      throw e;
    }

    for (const camera of cameras) {
      const providerId = String(camera.id);
      const providerDevice = await ProviderDevice.findOrBuildByProviderId('synology', providerId);

      providerDevice.manufacturer = camera.vendor;
      providerDevice.model = camera.model;

      await providerDevice.saveWithDevice(camera.newName);
    }

    await updateCamerasConnectivity(cameras);
  }
});