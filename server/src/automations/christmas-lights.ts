import { z } from 'zod';
import { timeString } from './schema';
import bus, { FIRST_USER_HOME } from '../bus';
import { Device, Stay, BooleanEvent } from '../models';
import { isWithinTime } from '../helpers/time';
import scheduleDaily from '../helpers/schedule-daily';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import logger from '../logger';

// Morning
// Gets turned on when motion detected between window
// Gets turned off at fixed time

// Evening
// Gets turned on at certain time, or when someone comes home.
// Gets turned off when Karen turns off all the lights, or at fixed time.

export const parameters = z.object({
  switchNames: z.array(z.string()),
  morningStart: timeString,
  morningEnd: timeString,
  eveningStart: timeString,
  eveningEnd: timeString
});

export default function ({ switchNames, morningStart, morningEnd, eveningStart, eveningEnd }: z.infer<typeof parameters>) {
  async function setDevicesOnStatus(onStatus: boolean) {
    return Promise.all(switchNames.map(async (switchName) => {
      const device = await Device.findByName(switchName);

      if (device) {
        const isOn = await device.getCapabilityInstance('LIGHT').getIsOn();

        if (isOn !== onStatus) {
          await device.getCapabilityInstance('LIGHT').setIsOn(onStatus);
        }
      } else {
        logger.error(`Christmas Lights Automation: Could not find device with name ${switchName}`);
      }
    }));
  }

  // Turn on in the morning when motion first detected.
  DeviceCapabilityEvents.onMotionSensorHasMotionStart(createBackgroundTransaction('automations:christmas:motion-started', async (event: BooleanEvent) => {
    const device = await event.getCapabilityInstance().getDevice();

    // Cameras see passers-by, so their motion doesn't mean anyone is up.
    if (isWithinTime(morningStart, morningEnd, event.start) && !device.hasCapabilityType('CAMERA')) {
      await setDevicesOnStatus(true);
    }
  }));

  // Turn off at end of morning at specified time.
  scheduleDaily(async () => {
    await setDevicesOnStatus(false);
  }, morningEnd);

  // Turn on in the evening at certain time if someone is at home
  scheduleDaily(async () => {
    const isSomeoneAtHome = await Stay.checkIfSomeoneHomeAt(new Date());

    if (isSomeoneAtHome) {
      await setDevicesOnStatus(true);
    }
  }, eveningStart);

  // Otherwise turn on in the evening when someone first comes home.
  bus.on(FIRST_USER_HOME, async (event) => {
    if (isWithinTime(eveningStart, eveningEnd, event.arrival!)) {
      await setDevicesOnStatus(true);
    }
  });

  // Turn off last thing at night
  scheduleDaily(async () => {
    await setDevicesOnStatus(false);
  }, eveningEnd);
}