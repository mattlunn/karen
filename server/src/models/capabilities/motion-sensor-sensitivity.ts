import { MotionSensorSensitivityBaseCapability } from './capabilities.gen';

export class MotionSensorSensitivityCapability extends MotionSensorSensitivityBaseCapability {
  getPendingSensitivity(): number | null {
    return this.provider.provideMotionSensorSensitivityCapability!()
      .getPendingSensitivity(this.providerDevice);
  }
}
