// Per-frame layout math for artworks and glass

import { clamp, clamp01, smoothstep } from './math';
import { stage } from '../tokens';
import { magnifyTargets } from './magnify';

export const RENDER_RANGE = 2.65;

export interface ArtSize {
  w: number;
  h: number;
}

const ART_AREA = stage.artW * stage.artH;
const DEFAULT_ASPECT = stage.artW / stage.artH;
export const DEFAULT_ART: ArtSize = { w: stage.artW, h: stage.artH };

const validAspect = (aspect: number | undefined): number =>
  aspect !== undefined && aspect > 0 && Number.isFinite(aspect) ? aspect : DEFAULT_ASPECT;

export function artSize(aspect?: number): ArtSize {
  const r = validAspect(aspect);
  if (Math.abs(r - DEFAULT_ASPECT) < 1e-6) return { ...DEFAULT_ART };
  let w = Math.sqrt(ART_AREA * r);
  let h = Math.sqrt(ART_AREA / r);
  if (h > stage.artMaxH) {
    h = stage.artMaxH;
    w = h * r;
  }
  if (w > stage.artMaxW) {
    w = stage.artMaxW;
    h = w / r;
  }
  return { w, h };
}

export const THUMB_EDGE = 1600;

export function needsOriginalFor(
  width: number | undefined,
  height: number | undefined,
  viewW: number,
  viewH: number,
  dpr: number,
  magnified = false,
): boolean {
  if (!width || !height) return true;
  if (Math.max(width, height) <= THUMB_EDGE) return true;
  if (magnified) {
    const full = magnifyTargets(width / height, viewW, viewH).full;
    return Math.max(full.w, full.h) * dpr > THUMB_EDGE;
  }
  const art = artSize(width / height);
  const u = Math.min(viewH / 100, viewW * 0.006);
  return Math.max(art.w, art.h) * u * dpr > THUMB_EDGE;
}

export function thumbSize(aspect?: number): ArtSize {
  const r = validAspect(aspect);
  return r > stage.thumbW / stage.thumbH ? { w: stage.thumbW, h: stage.thumbW / r } : { w: stage.thumbH * r, h: stage.thumbH };
}

export interface PaintingFrame {
  x: number;
  y: number;
  s: number;
  hw: number;
  hh: number;
  behind: number;
  front: boolean;
  opacity: number;
  blur: number;
  brightness: number;
  ry: number;
  rx: number;
  z: number;
  sh: number;
  am: number;
}

export interface PaintingInput {
  press: number;
  pxN: number;
  pyN: number;
  vel: number;
}

export function paintingAt(d: number, inp: PaintingInput, art: ArtSize = DEFAULT_ART): PaintingFrame | null {
  const a = Math.abs(d);
  if (a > RENDER_RANGE) return null;
  const sg = d < 0 ? -1 : 1;
  const front = a < 1.5;
  let x: number, s: number, y = 0;
  if (a <= 1) {
    x = d * 29;
    s = 1 - 0.26 * a;
  } else {
    x = sg * (29 + (a - 1) * 20);
    s = Math.max(0.4, 0.74 - 0.19 * (a - 1));
    y = (a - 1) * 1.5;
  }
  const behind = smoothstep(1.35, 1.5, a) * (1 - smoothstep(2.4, 2.6, a));
  const hw = (art.w / 2) * s;
  const hh = (art.h / 2) * s;
  s *= 1 - 0.035 * inp.press;

  let opacity: number;
  if (a <= 1.15) opacity = 1;
  else if (front) opacity = 1 - ((a - 1.15) / 0.35) * 0.2;
  else opacity = Math.max(0, 0.8 * (1 - (a - 1.5) / 0.95));

  const blur = a <= 1 ? 0 : front ? (a - 1) * 12 : 6;
  const brightness = a <= 1 ? 1 - 0.06 * a : 0.94;
  const nearC = Math.max(0, 1 - a * 2);
  const ry = -clamp(d, -1, 1) * 10 + inp.pxN * 6 * nearC + clamp(-inp.vel * 1.6, -12, 12);
  const rx = -inp.pyN * 5 * nearC;
  const z = front ? 60 - Math.round(a * 20) : 5 - Math.round(a);
  const sh = a <= 1 ? 0.3 - 0.14 * a : front ? (0.16 * (1.5 - a)) / 0.5 : 0;

  return { x, y, s, hw, hh, behind, front, opacity, blur, brightness, ry, rx, z, sh, am: Math.min(a, 1) };
}

export function shadowWeights(a: number): { center: number; side: number } {
  if (a <= 1) return { center: 1 - a, side: a };
  if (a < 1.5) return { center: 0, side: (1.5 - a) / 0.5 };
  return { center: 0, side: 0 };
}

export const TILE_PITCH = stage.tile + stage.tileGap;
export const TILE_HALF = stage.tile / 2;
export const GRID_W = stage.gridCols * stage.tile + (stage.gridCols - 1) * stage.tileGap;
export const GRID_H = stage.gridRows * stage.tile + (stage.gridRows - 1) * stage.tileGap;

export interface Sinker {
  x: number;
  y: number;
  hw: number;
  hh: number;
  k: number;
}

export function tileCenter(c: number, r: number): { tx: number; ty: number } {
  return {
    tx: (c - (stage.gridCols - 1) / 2) * TILE_PITCH,
    ty: (r - (stage.gridRows - 1) / 2) * TILE_PITCH,
  };
}

export function tileEdgeFade(c: number, r: number): number {
  const hc = (stage.gridCols - 1) / 2, hr = (stage.gridRows - 1) / 2;
  const e = Math.max(Math.abs(c - hc) / hc, Math.abs(r - hr) / hr);
  return 1 - 0.5 * clamp01((e - 0.45) / 0.55);
}

export interface TileFrame {
  f: number;
  ox: number;
  oy: number;
}

export function tileAvoid(tx: number, ty: number, sinkers: readonly Sinker[], mot: number): TileFrame {
  let f = 0, ox = 50, oy = 50;
  if (mot <= 0.001) return { f, ox, oy };
  for (const sk of sinkers) {
    const bx = sk.hw + TILE_HALF, by = sk.hh + TILE_HALF;
    const gap = Math.max(Math.abs(tx - sk.x) - bx, Math.abs(ty - sk.y) - by);
    const raw = clamp01((3 - gap) / 3) * sk.k * mot;
    const fi = raw * raw * (3 - 2 * raw);
    if (fi > f) {
      f = fi;
      ox = 50 + 50 * clamp((tx - sk.x) / bx, -1, 1);
      oy = 50 + 50 * clamp((ty - sk.y) / by, -1, 1);
    }
  }
  return { f, ox, oy };
}

export interface BackdropRect {
  x: number;
  y: number;
  hw: number;
  hh: number;
}

export function tileNeedsBackdrop(tx: number, ty: number, behind: readonly BackdropRect[], margin: number): boolean {
  const half = TILE_HALF + margin;
  for (const b of behind) {
    const hw = b.hw * 1.12, hh = b.hh * 1.12;
    if (Math.abs(tx - b.x) < half + hw && Math.abs(ty - b.y) < half + hh) return true;
  }
  return false;
}

export const tileOpacity = (edge: number, f: number): number => edge * (1 - 0.6 * f);

export const tileRadius = (f: number): number => 1.16 + f * 6.34;

export function collectSinker(p: PaintingFrame, out: Sinker[]): void {
  if (p.behind > 0.002) out.push({ x: p.x, y: p.y, hw: p.hw, hh: p.hh, k: p.behind });
}

export const cameraScale = (zoom: number): number => 1 - 0.42 * zoom;
export const cameraTilt = (zoomV: number): number => clamp(-zoomV * 4, -6, 6);

export function currentOf(pos: number, n: number): { cur: number; frac: number } {
  const cur = clamp(Math.round(pos), 0, n - 1);
  return { cur, frac: clamp(pos, 0, n - 1) - cur };
}

export const rowFade = (frac: number): number => clamp01(1 - Math.abs(frac) * 2.2);

export interface ThumbFrame {
  x: number;
  y: number;
  s: number;
  e: number;
  opacity: number;
  blur: number;
}

export function thumbAt(
  k: number, count: number, zc: number, fade: number, hovered: boolean, topN = Math.ceil(count / 2),
): ThumbFrame {
  const top = k < topN;
  const row = top ? -1 : 1;
  const idx = top ? k : k - topN;
  const cnt = top ? topN : count - topN;
  const x = (idx - (cnt - 1) / 2) * THUMB_SPACING;
  const stagger = Math.min(0.08, 0.32 / Math.max(1, cnt - 1));
  const t = clamp01((zc - 0.12 - idx * stagger - (row > 0 ? 0.04 : 0)) / 0.55);
  const e = 1 - Math.pow(1 - t, 3);
  const y = row * (30 + 17 * e) + (hovered ? -1.2 : 0);
  const s = (0.82 + 0.18 * e) * (hovered ? 1.05 : 1);
  return { x, y, s, e, opacity: e * fade, blur: (1 - e) * 8 };
}

export const THUMB_SPACING = 25;
export const THUMB_EDGE_PX = 24;
export const THUMB_INFO_GAP_PX = 16;

export interface ThumbCaps {
  top: number;
  bottom: number;
}

export function thumbCaps(vw: number, vh: number, infoLeft: number): ThumbCaps {
  const u = Math.min(vh / 100, vw * 0.006) || 1;
  const cs = cameraScale(1);
  const spacing = THUMB_SPACING * u * cs;
  const half = (stage.thumbW / 2) * 1.05 * u * cs;
  const fit = (halfPx: number) => Math.max(1, Math.floor((2 * (halfPx - half)) / spacing) + 1);
  const cx = vw / 2;
  const top = fit(Math.min(cx - THUMB_EDGE_PX, infoLeft - THUMB_INFO_GAP_PX - cx));
  return { top, bottom: Math.min(fit(cx - THUMB_EDGE_PX), top + THUMB_ROW_EXTRA) };
}

export const THUMB_ROW_EXTRA = 2;

export interface ThumbPage {
  items: number[];
  top: number;
  page: number;
  pages: number;
}

export function thumbPage(series: readonly number[], cur: number, caps: ThumbCaps, page: number | null = null): ThumbPage {
  const per = Math.max(2, caps.top + caps.bottom);
  const at = sortedIndexOf(series, cur);
  const othersCount = series.length - (at >= 0 ? 1 : 0);
  let items: number[];
  let p = 0;
  let pages = 1;
  if (othersCount <= per) {
    items = series.filter((i) => i !== cur);
  } else {
    pages = Math.ceil(series.length / per);
    const auto = Math.floor(Math.max(0, at) / per);
    p = page === null ? auto : clamp(page, 0, pages - 1);
    items = series.slice(p * per, p * per + per).filter((i) => i !== cur);
  }
  const top = clamp(Math.ceil(items.length / 2), items.length - caps.bottom, caps.top);
  return { items, top: clamp(top, 0, items.length), page: p, pages };
}

export function sortedIndexOf(xs: readonly number[], v: number): number {
  let lo = 0, hi = xs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] === v) return mid;
    if (xs[mid] < v) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

export const headerOpacity = (zc: number, fade: number): number => clamp01((zc - 0.4) / 0.5) * fade;

export function infoSlide(frac: number): { tx: number; opacity: number } {
  return { tx: -frac * 28, opacity: clamp01(1 - Math.abs(frac) * 1.7) };
}

export function indicator(pos: number, n: number, vel: number): { left: number; width: number } {
  return {
    left: clamp(n > 1 ? pos / (n - 1) : 0.5, 0, 1),
    width: Math.round(clamp(22 + Math.abs(vel) * 3, 22, 48)),
  };
}
