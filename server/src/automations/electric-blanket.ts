import { z } from 'zod';
import bus, { LAST_USER_LEAVES } from '../bus';
import { Device, Log, Stay } from '../models';
import { DeviceCapabilityEvents } from '../models/capabilities';
import { createBackgroundTransaction } from '../helpers/newrelic';
import scheduleDaily from '../helpers/schedule-daily';
import logger from '../logger';
import { timeString } from './schema';

export const parameters = z.object({
  blanketName: z.string(),
  bedroomLightName: z.string(),
  heatPumpName: z.string(),
  onTime: timeString,
  latestOffTime: timeString,
  maxOutsideTemperature: z.number()
});

export default function ({ blanketName, bedroomLightName, heatPumpName, onTime, latestOffTime, maxOutsideTemperature }: z.infer<typeof parameters>) {
  let isAwaitingBedroomLightOff = false;

  async function turnOffBlanket(reason: string) {
    isAwaitingBedroomLightOff = false;

    const blanket = await Device.findByNameOrError(blanketName);

    if (!await blanket.getCapabilityInstance('SWITCH').getIsOn()) {
      return;
    }

    await blanket.getCapabilityInstance('SWITCH').setIsOn(false);

    await Log.notify({
      severity: 'info',
      devices: [blanket],
      message: `Turning off ${blanket.name}, as ${reason}`
    });
  }

  scheduleDaily(createBackgroundTransaction('automations:electric-blanket:turn-on', async () => {
    if (!await Stay.checkIfSomeoneHomeAt(new Date())) {
      return;
    }

    const heatPump = await Device.findByNameOrError(heatPumpName);
    const outsideTemperature = await heatPump.getCapabilityInstance('HEAT_PUMP').getOutsideTemperatureEvent();

    if (outsideTemperature === null) {
      logger.warn(`Electric Blanket Automation: ${heatPump.name} has no outside temperature, so not turning on`);
      return;
    }

    if (outsideTemperature.value >= maxOutsideTemperature) {
      return;
    }

    const blanket = await Device.findByNameOrError(blanketName);

    await blanket.getCapabilityInstance('SWITCH').setIsOn(true);
    isAwaitingBedroomLightOff = true;

    await Log.notify({
      severity: 'info',
      devices: [blanket],
      message: `Turning on ${blanket.name}, as it is ${outsideTemperature.value}°C outside`
    });
  }), onTime);

  DeviceCapabilityEvents.onLightIsOnEnd(
    device => device.name === bedroomLightName,
    createBackgroundTransaction('automations:electric-blanket:bedroom-light-off', async () => {
      if (isAwaitingBedroomLightOff) {
        await turnOffBlanket(`${bedroomLightName} has been turned off`);
      }
    })
  );

  scheduleDaily(createBackgroundTransaction('automations:electric-blanket:latest-off', async () => {
    await turnOffBlanket(`it is ${latestOffTime}`);
  }), latestOffTime);

  bus.on(LAST_USER_LEAVES, createBackgroundTransaction('automations:electric-blanket:last-user-leaves', async () => {
    await turnOffBlanket('everyone has left');
  }));
}
