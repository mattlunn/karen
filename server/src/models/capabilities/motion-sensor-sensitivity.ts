import { MotionSensorSensitivityBaseInstance } from './capabilities.gen';

export class MotionSensorSensitivityInstance extends MotionSensorSensitivityBaseInstance {
  getPendingSensitivity(): number | null {
    return this.provider.provideMotionSensorSensitivityCapability!()
      .getPendingSensitivity(this.providerDevice);
  }
}
