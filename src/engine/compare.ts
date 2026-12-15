// Before/after compare pairing

import type { Work } from '../data/types';
import { dayDiff, dayKey, workDay } from './calendar';

export function pairWorks(byId: ReadonlyMap<string, Work>, a: Work, b: Work): void {
  if (a === b) return;
  for (const w of [a, b]) {
    const old = w.pair ? byId.get(w.pair) : undefined;
    if (old && old !== a && old !== b && old.pair === w.id) delete old.pair;
  }
  a.pair = b.id;
  b.pair = a.id;
}

export function unpair(byId: ReadonlyMap<string, Work>, w: Work): void {
  const p = w.pair ? byId.get(w.pair) : undefined;
  if (p && p.pair === w.id) delete p.pair;
  delete w.pair;
}

export function partnerOf(byId: ReadonlyMap<string, Work>, w: Work): Work | null {
  const p = w.pair ? byId.get(w.pair) : undefined;
  return p && p.pair === w.id ? p : null;
}

export function olderFirst(a: Work, b: Work): [Work, Work] {
  const da = workDay(a), db = workDay(b);
  if (da && db && dayDiff(dayKey(da), dayKey(db)) < 0) return [b, a];
  if (!da && db) return [a, b];
  return [a, b];
}

export interface Gap {
  years: number;
  months: number;
  days: number;
}

export function gapBetween(a: Work, b: Work): Gap | null {
  let da = workDay(a), db = workDay(b);
  if (!da || !db) return null;
  if (dayDiff(dayKey(da), dayKey(db)) < 0) [da, db] = [db, da];
  let months = (db.y - da.y) * 12 + (db.m - da.m);
  if (db.d < da.d) months--;
  if (months <= 0) return { years: 0, months: 0, days: dayDiff(dayKey(da), dayKey(db)) };
  return { years: Math.floor(months / 12), months: months % 12, days: 0 };
}

export type CompareMode = 'side' | 'split' | 'overlay';
export const COMPARE_MODES: readonly CompareMode[] = ['side', 'split', 'overlay'];

export interface CompareView {
  z: number;
  px: number;
  py: number;
}

export const COMPARE_MAX_ZOOM = 8;

export function zoomView(v: CompareView, k: number, cx: number, cy: number): CompareView {
  const z = Math.max(1, Math.min(COMPARE_MAX_ZOOM, v.z * k));
  if (z <= 1.0001) return { z: 1, px: 0, py: 0 };
  const r = z / v.z;
  return clampView({ z, px: cx - (cx - v.px) * r, py: cy - (cy - v.py) * r });
}

export function clampView(v: CompareView): CompareView {
  const lim = (v.z - 1) / 2 + 0.25 * (v.z > 1 ? 1 : 0);
  const c = (x: number) => Math.max(-lim, Math.min(lim, x));
  return { z: v.z, px: c(v.px), py: c(v.py) };
}
