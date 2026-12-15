// Timeline tick bucketing for large libraries

export const TICK_MIN_PX = 5;
export const TICK_FALLBACK = 160;

export function tickCount(n: number, trackPx: number): number {
  if (n <= 0) return 0;
  const max = trackPx > 0 ? Math.max(1, Math.floor(trackPx / TICK_MIN_PX)) : TICK_FALLBACK;
  return Math.min(n, max);
}

export const bucketStart = (b: number, n: number, m: number): number => Math.ceil((b * n) / m);

export const bucketOf = (i: number, n: number, m: number): number =>
  Math.max(0, Math.min(m - 1, Math.floor((i * m) / n)));

export function tickPosition(b: number, n: number, m: number): number {
  if (n <= 1) return 0.5;
  if (m === n) return b / (n - 1);
  const mid = (bucketStart(b, n, m) + bucketStart(b + 1, n, m) - 1) / 2;
  return mid / (n - 1);
}

export const WAVE_MAX_PX = 10;
export const WAVE_CAP_PX = 26;
export const WAVE_FRONT = 0.4;
export const WAVE_WAKE = 0.5;
export const WAVE_FULL_SPEED = 8;
export const WAVE_SIGMA_MIN = 18;
export const WAVE_SIGMA_MAX = 200;

export function waveStrength(vel: number): number {
  const x = Math.min(1, Math.abs(vel) / WAVE_FULL_SPEED);
  return x * x * (3 - 2 * x);
}

export const waveSigma = (spacingPx: number): number =>
  Math.min(WAVE_SIGMA_MAX, Math.max(WAVE_SIGMA_MIN, spacingPx * 0.6));

export function waveLift(dx: number, sigma: number, strength: number, dir: number): number {
  if (strength <= 0) return 0;
  const ahead = dir !== 0 && Math.sign(dx) === Math.sign(dir);
  const s = dir === 0 ? sigma : ahead ? sigma * (1 - WAVE_FRONT * strength) : sigma * (1 + WAVE_WAKE * strength);
  return WAVE_MAX_PX * strength * Math.exp(-(dx * dx) / (2 * s * s));
}

export const waveHeight = (base: number, lift: number): number => Math.max(base, Math.min(WAVE_CAP_PX, base + lift));
