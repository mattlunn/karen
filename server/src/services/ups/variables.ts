export function toNumberOrNull(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') {
    return null;
  }

  const num = Number(value);

  return Number.isFinite(num) ? num : null;
}

// The UPS's estimate wanders by about ±7% between polls as the load shifts.
export function smoothRuntimeMinutes(storedMinutes: number | null, reportedMinutes: number): number {
  if (storedMinutes === null || Math.abs(reportedMinutes - storedMinutes) >= storedMinutes * 0.15) {
    return reportedMinutes;
  }

  return storedMinutes;
}
