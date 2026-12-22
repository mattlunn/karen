import type { CapabilityType } from './capabilities.gen';
import type { ProviderDevice, ProviderHandler } from '../provider-device';
import type { Device } from '../device';

export abstract class BaseCapabilityInstance {
  abstract readonly type: CapabilityType;
  readonly providerDevice: ProviderDevice;
  readonly providerInstanceId: string | null;
  readonly id: number | null;

  constructor(providerDevice: ProviderDevice, providerInstanceId: string | null, id: number | null) {
    this.providerDevice = providerDevice;
    this.providerInstanceId = providerInstanceId;
    this.id = id;
  }

  get providerInstanceName(): string | null {
    return this.providerDevice.getProviderInstances(this.type).find(({ providerInstanceId }) => providerInstanceId === this.providerInstanceId)?.providerInstanceName ?? null;
  }

  protected get provider(): ProviderHandler {
    return this.providerDevice.getProvider();
  }

  getDevice(): Promise<Device> {
    return this.providerDevice.getDevice();
  }
}
