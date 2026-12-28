// Dominant color swatches and color filter

import { hexToHsl, normalizeHex } from './color';

export interface Swatch {
  hex: string;
  share: number;
}

export interface SwatchAnalysis {
  swatches: Swatch[];
  subjectSwatches: Swatch[];
}

const MERGE_DIST = 48;
export const MAX_SWATCHES = 6;
export const MIN_SHARE = 0.04;

const BORDER_OPAQUE_MIN = 0.35;
const BORDER_MATCH_DIST = 26;
const BORDER_MATCH_MIN = 0.55;
const BORDER_CHROMA_MAX = 0.12;
const BORDER_SPREAD_MAX = 7.5;
const MIN_BG_FRACTION = 0.15;
const MIN_FG_FRACTION = 0.05;

const hex2 = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
const toHex = (c: readonly number[]) => `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`.toUpperCase();

export function rgbOf(hex: string): [number, number, number] {
  const n = normalizeHex(hex) ?? '#808080';
  return [parseInt(n.slice(1, 3), 16), parseInt(n.slice(3, 5), 16), parseInt(n.slice(5, 7), 16)];
}

function quantizePixels(px: Uint8ClampedArray | readonly number[], max: number, skip?: Uint8Array | null): Swatch[] {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  let total = 0;
  for (let i = 0, p = 0; i + 3 < px.length; i += 4, p++) {
    if (skip && skip[p]) continue;
    if (px[i + 3] < 128) continue;
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bin = bins.get(key);
    if (bin) {
      bin.n++;
      bin.r += r;
      bin.g += g;
      bin.b += b;
    } else {
      bins.set(key, { n: 1, r, g, b });
    }
    total++;
  }
  if (!total) return [];
  const sorted = [...bins.values()].sort((a, b) => b.n - a.n);
  const picked: { c: [number, number, number]; n: number; sr: number; sg: number; sb: number }[] = [];
  for (const x of sorted) {
    const c: [number, number, number] = [x.r / x.n, x.g / x.n, x.b / x.n];
    let best = -1, bestD = Infinity;
    for (let k = 0; k < picked.length; k++) {
      const d = Math.hypot(picked[k].c[0] - c[0], picked[k].c[1] - c[1], picked[k].c[2] - c[2]);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best < 0 || (bestD >= MERGE_DIST && picked.length < max)) {
      picked.push({ c, n: x.n, sr: x.r, sg: x.g, sb: x.b });
    } else {
      const p = picked[best];
      p.n += x.n;
      p.sr += x.r;
      p.sg += x.g;
      p.sb += x.b;
      p.c = [p.sr / p.n, p.sg / p.n, p.sb / p.n];
    }
  }
  return picked
    .map((p) => ({ hex: toHex(p.c), share: p.n / total }))
    .filter((s) => s.share >= MIN_SHARE)
    .sort((a, b) => b.share - a.share);
}

export function swatchesOf(px: Uint8ClampedArray | readonly number[], max = MAX_SWATCHES): Swatch[] {
  return quantizePixels(px, max);
}

export interface BorderBackdrop {
  hex: string;
  mask: Uint8Array;
  borderRatio: number;
  spread: number;
  bgFraction: number;
  fgFraction: number;
}

export function detectBorderBackdrop(
  px: Uint8ClampedArray | readonly number[],
  width?: number,
  height?: number,
): BorderBackdrop | null {
  const count = Math.floor(px.length / 4);
  if (!count) return null;
  let w = width ?? 0;
  let h = height ?? 0;
  if (!w || !h) {
    const side = Math.round(Math.sqrt(count));
    if (side * side !== count) return null;
    w = h = side;
  }
  if (w < 4 || h < 4 || w * h > count) return null;

  const border: number[] = [];
  for (let x = 0; x < w; x++) {
    border.push(x);
    border.push((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    border.push(y * w);
    border.push(y * w + w - 1);
  }

  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  let opaqueBorder = 0;
  for (const idx of border) {
    const o = idx * 4;
    if (px[o + 3] < 128) continue;
    opaqueBorder++;
    const r = px[o], g = px[o + 1], b = px[o + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bin = bins.get(key);
    if (bin) {
      bin.n++;
      bin.r += r;
      bin.g += g;
      bin.b += b;
    } else {
      bins.set(key, { n: 1, r, g, b });
    }
  }
  if (opaqueBorder < border.length * BORDER_OPAQUE_MIN || !bins.size) return null;

  let top = bins.values().next().value!;
  for (const bin of bins.values()) if (bin.n > top.n) top = bin;
  let br = top.r / top.n, bg = top.g / top.n, bb = top.b / top.n;

  let sr = 0, sg = 0, sb = 0, matchCount = 0;
  for (const idx of border) {
    const o = idx * 4;
    if (px[o + 3] < 128) continue;
    if (Math.hypot(px[o] - br, px[o + 1] - bg, px[o + 2] - bb) <= BORDER_MATCH_DIST) {
      sr += px[o];
      sg += px[o + 1];
      sb += px[o + 2];
      matchCount++;
    }
  }
  const borderRatio = matchCount / opaqueBorder;
  if (borderRatio < BORDER_MATCH_MIN || !matchCount) return null;

  br = sr / matchCount;
  bg = sg / matchCount;
  bb = sb / matchCount;

  // 仅剥离低饱和画布底色（白、米白纸底、中性灰/黑底），保留大面积鲜艳纯色天空/背景
  const chroma = (Math.max(br, bg, bb) - Math.min(br, bg, bb)) / 255;
  if (chroma > BORDER_CHROMA_MAX) return null;

  let sq = 0;
  for (const idx of border) {
    const o = idx * 4;
    if (px[o + 3] < 128) continue;
    const d = Math.hypot(px[o] - br, px[o + 1] - bg, px[o + 2] - bb);
    if (d <= BORDER_MATCH_DIST) sq += d * d;
  }
  const spread = Math.sqrt(sq / matchCount);
  if (spread > BORDER_SPREAD_MAX) return null;

  const tol = Math.max(18, Math.min(26, spread * 3 + 16));
  const n = w * h;
  const mask = new Uint8Array(n);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  const isBg = (idx: number): boolean => {
    const o = idx * 4;
    if (px[o + 3] < 128) return true;
    return Math.hypot(px[o] - br, px[o + 1] - bg, px[o + 2] - bb) <= tol;
  };
  for (const idx of border) {
    if (!mask[idx] && isBg(idx)) {
      mask[idx] = 1;
      q[tail++] = idx;
    }
  }
  while (head < tail) {
    const cur = q[head++];
    const cx = cur % w, cy = (cur / w) | 0;
    if (cx > 0 && !mask[cur - 1] && isBg(cur - 1)) { mask[cur - 1] = 1; q[tail++] = cur - 1; }
    if (cx + 1 < w && !mask[cur + 1] && isBg(cur + 1)) { mask[cur + 1] = 1; q[tail++] = cur + 1; }
    if (cy > 0 && !mask[cur - w] && isBg(cur - w)) { mask[cur - w] = 1; q[tail++] = cur - w; }
    if (cy + 1 < h && !mask[cur + w] && isBg(cur + w)) { mask[cur + w] = 1; q[tail++] = cur + w; }
  }

  let opaqueTotal = 0, maskedOpaque = 0;
  for (let i = 0; i < n; i++) {
    if (px[i * 4 + 3] < 128) continue;
    opaqueTotal++;
    if (mask[i]) maskedOpaque++;
  }
  if (!opaqueTotal) return null;
  const bgFraction = maskedOpaque / opaqueTotal;
  if (bgFraction < MIN_BG_FRACTION) return null;
  return { hex: toHex([br, bg, bb]), mask, borderRatio, spread, bgFraction, fgFraction: 1 - bgFraction };
}

export function subjectSwatchesOf(
  px: Uint8ClampedArray | readonly number[],
  width?: number,
  height?: number,
  max = MAX_SWATCHES,
): Swatch[] {
  const bg = detectBorderBackdrop(px, width, height);
  if (!bg) return quantizePixels(px, max);
  if (bg.fgFraction < MIN_FG_FRACTION) return [];
  return quantizePixels(px, max, bg.mask);
}

export function analyzeSwatches(
  px: Uint8ClampedArray | readonly number[],
  width?: number,
  height?: number,
  max = MAX_SWATCHES,
): SwatchAnalysis {
  const swatches = quantizePixels(px, max);
  const bg = detectBorderBackdrop(px, width, height);
  const subjectSwatches = !bg ? swatches : bg.fgFraction < MIN_FG_FRACTION ? [] : quantizePixels(px, max, bg.mask);
  return { swatches, subjectSwatches };
}

export type ColorFamily = 'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple' | 'pink' | 'black' | 'white' | 'gray';

export const COLOR_FAMILIES: readonly { key: ColorFamily; hex: string }[] = [
  { key: 'red', hex: '#D9493F' },
  { key: 'orange', hex: '#EB8A2F' },
  { key: 'yellow', hex: '#EBC53A' },
  { key: 'green', hex: '#5BAA55' },
  { key: 'cyan', hex: '#3FB2B8' },
  { key: 'blue', hex: '#3E7BD6' },
  { key: 'purple', hex: '#8B5FD0' },
  { key: 'pink', hex: '#E275AE' },
  { key: 'black', hex: '#1E1E1E' },
  { key: 'white', hex: '#FAFAFA' },
  { key: 'gray', hex: '#9A9A98' },
];

const NEUTRALS: ReadonlySet<ColorFamily> = new Set(['black', 'white', 'gray']);

export function familyOf(hex: string): ColorFamily {
  const [r, g, b] = rgbOf(hex);
  const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  const { h, l } = hexToHsl(hex);
  if (l < 16) return 'black';
  if (l >= 90) return 'white';
  if (chroma < 0.12) return l >= 78 ? 'white' : l < 24 ? 'black' : 'gray';
  if (h >= 345 || h < 15) return l > 72 ? 'pink' : 'red';
  if (h < 40) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 165) return 'green';
  if (h < 195) return 'cyan';
  if (h < 255) return 'blue';
  if (h < 290) return 'purple';
  return 'pink';
}

export function oklab(hex: string): [number, number, number] {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgbOf(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function colorDistance(a: string, b: string): number {
  const p = oklab(a), q = oklab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

export const NEAR_COLOR = 0.1;

export type ColorFilter = { kind: 'family'; family: ColorFamily } | { kind: 'hex'; hex: string };

const MIN_CHROMATIC = 0.08;
const MIN_NEUTRAL = 0.25;

export function matchesColor(swatches: readonly Swatch[] | undefined, f: ColorFilter): boolean {
  if (!swatches?.length) return false;
  if (f.kind === 'family') {
    const min = NEUTRALS.has(f.family) ? MIN_NEUTRAL : MIN_CHROMATIC;
    let share = 0;
    for (const s of swatches) if (familyOf(s.hex) === f.family) share += s.share;
    return share >= min;
  }
  const target = normalizeHex(f.hex) ?? '#808080';
  return swatches.some((s) => s.share >= MIN_CHROMATIC && colorDistance(s.hex, target) < NEAR_COLOR);
}

export const sameColorFilter = (a: ColorFilter | null, b: ColorFilter | null): boolean =>
  a === b ||
  (!!a && !!b && a.kind === b.kind && (a.kind === 'family' ? a.family === (b as typeof a).family : a.hex === (b as typeof a).hex));

export function packSwatches(s: readonly Swatch[]): [string, number][] {
  return s.map((x) => [x.hex, Math.round(x.share * 1000) / 1000]);
}

export function unpackSwatches(raw: unknown): Swatch[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Swatch[] = [];
  for (const x of raw) {
    if (!Array.isArray(x) || typeof x[0] !== 'string' || typeof x[1] !== 'number') continue;
    const hex = normalizeHex(x[0]);
    if (hex && x[1] > 0 && x[1] <= 1) out.push({ hex, share: x[1] });
  }
  return out.length ? out : undefined;
}

export function unpackSubjectSwatches(raw: unknown): Swatch[] | undefined {
  if (Array.isArray(raw) && raw.length === 0) return [];
  return unpackSwatches(raw);
}

export function swatchesFromShapes(shapes: readonly { w: number; h: number; c: string }[], bg: string): Swatch[] {
  const acc = new Map<string, number>();
  let covered = 0;
  for (const s of shapes) {
    const hex = normalizeHex(s.c);
    if (!hex) continue;
    const a = Math.max(0, Math.min(1, (s.w / 100) * (s.h / 100)));
    acc.set(hex, (acc.get(hex) ?? 0) + a);
    covered += a;
  }
  const bgHex = normalizeHex(bg);
  if (bgHex) acc.set(bgHex, (acc.get(bgHex) ?? 0) + Math.max(0, 1 - Math.min(1, covered)));
  const total = [...acc.values()].reduce((a, b) => a + b, 0) || 1;
  return [...acc.entries()]
    .map(([hex, a]) => ({ hex, share: a / total }))
    .filter((s) => s.share >= MIN_SHARE)
    .sort((a, b) => b.share - a.share)
    .slice(0, MAX_SWATCHES);
}

export function subjectSwatchesFromShapes(shapes: readonly { w: number; h: number; c: string }[], bg: string): Swatch[] {
  const bgHex = normalizeHex(bg);
  if (!bgHex) return swatchesFromShapes(shapes, bg);
  const [r, g, b] = rgbOf(bgHex);
  const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  if (chroma > BORDER_CHROMA_MAX) return swatchesFromShapes(shapes, bg);
  const acc = new Map<string, number>();
  let covered = 0;
  for (const s of shapes) {
    const hex = normalizeHex(s.c);
    if (!hex) continue;
    const a = Math.max(0, Math.min(1, (s.w / 100) * (s.h / 100)));
    acc.set(hex, (acc.get(hex) ?? 0) + a);
    covered += a;
  }
  if (covered < MIN_FG_FRACTION) return [];
  const total = [...acc.values()].reduce((a, x) => a + x, 0) || 1;
  return [...acc.entries()]
    .map(([hex, a]) => ({ hex, share: a / total }))
    .filter((s) => s.share >= MIN_SHARE)
    .sort((a, b) => b.share - a.share)
    .slice(0, MAX_SWATCHES);
}
