/** Feed sentinels are not traded volume. Keep real zero distinct from missing. */
export function chartVolume(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function volumePoints<T>(bars: ReadonlyArray<{ time: T; volume: unknown; open: number; close: number }>) {
  return bars.flatMap(({ time, volume, open, close }) => {
    const value = chartVolume(volume);
    return value === null ? [] : [{ time, value, color: close >= open ? '#c1ded4' : '#ebcbd0' }];
  });
}

export function volumeBarHeight(value: unknown, max: number, height: number): number | null {
  const volume = chartVolume(value);
  if (volume === null) return null;
  if (volume === 0 || max <= 0) return 0;
  return Math.max((volume / max) * height, 1.5);
}
