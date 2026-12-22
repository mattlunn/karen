import type { CapabilityType } from './capabilities.gen';
import type { ProviderDevice, ProviderHandler } from '../provider-device';
import type { Device } from '../device';

export abstract class BaseCapabilityInstance {
  abstract readonly type: CapabilityType;
  readonly providerInstanceId: string | null;
  readonly #providerDevice: ProviderDevice | null;
  #id: number | null;

  // A null providerDevice stands in for a capability the device doesn't have: reads return defaults, and anything else throws.
  constructor(providerDevice: ProviderDevice | null, providerInstanceId: string | null = null, id: number | null = null) {
    this.#providerDevice = providerDevice;
    this.providerInstanceId = providerInstanceId;
    this.#id = id;
  }

  get id(): number | null {
    return this.#id;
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

  async findId(): Promise<number | null> {
    if (this.#id === null && this.#providerDevice !== null) {
      this.#id = await this.#providerDevice.findCapabilityInstanceId(this.type, this.providerInstanceId);
    }

    return this.#id;
  }

  getDevice(): Promise<Device> {
    return this.providerDevice.getDevice();
  }

  async findIdOrError(): Promise<number> {
    const id = await this.findId();

    if (id === null) {
      throw new Error(`${this.providerDevice.provider} device ${this.providerDevice.providerId} has no ${this.type} capability instance ${this.providerInstanceId ?? '(singleton)'}`);
    }

    return id;
  }
}
