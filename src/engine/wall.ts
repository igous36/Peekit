// Waterfall wall: grouping, masonry layout, scroll rail and timing

import { clamp } from './math';
import { monthKey } from './months';
import { clampRating, MAX_RATING } from './rating';
import type { Spring } from './springs';

export type WallOrder = 'time' | 'timeDesc' | 'series' | 'rating' | 'random';
export const WALL_ORDERS: readonly WallOrder[] = ['time', 'timeDesc', 'series', 'rating', 'random'];

export const WALL_LEVELS = [440, 360, 290, 236, 196, 164, 138, 118] as const;
export const WALL_DEFAULT_LEVEL = 2;
export const WALL_TOP = 92;
export const WALL_BOTTOM = 40;
export const WALL_HEAD = 40;
export const WALL_HEAD_AFTER = 36;
export const WALL_ASPECT = 0.8;
export const WALL_TALLEST = 2;
export const WALL_WIDEST = 0.42;
export const WALL_MAX_COLS = 12;
export const RAIL_MIN_THUMB = 36;
export const RAIL_LABEL_GAP = 24;
const COLUMN_TOLERANCE = 1;

export interface WallSettings {
  order: WallOrder;
  level: number;
  monthHeads: boolean;
}

export const DEFAULT_WALL: WallSettings = { order: 'time', level: WALL_DEFAULT_LEVEL, monthHeads: false };

export function parseWallSettings(raw: unknown): WallSettings {
  const s = { ...DEFAULT_WALL };
  if (!raw || typeof raw !== 'object') return s;
  const o = raw as Record<string, unknown>;
  if (typeof o.order === 'string' && (WALL_ORDERS as readonly string[]).includes(o.order)) s.order = o.order as WallOrder;
  if (typeof o.level === 'number' && Number.isFinite(o.level)) s.level = clamp(Math.round(o.level), 0, WALL_LEVELS.length - 1);
  if (typeof o.monthHeads === 'boolean') s.monthHeads = o.monthHeads;
  return s;
}

export interface WallMetrics {
  padX: number;
  gap: number;
}

export function wallMetrics(width: number): WallMetrics {
  const narrow = width < 760;
  return { padX: narrow ? 16 : 32, gap: narrow ? 10 : 14 };
}

export function wallColumns(width: number, level: number): number {
  const { padX, gap } = wallMetrics(width);
  const target = WALL_LEVELS[clamp(Math.round(level), 0, WALL_LEVELS.length - 1)];
  return clamp(Math.round((width - padX * 2 + gap) / (target + gap)), 1, WALL_MAX_COLS);
}

export function stepLevel(level: number, dir: 1 | -1, width: number): number {
  const cols = wallColumns(width, level);
  for (let l = level + dir; l >= 0 && l < WALL_LEVELS.length; l += dir) {
    if (wallColumns(width, l) !== cols) return l;
  }
  return level;
}

export interface WallWork {
  date: string;
  series: string;
  rating?: number;
}

export type WallGroupKind = 'all' | 'month' | 'series' | 'rating';

export interface WallGroup {
  key: string;
  kind: WallGroupKind;
  items: number[];
  month?: string;
  series?: string;
  rating?: number;
}

export function shuffled(n: number, seed: number): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function wallGroups(
  works: readonly WallWork[],
  order: WallOrder,
  monthHeads: boolean,
  seed: number,
  seriesOrder: readonly string[] = [],
): WallGroup[] {
  const n = works.length;
  if (order === 'random') return [{ key: 'all', kind: 'all', items: shuffled(n, seed) }];
  if (order === 'series') {
    const by = new Map<string, number[]>();
    works.forEach((w, i) => {
      const l = by.get(w.series);
      if (l) l.push(i);
      else by.set(w.series, [i]);
    });
    const keys = [...seriesOrder.filter((id) => by.has(id)), ...[...by.keys()].filter((id) => !seriesOrder.includes(id))];
    return keys.map((id) => ({ key: `s:${id}`, kind: 'series' as const, series: id, items: by.get(id)! }));
  }
  if (order === 'rating') {
    const byRating = Array.from({ length: MAX_RATING + 1 }, (): number[] => []);
    works.forEach((w, i) => byRating[clampRating(w.rating)].push(i));
    return byRating.map((items, rating): WallGroup => ({ key: `r:${rating}`, kind: 'rating', rating, items }))
      .filter((g) => g.items.length).reverse();
  }
  const list = Array.from({ length: n }, (_, i) => (order === 'timeDesc' ? n - 1 - i : i));
  if (!monthHeads) return [{ key: 'all', kind: 'all', items: list }];
  const out: WallGroup[] = [];
  for (const i of list) {
    const m = monthKey(works[i].date);
    let g = out[out.length - 1];
    if (!g || g.month !== m) {
      g = { key: `m:${m || 'none'}:${out.length}`, kind: 'month', month: m, items: [] };
      out.push(g);
    }
    g.items.push(i);
  }
  return out;
}

export interface WallBox {
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
}

export interface WallHead {
  group: number;
  x: number;
  y: number;
}

export interface WallLayout {
  width: number;
  cols: number;
  colW: number;
  height: number;
  boxes: Map<number, WallBox>;
  order: number[];
  positions: Map<number, number>;
  maxBottom: number[];
  minTop: number[];
  heads: WallHead[];
  spans: { y0: number; y1: number }[];
}

export const boxRatio = (aspect: number): number =>
  clamp(1 / (Number.isFinite(aspect) && aspect > 0 ? aspect : WALL_ASPECT), WALL_WIDEST, WALL_TALLEST);

export function wallLayout(
  groups: readonly WallGroup[],
  aspectOf: (i: number) => number,
  width: number,
  level: number,
): WallLayout {
  const { padX, gap } = wallMetrics(width);
  const cols = wallColumns(width, level);
  const colW = Math.max(1, (width - padX * 2 - gap * (cols - 1)) / cols);
  const headed = groups.some((g) => g.kind !== 'all');
  const boxes = new Map<number, WallBox>();
  const order: number[] = [];
  const positions = new Map<number, number>();
  const maxBottom: number[] = [];
  const heads: WallHead[] = [];
  const spans: { y0: number; y1: number }[] = [];
  let y = WALL_TOP;
  groups.forEach((g, gi) => {
    const y0 = y;
    if (headed) {
      heads.push({ group: gi, x: padX, y });
      y += WALL_HEAD;
    }
    const ch = new Array<number>(cols).fill(y);
    for (const i of g.items) {
      let c = 0;
      for (let k = 1; k < cols; k++) if (ch[k] < ch[c] - COLUMN_TOLERANCE) c = k;
      const h = colW * boxRatio(aspectOf(i));
      boxes.set(i, { x: padX + c * (colW + gap), y: ch[c], w: colW, h, col: c });
      positions.set(i, order.length);
      maxBottom.push(Math.max(maxBottom[order.length - 1] ?? 0, ch[c] + h));
      order.push(i);
      ch[c] += h + gap;
    }
    y = (g.items.length ? Math.max(...ch) - gap : y) + (headed ? WALL_HEAD_AFTER : 0);
    spans.push({ y0, y1: y });
  });
  // Masonry cards can overlap vertically. Search monotone bounds instead of individual coordinates.
  const minTop = new Array<number>(order.length);
  for (let j = order.length - 1; j >= 0; j--) {
    minTop[j] = Math.min(minTop[j + 1] ?? Infinity, boxes.get(order[j])!.y);
  }
  return { width, cols, colW, height: y + WALL_BOTTOM, boxes, order, positions, maxBottom, minTop, heads, spans };
}

export const maxScrollOf = (l: WallLayout, viewH: number): number => Math.max(0, l.height - viewH);

export function anchorScroll(oldBox: WallBox, oldScroll: number, newBox: WallBox, maxScroll: number): number {
  const screen = oldBox.y + oldBox.h / 2 - oldScroll;
  return clamp(newBox.y + newBox.h / 2 - screen, 0, maxScroll);
}

export function rubber(over: number, dim: number): number {
  if (over <= 0 || dim <= 0) return 0;
  return (1 - 1 / ((over * 0.55) / dim + 1)) * dim;
}

export function rubberScroll(s: number, maxScroll: number, viewH: number): number {
  if (s < 0) return -rubber(-s, viewH);
  if (s > maxScroll) return maxScroll + rubber(s - maxScroll, viewH);
  return s;
}

export function visibleItems(l: WallLayout, scroll: number, viewH: number, margin = 0): number[] {
  const top = scroll - margin, bot = scroll + viewH + margin;
  const out: number[] = [];
  let lo = 0, hi = l.order.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (l.maxBottom[mid] < top) lo = mid + 1;
    else hi = mid;
  }
  for (let j = lo; j < l.order.length && l.minTop[j] <= bot; j++) {
    const i = l.order[j];
    const b = l.boxes.get(i)!;
    if (b.y + b.h >= top && b.y <= bot) out.push(i);
  }
  return out;
}

export function centerItem(l: WallLayout, scroll: number, viewH: number, items: readonly number[] = l.order): number | null {
  const cy = scroll + viewH / 2, cx = l.width / 2;
  let best: number | null = null, bd = Infinity;
  for (const i of items) {
    const b = l.boxes.get(i)!;
    const d = Math.abs(b.y + b.h / 2 - cy) + Math.abs(b.x + b.w / 2 - cx) * 0.3;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

export type WallArrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export function wallNeighbor(l: WallLayout, from: number, key: WallArrow): number | null {
  const p = l.boxes.get(from);
  if (!p) return null;
  const pc = p.y + p.h / 2;
  let best: number | null = null, bd = Infinity;
  for (const i of l.order) {
    if (i === from) continue;
    const q = l.boxes.get(i)!;
    let d: number;
    if (key === 'ArrowDown' && q.col === p.col && q.y > p.y) d = q.y - p.y;
    else if (key === 'ArrowUp' && q.col === p.col && q.y < p.y) d = p.y - q.y;
    else if ((key === 'ArrowRight' && q.col === p.col + 1) || (key === 'ArrowLeft' && q.col === p.col - 1)) d = Math.abs(q.y + q.h / 2 - pc);
    else continue;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

export function orderStep(l: WallLayout, from: number, dir: 1 | -1): number | null {
  const k = l.positions.get(from) ?? -1;
  if (k < 0) return null;
  const j = k + dir;
  return j >= 0 && j < l.order.length ? l.order[j] : null;
}

export function rangeBetween(l: WallLayout, a: number, b: number): number[] {
  const i = l.positions.get(a) ?? -1, j = l.positions.get(b) ?? -1;
  if (i < 0 || j < 0) return [];
  return l.order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

export interface RailGeom {
  size: number;
  top: number;
}

export function railThumb(trackH: number, viewH: number, contentH: number, scroll: number): RailGeom {
  const max = Math.max(0, contentH - viewH);
  if (max <= 0 || trackH <= 0) return { size: Math.max(0, trackH), top: 0 };
  const size = clamp((trackH * viewH) / contentH, Math.min(RAIL_MIN_THUMB, trackH), trackH);
  return { size, top: (clamp(scroll, 0, max) / max) * (trackH - size) };
}

export function railScroll(thumbTop: number, trackH: number, viewH: number, contentH: number): number {
  const max = Math.max(0, contentH - viewH);
  const { size } = railThumb(trackH, viewH, contentH, 0);
  if (max <= 0 || trackH <= size) return 0;
  return clamp(thumbTop / (trackH - size), 0, 1) * max;
}

export function railAt(y: number, trackH: number, viewH: number, contentH: number): number {
  const max = Math.max(0, contentH - viewH);
  const { size } = railThumb(trackH, viewH, contentH, 0);
  const f = max > 0 ? clamp((y - viewH / 2) / max, 0, 1) : 0;
  return f * (trackH - size) + size / 2;
}

export interface RailMark {
  at: number;
  kind: 'year' | 'month' | 'group';
  group?: number;
  text?: string;
}

export function railMarks(
  l: WallLayout,
  groups: readonly WallGroup[],
  works: readonly WallWork[],
  order: WallOrder,
  trackH: number,
  viewH: number,
): RailMark[] {
  const at = (y: number) => railAt(y + viewH * 0.12, trackH, viewH, l.height);
  const top = (items: readonly number[]) => l.boxes.get(items[0])!.y;
  const raw: (RailMark & { pri: number })[] = [];
  if (order === 'series' || order === 'rating') {
    groups.forEach((g, gi) => {
      if (!g.items.length) return;
      const a = gi === 0 ? 0 : at(top(g.items));
      const next = groups[gi + 1];
      const b = next && next.items.length ? at(top(next.items)) : trackH;
      raw.push({ at: (a + b) / 2, kind: 'group', group: gi, pri: 2 });
    });
  } else if (order === 'time' || order === 'timeDesc') {
    const months = new Map<string, number>();
    for (const i of l.order) {
      const m = monthKey(works[i].date);
      if (!m) continue;
      months.set(m, Math.min(months.get(m) ?? Infinity, l.boxes.get(i)!.y));
    }
    let run = -Infinity, first = true;
    for (const [m, firstY] of months) {
      const y = Math.max(run, firstY);
      run = y;
      const month = Number(m.slice(5, 7)), year = m.slice(0, 4);
      const isYear = first || (order === 'time' ? month === 1 : month === 12);
      first = false;
      if (isYear) raw.push({ at: at(y), kind: 'year', text: year, pri: 2 });
      else if ((month - 1) % 3 === 0) raw.push({ at: at(y), kind: 'month', text: String(month), pri: 1 });
    }
  }
  const kept: (RailMark & { pri: number })[] = [];
  for (const m of [...raw].sort((a, b) => b.pri - a.pri)) {
    if (kept.every((k) => Math.abs(k.at - m.at) >= RAIL_LABEL_GAP)) kept.push(m);
  }
  return kept.sort((a, b) => a.at - b.at).map(({ pri: _p, ...m }) => m);
}

export function railSegments(
  l: WallLayout,
  groups: readonly WallGroup[],
  trackH: number,
  viewH: number,
): { from: number; to: number; group: number }[] {
  const at = (y: number) => railAt(y + viewH * 0.12, trackH, viewH, l.height);
  const starts = groups.map((g) => l.boxes.get(g.items[0])?.y ?? Infinity);
  return groups.map((_, gi) => ({
    from: gi === 0 ? 0 : at(starts[gi]),
    to: gi === groups.length - 1 ? trackH : at(starts[gi + 1]),
    group: gi,
  }));
}

export function springAt(s: Spring, t: number): number {
  if (t <= 0) return 0;
  const [k, c] = s;
  const w0 = Math.sqrt(k), z = c / (2 * w0);
  if (z < 1) {
    const wd = w0 * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t));
  }
  if (z === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const q = Math.sqrt(z * z - 1);
  const r1 = -w0 * (z - q), r2 = -w0 * (z + q);
  return 1 + (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r1 - r2);
}

export function springSettle(s: Spring, eps = 0.002): number {
  const [k, c] = s;
  const w0 = Math.sqrt(k), z = c / (2 * w0);
  if (z < 1) return Math.log(1 / (eps * Math.sqrt(1 - z * z))) / (z * w0);
  if (z === 1) return Math.log(4 / eps) / w0 + 2 / w0;
  const q = Math.sqrt(z * z - 1);
  const r1 = w0 * (z - q), r2 = w0 * (z + q);
  return Math.log(r2 / (r2 - r1) / eps) / r1;
}

export const easeIn = (t: number): number => clamp(t, 0, 1) ** 2;

// 最后一帧必须精确落在目标位置，不能把弹簧的相对误差留给下一次输入。
export function springFrame(s: Spring, seconds: number): { progress: number; done: boolean } {
  const done = seconds >= springSettle(s, 0.004);
  return { progress: done ? 1 : springAt(s, seconds), done };
}

export function rippleDelay(dist: number): number {
  return 50 + Math.min(380, dist * 0.42);
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
