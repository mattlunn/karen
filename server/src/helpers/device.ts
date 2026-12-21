import type { CapabilityInstanceApiResponse, CapabilityInstanceResponse, RestDeviceResponse } from '../api/types';

export function forDeviceCapabilityInstance<T extends CapabilityInstanceApiResponse['type'], R>(
  devices: RestDeviceResponse[],
  type: T,
  mapper: (device: RestDeviceResponse, capability: CapabilityInstanceResponse<T>) => R
): R[] {
  return devices.flatMap(device => {
    const cap = device.capabilityInstances.find((c): c is CapabilityInstanceResponse<T> => c.type === type);
    return cap ? [mapper(device, cap)] : [];
  });
}

export function findCapabilityInstance<T extends CapabilityInstanceApiResponse['type']>(
  device: RestDeviceResponse | undefined,
  type: T
): CapabilityInstanceResponse<T> | undefined {
  return device?.capabilityInstances.find((c): c is CapabilityInstanceResponse<T> => c.type === type);
}

export function getCapabilityInstanceQualifier(device: RestDeviceResponse | undefined, capabilityInstanceId: number): string | null {
  const instance = device?.capabilityInstances.find((c) => c.capabilityInstanceId === capabilityInstanceId);

  if (!device || !instance || device.capabilityInstances.filter((c) => c.type === instance.type).length < 2) {
    return null;
  }

  return instance.providerInstanceName ?? instance.provider;
}
