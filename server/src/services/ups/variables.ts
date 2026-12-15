export function toNumberOrNull(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') {
    return null;
  }

  const num = Number(value);

  return Number.isFinite(num) ? num : null;
}
