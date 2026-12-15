// Discrete input: arrow keys and wheel

import { GESTURE_GAP_MS } from './fszoom';

export type NavAction =
  | { kind: 'step'; delta: 1 | -1 }
  | { kind: 'in' }
  | { kind: 'out' }
  | { kind: 'escape' }
  | { kind: 'fullscreen' };

export function keyAction(key: string): NavAction | null {
  switch (key) {
    case 'ArrowRight':
      return { kind: 'step', delta: 1 };
    case 'ArrowLeft':
      return { kind: 'step', delta: -1 };
    case 'ArrowUp':
      return { kind: 'in' };
    case 'ArrowDown':
      return { kind: 'out' };
    case 'Escape':
      return { kind: 'escape' };
    case 'F11':
      return { kind: 'fullscreen' };
    default:
      return null;
  }
}

export const WHEEL_X_THRESHOLD = 40;
export const WHEEL_Y_THRESHOLD = 60;
export const WHEEL_COOLDOWN_MS = 380;

export function isWheelNotch(deltaMode: number, wheelDeltaY: number | undefined): boolean {
  if (deltaMode !== 0) return true;
  return !!wheelDeltaY && wheelDeltaY % 120 === 0;
}

export class WheelAccumulator {
  private accX = 0;
  private accY = 0;
  private firedAt = -Infinity;

  reset(): void {
    this.accX = 0;
    this.accY = 0;
  }

  feed(deltaX: number, deltaY: number, now: number, notch = false): NavAction | null {
    if (notch && deltaY !== 0 && Math.abs(deltaY) >= Math.abs(deltaX)) {
      this.accX = 0;
      this.accY = 0;
      this.firedAt = now;
      return deltaY > 0 ? { kind: 'out' } : { kind: 'in' };
    }
    if (now - this.firedAt < WHEEL_COOLDOWN_MS) return null;
    if (Math.abs(deltaX) > Math.abs(deltaY)) {
      this.accX += deltaX;
      this.accY = 0;
      if (Math.abs(this.accX) > WHEEL_X_THRESHOLD) {
        const delta = this.accX > 0 ? 1 : -1;
        this.accX = 0;
        this.firedAt = now;
        return { kind: 'step', delta };
      }
    } else {
      this.accY += deltaY;
      this.accX = 0;
      if (Math.abs(this.accY) > WHEEL_Y_THRESHOLD) {
        const action: NavAction = this.accY > 0 ? { kind: 'out' } : { kind: 'in' };
        this.accY = 0;
        this.firedAt = now;
        return action;
      }
    }
    return null;
  }
}

export const DETENT_HOLD_MS = 350;
export const DETENT_NUDGE = 0.05;
export const DETENT_RELEASE_MS = 180;

export interface CameraDetent {
  dir: number;
  at: number;
  last: number;
}

export const newDetent = (): CameraDetent => ({ dir: 0, at: -Infinity, last: -Infinity });

export function landDetent(d: CameraDetent, dir: number, now: number): void {
  d.dir = Math.sign(dir);
  d.at = now;
  d.last = now;
}

export function feedDetent(d: CameraDetent, dy: number, now: number, notch: boolean): boolean {
  const gap = now - d.last;
  d.last = now;
  if (d.dir === 0 || dy === 0) return false;
  if (Math.sign(dy) === d.dir && gap <= GESTURE_GAP_MS && (!notch || now - d.at < DETENT_HOLD_MS)) return true;
  d.dir = 0;
  return false;
}

export type CameraLevelName = 'series' | 'single' | 'magnify' | 'fullscreen';

export function levelOf(t: CameraTargets): CameraLevelName {
  if (t.fsT > 0.5) return 'fullscreen';
  if (t.magT > 0.5) return 'magnify';
  if (t.zoomT > 0.5) return 'series';
  return 'single';
}

export function wheelLanding(from: CameraTargets, to: CameraTargets, kind: 'in' | 'out'): 'detent' | 'swallow' | null {
  const a = levelOf(from), b = levelOf(to);
  if (a === b) return null;
  if (b === 'fullscreen') return 'swallow';
  if (b === 'single') return 'detent';
  if (b === 'magnify' && kind === 'in') return 'detent';
  return null;
}

export interface CameraTargets {
  zoomT: number;
  magT: number;
  fsT: number;
}

export function cameraStep(t: CameraTargets, kind: 'in' | 'out' | 'escape'): CameraTargets {
  const series = t.zoomT > 0.5, mag = t.magT > 0.5, full = t.fsT > 0.5;
  if (kind === 'in') {
    if (series) return { zoomT: 0, magT: 0, fsT: 0 };
    if (mag) return { zoomT: 0, magT: 1, fsT: 1 };
    return { zoomT: 0, magT: 1, fsT: t.fsT };
  }
  if (kind === 'out') {
    if (full || mag) return { zoomT: 0, magT: 0, fsT: 0 };
    return { zoomT: 1, magT: 0, fsT: 0 };
  }
  return { zoomT: 0, magT: 0, fsT: 0 };
}

export function flipAction(a: NavAction): NavAction {
  if (a.kind === 'out') return { kind: 'step', delta: 1 };
  if (a.kind === 'in') return { kind: 'step', delta: -1 };
  return a;
}
