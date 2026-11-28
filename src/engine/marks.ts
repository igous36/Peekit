// 情绪板标注（2026-11-20）：文字便签、箭头和直线、色卡、手绘涂鸦。纯函数，不碰 DOM。
//
// 标注和照片分开存（Board.marks），不参与集合、吸附、整理、缩略图那一套；坐标都是画布坐标（和照片一样）。
// 颜色是 MARK_COLORS 的下标：便签用浅的那个，线和涂鸦用深的那个。
//
// 2026-11-28 改成“真画笔”：直线、箭头、手绘是画上去的笔触，画完就固定（不能选中、拖动）；
// 橡皮也是一笔（EraseMark），擦掉它之前画的笔触里它划过的地方，之后再画的不受影响。便签、色卡还是可以拖动的对象，橡皮不擦它们。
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

// 墨色（2026-11-28）：跟着底色深浅走，浅底上是深墨、深底上是浅墨（设计变量 color-mark-ink）。
// 其余四个颜色深浅底上都一样。存的还是下标，换深浅色不用改数据。
const isAutoInk = (i: number): boolean => MARK_COLORS[i]?.key === 'gray';

/** 墨色在浅底 / 深底上的颜色 */
export const autoInk = (dark: boolean): string => (dark ? colorDark : lightColor)['color-mark-ink'];

/** 线和涂鸦实际画出来的颜色；dark = 画在深色底上（导出时按导出底色定） */
export function markInk(i: number, dark: boolean): string {
  return isAutoInk(i) ? autoInk(dark) : MARK_COLORS[i].ink;
}

/** 界面里（画布、置顶小窗、导出预览）用的颜色：墨色写成 CSS 变量，切换深浅色时自己跟着变 */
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
  /** 字号（画布 px），新建时按当时的缩放定，屏幕上看起来约 15px */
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
  /** 终点有箭头 */
  arrow: boolean;
  color: number;
  /** 线宽（画布 px） */
  width: number;
}

export interface InkMark {
  id: string;
  kind: 'ink';
  /** 点：x0, y0, x1, y1, … */
  pts: number[];
  color: number;
  width: number;
}

/** 橡皮的一笔（2026-11-28）：宽度是橡皮的直径（画布 px） */
export interface EraseMark {
  id: string;
  kind: 'erase';
  pts: number[];
  width: number;
}

export type BoardMark = NoteMark | SwatchMark | LineMark | InkMark | EraseMark;
/** 画笔层里的东西：笔触和橡皮 */
export type PaintMark = LineMark | InkMark | EraseMark;

export const isPaint = (m: BoardMark): m is PaintMark => m.kind === 'line' || m.kind === 'ink' || m.kind === 'erase';

/** 画笔（直线、箭头、手绘）和橡皮的粗细：四档，屏幕 px（画的时候按当时的缩放换成画布单位）；橡皮是直径 */
export const PEN_SIZES = [2, 4, 8, 16] as const;
export const ERASER_SIZES = [10, 20, 40, 72] as const;
export type MarkTool = 'select' | 'note' | 'arrow' | 'line' | 'pen' | 'eraser';

export const newMarkId = (): string => 'mk-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const colorIdx = (x: unknown): number => (num(x) ? Math.abs(Math.round(x)) % MARK_COLORS.length : 0);

/** 读回来的标注做一遍校验：格式不对的丢掉 */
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

/** 一个标注占的框（画布坐标） */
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

/** 照片和标注合起来的范围：“适应窗口”要把便签、箭头也框进来 */
export function contentBounds(items: readonly Box[], marks: readonly BoardMark[] = []): Box {
  const shown = marks.filter((m) => m.kind !== 'erase');
  return bounds(shown.length ? [...items, ...shown.map(markBox)] : items);
}

/** 一笔笔触占的框，算上半个线宽（遮罩范围用） */
export function paintBox(m: PaintMark): Box {
  const b = markBox(m);
  const r = m.width / 2;
  return { x: b.x - r, y: b.y - r, w: b.w + 2 * r, h: b.h + 2 * r };
}

/**
 * 第 i 个标注（一笔橡皮）要遮住的范围：它之前画的所有笔触（不算之前的橡皮、便签、色卡）合起来的框。
 * 之前没有笔触返回 null（这一笔什么也擦不到）
 */
export function eraseRegion(marks: readonly BoardMark[], i: number): Box | null {
  const before: Box[] = [];
  for (let k = 0; k < i && k < marks.length; k++) {
    const m = marks[k];
    if (m.kind === 'line' || m.kind === 'ink') before.push(paintBox(m));
  }
  return before.length ? bounds(before) : null;
}

/** 整个标注平移 */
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

/** 点到线段的距离 */
export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** 箭头的两条短边（画布坐标）：长度跟线宽走，夹角 ±28° */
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

/**
 * 手绘的点去抖：和上一个留下的点距离小于 minDist 的丢掉（画布坐标；按缩放换算后大约屏幕上 2px），
 * 最后一个点总是留下
 */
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

/** 手绘的 SVG 路径：相邻两点的中点之间用二次曲线连起来，线条圆滑 */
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

/** 点击位置离手绘线多近（画布坐标） */
export function distToInk(px: number, py: number, pts: readonly number[]): number {
  let best = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) best = Math.min(best, distToSegment(px, py, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]));
  return best;
}
