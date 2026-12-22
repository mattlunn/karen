import type { CapabilityType } from './capabilities.gen';
import type { CapabilityInstance } from '../capability-instance';
import type { ProviderDevice, ProviderHandler } from '../provider-device';
import type { Device } from '../device';

export abstract class BaseCapabilityInstance {
  abstract readonly type: CapabilityType;
  readonly providerInstanceId: string | null;
  readonly #providerDevice: ProviderDevice | null;
  #record: CapabilityInstance | null;

  // A null providerDevice stands in for a capability the device doesn't have: reads return defaults, and anything else throws.
  constructor(providerDevice: ProviderDevice | null, providerInstanceId: string | null = null, record: CapabilityInstance | null = null) {
    this.#providerDevice = providerDevice;
    this.providerInstanceId = providerInstanceId;
    this.#record = record;
  }

  get id(): number | null {
    return this.#record?.id ?? null;
  }

  get providerDevice(): ProviderDevice {
    if (this.#providerDevice === null) {
      throw new Error(`Device has no ${this.type} capability`);
    }

    return this.#providerDevice;
  }

  get providerInstanceName(): string | null {
    return this.#providerDevice?.getProviderInstances(this.type).find(({ providerInstanceId }) => providerInstanceId === this.providerInstanceId)?.providerInstanceName ?? null;
  }

  protected get provider(): ProviderHandler {
    return this.providerDevice.getProvider();
  }

  async getRecord(): Promise<CapabilityInstance | null> {
    if (this.#record === null && this.#providerDevice !== null) {
      this.#record = await this.#providerDevice.findCapabilityInstanceRecord(this.type, this.providerInstanceId);
    }

    return this.#record;
  }

  getDevice(): Promise<Device> {
    return this.providerDevice.getDevice();
  }

  // An instance the hardware gains between syncs has no record until the next one.
  async getSyncedRecord(): Promise<CapabilityInstance> {
    let record = await this.getRecord();

    if (record === null) {
      await this.providerDevice.syncCapabilityInstances();
      record = await this.getRecord();
    }

    if (record === null) {
      throw new Error(`${this.providerDevice.provider} device ${this.providerDevice.providerId} doesn't declare ${this.type} capability instance ${this.providerInstanceId ?? '(singleton)'}`);
    }

    return record;
  }
}
