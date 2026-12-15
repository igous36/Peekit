// Magnify and fullscreen geometry

import { clamp } from './math';

export interface Rect {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export const MAG_MARGIN = { top: 64, bottom: 24, side: 24 } as const;

const DEFAULT_ASPECT = 0.8;
const okAspect = (r: number | undefined): number => (r && r > 0 && Number.isFinite(r) ? r : DEFAULT_ASPECT);

export function fitRect(aspect: number | undefined, availW: number, availH: number, cx: number, cy: number): Rect {
  const r = okAspect(aspect);
  const aw = Math.max(1, availW), ah = Math.max(1, availH);
  return aw / ah > r ? { cx, cy, w: ah * r, h: ah } : { cx, cy, w: aw, h: aw / r };
}

export function magnifyTargets(aspect: number | undefined, vw: number, vh: number): { enlarged: Rect; full: Rect } {
  const { top, bottom, side } = MAG_MARGIN;
  return {
    enlarged: fitRect(aspect, vw - side * 2, vh - top - bottom, vw / 2, (top + vh - bottom) / 2),
    full: fitRect(aspect, vw, vh, vw / 2, vh / 2),
  };
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export function lerpRect(a: Rect, b: Rect, t: number): Rect {
  return { cx: lerp(a.cx, b.cx, t), cy: lerp(a.cy, b.cy, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) };
}

export function cardRect(
  x: number, y: number, artW: number, artH: number, s: number, u: number, cameraScale: number, vw: number, vh: number,
): Rect {
  return {
    cx: vw / 2 + x * u * cameraScale,
    cy: vh / 2 + y * u * cameraScale,
    w: artW * u * s * cameraScale,
    h: artH * u * s * cameraScale,
  };
}

export function magnifierRect(
  card: Rect, aspect: number | undefined, vw: number, vh: number, mag: number, fs: number,
  view: { z: number; px: number; py: number } = { z: 1, px: 0, py: 0 },
): Rect {
  const t = magnifyTargets(aspect, vw, vh);
  const full = { cx: t.full.cx + view.px, cy: t.full.cy + view.py, w: t.full.w * view.z, h: t.full.h * view.z };
  const target = lerpRect(t.enlarged, full, clamp(fs, 0, 1));
  return lerpRect(card, target, clamp(mag, 0, 1.2));
}

export function magnifierTransform(rect: Rect, full: Rect): { tx: number; ty: number; s: number } {
  return { tx: rect.cx - full.cx, ty: rect.cy - full.cy, s: rect.w / full.w };
}

export function magFrameRadius(mag: number, fs: number, s: number, cardR: number, magR: number): number {
  if (!(s > 0)) return 0;
  const m = clamp(mag, 0, 1);
  const apparent = (cardR + (magR - cardR) * m) * (1 - clamp(fs, 0, 1));
  return apparent / s;
}
