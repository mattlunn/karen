import { Device } from '../models';
import { asyncFilter } from './array';

export async function getOpenContactSensors(): Promise<Device[]> {
  const sensors = await Device.findByCapabilityType('CONTACT_SENSOR');

  return asyncFilter(sensors, sensor => sensor.getCapabilityInstance('CONTACT_SENSOR').getIsOpen());
}
