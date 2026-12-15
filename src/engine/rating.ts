// Star ratings and rating filter

import type { Work } from '../data/types';

export const MAX_RATING = 5;

export function clampRating(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  const r = Math.round(v);
  return r >= 1 && r <= MAX_RATING ? r : 0;
}

export function toggleRating(current: number, n: number): number {
  return clampRating(current) === n ? 0 : clampRating(n);
}

export function ratingFromKey(key: string): number | null {
  if (key.length !== 1 || key < '0' || key > '5') return null;
  return key.charCodeAt(0) - 48;
}

export const passes = (w: Pick<Work, 'rating'>, min: number): boolean => min <= 0 || clampRating(w.rating) >= min;

export function filterByRating<T extends Pick<Work, 'rating'>>(works: T[], min: number): T[] {
  return min <= 0 ? works : works.filter((w) => passes(w, min));
}

export function countAtLeast(works: readonly Pick<Work, 'rating'>[], min: number): number {
  let n = 0;
  for (const w of works) if (passes(w, min)) n++;
  return n;
}

export function viewIndexOf<T>(full: readonly T[], view: readonly T[], fullIndex: number): number {
  if (!view.length) return 0;
  if (full === view) return Math.max(0, Math.min(view.length - 1, fullIndex));
  const at = new Map(view.map((w, i) => [w, i]));
  const start = Math.max(0, Math.min(full.length - 1, fullIndex));
  for (let i = start; i < full.length; i++) {
    const j = at.get(full[i]);
    if (j !== undefined) return j;
  }
  for (let i = start - 1; i >= 0; i--) {
    const j = at.get(full[i]);
    if (j !== undefined) return j;
  }
  return 0;
}
