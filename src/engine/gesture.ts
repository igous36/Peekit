// Drag math: axis lock, rubber band, inertia

import { clamp } from './math';
import type { Axis } from './springs';

export const AXIS_LOCK_PX = 6;
export const SAMPLE_WINDOW_MS = 100;
export const PROJECT_X_S = 0.18;
export const PROJECT_X_MAX = 3;
export const CLICK_GUARD_MS = 250;

export const stageUnit = (w: number, h: number): number => Math.min(h / 100, w * 0.006) || 1;

export const rubber = (o: number): number => 0.55 * (1 - 1 / (1 + o * 0.9));

export function lockAxis(dx: number, dy: number): Axis | null {
  if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return null;
  return Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
}

export const MAG_DRAG_SPAN = 0.6;

export const magDragSpan = (u: number, vw: number): number => Math.max(29 * u, MAG_DRAG_SPAN * vw);

export function dragPosition(p0: number, dx: number, u: number, zoom: number, n: number, span?: number): number {
  const cs = 1 - 0.42 * clamp(zoom, 0, 1);
  const p = p0 - dx / (span ?? 29 * u * cs);
  if (p < 0) return -rubber(-p);
  if (p > n - 1) return n - 1 + rubber(p - (n - 1));
  return p;
}

export interface Sample {
  t: number;
  p: number;
  z: number;
}

export function pushSample(samples: Sample[], s: Sample): void {
  samples.push(s);
  while (samples.length > 2 && s.t - samples[0].t > SAMPLE_WINDOW_MS) samples.shift();
}

export function sampleVelocityX(samples: readonly Sample[]): number {
  const a = samples[0], b = samples[samples.length - 1];
  const dt = Math.max(0.016, (b.t - a.t) / 1000);
  return (b.p - a.p) / dt;
}

export function releasePosition(samples: readonly Sample[], posT: number, n: number, from?: number): number {
  const v = sampleVelocityX(samples);
  const proj = posT + clamp(v * PROJECT_X_S, -PROJECT_X_MAX, PROJECT_X_MAX);
  let i = Math.round(proj);
  if (from !== undefined) i = clamp(i, from - 1, from + 1);
  return clamp(i, 0, n - 1);
}

export const ZOOM_DRAG_SPAN = 0.35;
export const ZOOM_RUBBER = 0.4;
export const PROJECT_Y_S = 0.15;

export type CameraLevel = -1 | 0 | 1;

export const cameraLevel = (zoom: number, mag: number): number => clamp(zoom, 0, 1) - clamp(mag, 0, 1);

export const levelTargets = (level: number): { zoomT: number; magT: number } =>
  level >= 0 ? { zoomT: level, magT: 0 } : { zoomT: 0, magT: -level };

export function dragLevel(l0: number, dy: number, vh: number): number {
  const l = l0 + dy / (vh * ZOOM_DRAG_SPAN);
  if (l < -1) return -1 - rubber(-1 - l) * ZOOM_RUBBER;
  if (l > 1) return 1 + rubber(l - 1) * ZOOM_RUBBER;
  return l;
}

export function sampleVelocityZ(samples: readonly Sample[]): number {
  const a = samples[0], b = samples[samples.length - 1];
  const dt = Math.max(0.016, (b.t - a.t) / 1000);
  return (b.z - a.z) / dt;
}

export function releaseLevel(samples: readonly Sample[], levelT: number, from: CameraLevel): CameraLevel {
  const proj = levelT + sampleVelocityZ(samples) * PROJECT_Y_S;
  const to = proj > 0.5 ? 1 : proj < -0.5 ? -1 : 0;
  return clamp(to, from - 1, from + 1) as CameraLevel;
}

export const FS_PULL_ENTER = 0.3;
export const FS_PREVIEW_MAX = 0.45;

export function fsPull(l0: number, dy: number, vh: number): number {
  return Math.max(0, -1 - (l0 + dy / (vh * ZOOM_DRAG_SPAN)));
}

export const BOARD_PULL_ENTER = 0.3;

export function boardPull(l0: number, dy: number, vh: number): number {
  return Math.max(0, l0 + dy / (vh * ZOOM_DRAG_SPAN) - 1);
}

export const fsPreview = (pull: number): number => FS_PREVIEW_MAX * (1 - 1 / (1 + Math.max(0, pull) * 4));
