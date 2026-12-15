// Mood board marks: notes, arrows, swatches, doodles

import { color as lightColor, colorDark } from '../tokens';
import { bounds, type Box } from './board-layout';
import { normalizeHex } from './color';

export const MARK_COLORS = [
  { key: 'yellow', note: '#FFE89A', ink: '#D99A00' },
  { key: 'pink', note: '#FFC9D6', ink: '#D9436F' },
  { key: 'blue', note: '#C7E3FF', ink: '#2F7AD6' },
  { key: 'green', note: '#CDEDC4', ink: '#3A9447' },
  { key: 'gray', note: '#F2F1EE', ink: lightColor['color-mark-ink'] },
] as const;

const isAutoInk = (i: number): boolean => MARK_COLORS[i]?.key === 'gray';

export const autoInk = (dark: boolean): string => (dark ? colorDark : lightColor)['color-mark-ink'];

export function markInk(i: number, dark: boolean): string {
  return isAutoInk(i) ? autoInk(dark) : MARK_COLORS[i].ink;
}

export function markInkCss(i: number): string {
  return isAutoInk(i) ? 'var(--color-mark-ink)' : MARK_COLORS[i].ink;
}

export interface NoteMark {
  id: string;
  kind: 'note';
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: number;
  size: number;
}

export interface SwatchMark {
  id: string;
  kind: 'swatch';
  x: number;
  y: number;
  w: number;
  h: number;
  colors: string[];
}

export interface LineMark {
  id: string;
  kind: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  arrow: boolean;
  color: number;
  width: number;
}

export interface InkMark {
  id: string;
  kind: 'ink';
  pts: number[];
  color: number;
  width: number;
}

export interface EraseMark {
  id: string;
  kind: 'erase';
  pts: number[];
  width: number;
}

export type BoardMark = NoteMark | SwatchMark | LineMark | InkMark | EraseMark;
export type PaintMark = LineMark | InkMark | EraseMark;

export const isPaint = (m: BoardMark): m is PaintMark => m.kind === 'line' || m.kind === 'ink' || m.kind === 'erase';

export const PEN_SIZES = [2, 4, 8, 16] as const;
export const ERASER_SIZES = [10, 20, 40, 72] as const;
export type MarkTool = 'select' | 'note' | 'arrow' | 'line' | 'pen' | 'eraser';

export const newMarkId = (): string => 'mk-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const colorIdx = (x: unknown): number => (num(x) ? Math.abs(Math.round(x)) % MARK_COLORS.length : 0);

export function parseMarks(raw: unknown): BoardMark[] {
  if (!Array.isArray(raw)) return [];
  const out: BoardMark[] = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    const o = m as Record<string, unknown>;
    if (typeof o.id !== 'string') continue;
    if (o.kind === 'note' && num(o.x) && num(o.y) && num(o.w) && num(o.h) && o.w > 0 && o.h > 0) {
      out.push({
        id: o.id, kind: 'note', x: o.x, y: o.y, w: o.w, h: o.h,
        text: typeof o.text === 'string' ? o.text.slice(0, 4000) : '', color: colorIdx(o.color), size: num(o.size) && o.size > 0 ? o.size : 16,
      });
    } else if (o.kind === 'swatch' && num(o.x) && num(o.y) && num(o.w) && num(o.h) && Array.isArray(o.colors)) {
      const colors = o.colors.map((c) => (typeof c === 'string' ? normalizeHex(c) : null)).filter((c): c is string => !!c).slice(0, 8);
      if (colors.length) out.push({ id: o.id, kind: 'swatch', x: o.x, y: o.y, w: o.w, h: o.h, colors });
    } else if (o.kind === 'line' && num(o.x1) && num(o.y1) && num(o.x2) && num(o.y2)) {
      out.push({
        id: o.id, kind: 'line', x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, arrow: o.arrow === true, color: colorIdx(o.color),
        width: num(o.width) && o.width > 0 ? o.width : 3,
      });
    } else if (o.kind === 'ink' && Array.isArray(o.pts) && o.pts.length >= 4 && o.pts.every(num)) {
      out.push({ id: o.id, kind: 'ink', pts: (o.pts as number[]).slice(0, 20000), color: colorIdx(o.color), width: num(o.width) && o.width > 0 ? o.width : 3 });
    } else if (o.kind === 'erase' && Array.isArray(o.pts) && o.pts.length >= 4 && o.pts.every(num) && num(o.width) && o.width > 0) {
      out.push({ id: o.id, kind: 'erase', pts: (o.pts as number[]).slice(0, 20000), width: o.width });
    }
  }
  return out;
}

export function markBox(m: BoardMark): Box {
  if (m.kind === 'note' || m.kind === 'swatch') return { x: m.x, y: m.y, w: m.w, h: m.h };
  if (m.kind === 'line') {
    const x = Math.min(m.x1, m.x2), y = Math.min(m.y1, m.y2);
    return { x, y, w: Math.abs(m.x2 - m.x1), h: Math.abs(m.y2 - m.y1) };
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < m.pts.length; i += 2) {
    x0 = Math.min(x0, m.pts[i]);
    y0 = Math.min(y0, m.pts[i + 1]);
    x1 = Math.max(x1, m.pts[i]);
    y1 = Math.max(y1, m.pts[i + 1]);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function contentBounds(items: readonly Box[], marks: readonly BoardMark[] = []): Box {
  const shown = marks.filter((m) => m.kind !== 'erase');
  return bounds(shown.length ? [...items, ...shown.map(markBox)] : items);
}

export function paintBox(m: PaintMark): Box {
  const b = markBox(m);
  const r = m.width / 2;
  return { x: b.x - r, y: b.y - r, w: b.w + 2 * r, h: b.h + 2 * r };
}

export function eraseRegion(marks: readonly BoardMark[], i: number): Box | null {
  const before: Box[] = [];
  for (let k = 0; k < i && k < marks.length; k++) {
    const m = marks[k];
    if (m.kind === 'line' || m.kind === 'ink') before.push(paintBox(m));
  }
  return before.length ? bounds(before) : null;
}

export function moveMark(m: BoardMark, dx: number, dy: number): void {
  if (m.kind === 'note' || m.kind === 'swatch') {
    m.x += dx;
    m.y += dy;
  } else if (m.kind === 'line') {
    m.x1 += dx;
    m.y1 += dy;
    m.x2 += dx;
    m.y2 += dy;
  } else {
    for (let i = 0; i + 1 < m.pts.length; i += 2) {
      m.pts[i] += dx;
      m.pts[i + 1] += dy;
    }
  }
}

export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function arrowHead(m: Pick<LineMark, 'x1' | 'y1' | 'x2' | 'y2' | 'width'>): [number, number, number, number, number, number] {
  const a = Math.atan2(m.y2 - m.y1, m.x2 - m.x1);
  const len = Math.max(10, m.width * 4.5);
  const s = (28 * Math.PI) / 180;
  return [
    m.x2 - len * Math.cos(a - s), m.y2 - len * Math.sin(a - s),
    m.x2, m.y2,
    m.x2 - len * Math.cos(a + s), m.y2 - len * Math.sin(a + s),
  ];
}

export function thinPoints(pts: readonly number[], minDist: number): number[] {
  if (pts.length <= 4) return [...pts];
  const out = [pts[0], pts[1]];
  for (let i = 2; i + 1 < pts.length; i += 2) {
    const lx = out[out.length - 2], ly = out[out.length - 1];
    if (Math.hypot(pts[i] - lx, pts[i + 1] - ly) >= minDist) out.push(pts[i], pts[i + 1]);
  }
  const n = pts.length;
  if (out[out.length - 2] !== pts[n - 2] || out[out.length - 1] !== pts[n - 1]) out.push(pts[n - 2], pts[n - 1]);
  return out;
}

export function inkPath(pts: readonly number[]): string {
  const f = (v: number) => Math.round(v * 10) / 10;
  if (pts.length < 4) return '';
  if (pts.length === 4) return `M${f(pts[0])} ${f(pts[1])}L${f(pts[2])} ${f(pts[3])}`;
  let d = `M${f(pts[0])} ${f(pts[1])}`;
  for (let i = 2; i + 3 < pts.length; i += 2) {
    const mx = (pts[i] + pts[i + 2]) / 2, my = (pts[i + 1] + pts[i + 3]) / 2;
    d += `Q${f(pts[i])} ${f(pts[i + 1])} ${f(mx)} ${f(my)}`;
  }
  const n = pts.length;
  d += `L${f(pts[n - 2])} ${f(pts[n - 1])}`;
  return d;
}

export function distToInk(px: number, py: number, pts: readonly number[]): number {
  let best = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) best = Math.min(best, distToSegment(px, py, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]));
  return best;
}
