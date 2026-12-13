export function toNumberOrNull(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') {
    return null;
  }

  const num = Number(value);

  return Number.isFinite(num) ? num : null;
}

export function getCurrentPowerWatts(variables: Record<string, string>): number | null {
  const realPower = toNumberOrNull(variables['ups.realpower']);

  if (realPower !== null) {
    return realPower;
  }

  const loadPercentage = toNumberOrNull(variables['ups.load']);
  const nominalPower = toNumberOrNull(variables['ups.realpower.nominal']);

  return loadPercentage !== null && nominalPower !== null ? loadPercentage * nominalPower / 100 : null;
}
