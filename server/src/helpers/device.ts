import type { CapabilityInstanceApiResponse, RestDeviceResponse } from '../api/types';

export function forDeviceCapability<T extends CapabilityInstanceApiResponse['type'], R>(
  devices: RestDeviceResponse[],
  type: T,
  mapper: (device: RestDeviceResponse, capability: Extract<CapabilityInstanceApiResponse, { type: T }>) => R
): R[] {
  return devices.flatMap(device => {
    const cap = device.capabilityInstances.find((c): c is Extract<CapabilityInstanceApiResponse, { type: T }> => c.type === type);
    return cap ? [mapper(device, cap)] : [];
  });
}

export function findCapability<T extends CapabilityInstanceApiResponse['type']>(
  device: RestDeviceResponse | undefined,
  type: T
): Extract<CapabilityInstanceApiResponse, { type: T }> | undefined {
  return device?.capabilityInstances.find((c): c is Extract<CapabilityInstanceApiResponse, { type: T }> => c.type === type);
}
