// Fullscreen wheel zoom around the cursor

export interface FsView {
  z: number;
  px: number;
  py: number;
}

export const FIT: FsView = { z: 1, px: 0, py: 0 };

export const ZOOM_PER_PX = 0.0028;
export const RUBBER_MAX = 0.07;
export const RUBBER_HALF = 140;
export const EXIT_UNDER = 200;
export const RUBBER_RESET_MS = 450;
export const GESTURE_GAP_MS = 220;
export const LAND_HOLD_MS = 500;
export const LANDED_CAP = 120;
export const BADGE_HIDE_MS = 1200;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function maxZoom(baseW: number, naturalW: number | undefined, dpr: number): number {
  const fitScale = naturalW && baseW > 0 ? (baseW * dpr) / naturalW : 1;
  return Math.max(4, 4 / fitScale);
}

export function clampView(v: FsView, baseW: number, baseH: number, vw: number, vh: number): FsView {
  const mx = Math.max(0, (baseW * v.z - vw) / 2);
  const my = Math.max(0, (baseH * v.z - vh) / 2);
  return { z: v.z, px: clamp(v.px, -mx, mx) || 0, py: clamp(v.py, -my, my) || 0 };
}

export function zoomAt(
  v: FsView, f: number, sx: number, sy: number, baseW: number, baseH: number, vw: number, vh: number, zMax: number,
): FsView {
  const from = Math.max(v.z, 1);
  const z = clamp(from * f, 1, zMax);
  const k = z / from;
  const cx = vw / 2 + v.px, cy = vh / 2 + v.py;
  return clampView({ z, px: sx + (cx - sx) * k - vw / 2, py: sy + (cy - sy) * k - vh / 2 }, baseW, baseH, vw, vh);
}

export function panBy(v: FsView, dx: number, dy: number, baseW: number, baseH: number, vw: number, vh: number): FsView {
  return clampView({ z: v.z, px: v.px + dx, py: v.py + dy }, baseW, baseH, vw, vh);
}

export function rubberZoom(under: number): number {
  return 1 - RUBBER_MAX * (1 - 1 / (1 + Math.max(0, under) / RUBBER_HALF));
}

export function zoomPercent(z: number, baseW: number, naturalW: number | undefined, dpr: number): number {
  if (!naturalW) return Math.round(z * 100);
  return Math.round(((baseW * z * dpr) / naturalW) * 100);
}

export interface FsWheelGate {
  under: number;
  landedAt: number;
  held: boolean;
  last: number;
}

export const newWheelGate = (): FsWheelGate => ({ under: 0, landedAt: -Infinity, held: false, last: -Infinity });

export function feedWheelGate(g: FsWheelGate, dy: number, now: number, z: number): 'zoom' | 'rubber' | 'exit' {
  const gap = now - g.last;
  g.last = now;
  if (dy < 0) {
    g.under = 0;
    g.landedAt = -Infinity;
    g.held = false;
    return 'zoom';
  }
  if (z > 1.0001) return 'zoom';
  if (gap <= GESTURE_GAP_MS && now - g.landedAt < LAND_HOLD_MS) {
    g.held = true;
    g.under = Math.min(g.under + dy, LANDED_CAP);
    return 'rubber';
  }
  g.landedAt = -Infinity;
  if (g.held) {
    g.held = false;
    g.under = 0;
  }
  g.under += dy;
  return g.under >= EXIT_UNDER ? 'exit' : 'rubber';
}

export function landWheelGate(g: FsWheelGate, now: number): void {
  g.landedAt = now;
  g.last = now;
  g.under = 0;
}

export function resetWheelGate(g: FsWheelGate): void {
  g.under = 0;
  g.landedAt = -Infinity;
  g.held = false;
}

export function swallowAfterExit(exitedAt: number, lastWheel: number, now: number): { swallow: boolean; exitedAt: number } {
  if (exitedAt > 0 && lastWheel >= exitedAt && now - lastWheel <= GESTURE_GAP_MS) return { swallow: true, exitedAt };
  return { swallow: false, exitedAt: 0 };
}

export function wheelPx(deltaY: number, deltaMode: number, vh: number): number {
  return deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * vh : deltaY;
}
