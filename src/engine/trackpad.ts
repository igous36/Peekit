// Trackpad wheel gestures: source detection, gesture grouping and photo flip

import { isWheelNotch } from './discrete';
import { dragPosition } from './gesture';
import { clamp } from './math';
import type { Axis } from './springs';

export const PAD_GAP_MS = 180;
export const PAD_AXIS_PX = 6;
export const PAD_LEVEL_PX = 120;
export const PAD_X_GAIN = 1.6;
export const PAD_SERIES_GAIN = 0.4;
export const PAD_FLING_S = 0.18;
export const PAD_FLING_MAX = 3;
export const PINCH_LEVEL_PX = 40;
export const PAD_FLIP_PX = 100;
export const PAD_LIFT_FLIP_PX = 120;
export const PAD_FLING_SKIP = 3;
export const PAD_LAUNCH_K = 6;
export const PAD_LAUNCH_MIN = 3;
export const PAD_LAUNCH_MAX = 9;
export const PAD_PUSH_MIN = 3;
export const PAD_RISE = 1.25;
export const PAD_JUMP = 2;
export const PAD_COAST_EVENTS = 3;
export const PINCH_SCALE = 3.6;
export const PINCH_K = 0.01;

export type WheelSource = 'mouse' | 'pad' | 'pinch';

export interface WheelLike {
  deltaMode: number;
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  wheelDeltaX?: number;
  wheelDeltaY?: number;
}

export function isHorizontalNotch(e: WheelLike): boolean {
  return e.deltaY === 0 && !!e.wheelDeltaX && e.wheelDeltaX % 120 === 0;
}

export class WheelSense {
  private at = -Infinity;

  kind(e: WheelLike, now: number): WheelSource {
    if (e.ctrlKey && e.deltaMode === 0 && !Number.isInteger(e.deltaY)) {
      this.at = now;
      return 'pinch';
    }
    const notch = e.deltaX === 0 ? isWheelNotch(e.deltaMode, e.wheelDeltaY) : isHorizontalNotch(e);
    if (notch && now - this.at > PAD_GAP_MS) return 'mouse';
    this.at = now;
    return e.ctrlKey ? 'pinch' : 'pad';
  }
}

export class PadGesture {
  active = false;
  pinch = false;
  axis: Axis | null = null;
  ax = 0;
  ay = 0;
  done = false;
  lifted = false;
  repush = false;
  vx = 0;
  private last = -Infinity;
  private prevMag = 0;
  private rise = 0;
  private floor = Infinity;
  private fall = 0;
  private coast = false;
  private skip = 0;

  lift(now: number): boolean {
    if (!this.active || now - this.last > PAD_GAP_MS || this.lifted) return false;
    this.last = now;
    this.lifted = true;
    this.skip = PAD_FLING_SKIP;
    this.floor = Infinity;
    this.rise = 0;
    return true;
  }

  settle(): 1 | -1 | null {
    if (this.done) return null;
    const dir = this.axis === 'x' && Math.abs(this.ax) >= PAD_LIFT_FLIP_PX ? (this.ax > 0 ? 1 : -1) : null;
    this.done = true;
    return dir;
  }

  feed(dx: number, dy: number, now: number, pinch: boolean): boolean {
    const mag = Math.hypot(dx, dy);
    const stale = !this.active || now - this.last > PAD_GAP_MS || pinch !== this.pinch;
    let fresh = stale;
    if (!stale && !pinch && this.lifted && this.skip > 0) {
      this.skip--;
    } else if (!stale && !pinch && (this.lifted || this.coast)) {
      this.floor = Math.min(this.floor, mag);
      this.rise = mag > this.prevMag * PAD_RISE && mag >= PAD_PUSH_MIN ? this.rise + 1 : 0;
      const jump = mag >= PAD_PUSH_MIN && mag > this.floor * PAD_JUMP;
      const along = this.axis === 'x' ? dx : this.axis === 'y' ? dy : 0;
      const sum = this.axis === 'x' ? this.ax : this.ay;
      const reverse = Math.abs(along) >= PAD_PUSH_MIN && Math.sign(along) === -Math.sign(sum);
      fresh = this.rise >= 2 || jump || reverse;
    } else if (!stale && !pinch && this.done) {
      this.fall = mag < this.prevMag ? this.fall + 1 : 0;
      if (this.fall >= PAD_COAST_EVENTS) {
        this.coast = true;
        this.floor = Infinity;
        this.rise = 0;
      }
    }
    if (fresh) {
      this.active = true;
      this.repush = !stale;
      this.pinch = pinch;
      this.axis = pinch ? 'y' : null;
      this.ax = 0;
      this.ay = 0;
      this.done = false;
      this.lifted = false;
      this.rise = 0;
      this.vx = 0;
      this.floor = Infinity;
      this.fall = 0;
      this.coast = false;
    }
    if (!fresh) this.vx = this.vx * 0.5 + (dx / clamp(now - this.last, 4, 50)) * 0.5;
    this.last = now;
    this.prevMag = mag;
    this.ax += dx;
    this.ay += dy;
    if (!this.axis && Math.hypot(this.ax, this.ay) >= PAD_AXIS_PX) {
      this.axis = Math.abs(this.ax) > Math.abs(this.ay) ? 'x' : 'y';
    }
    return fresh;
  }

  level(): 'in' | 'out' | null {
    if (this.axis !== 'y' || this.done || Math.abs(this.ay) < (this.pinch ? PINCH_LEVEL_PX : PAD_LEVEL_PX)) return null;
    this.done = true;
    return this.ay > 0 ? 'out' : 'in';
  }

  flip(): 1 | -1 | null {
    if (this.axis !== 'x' || this.done || Math.abs(this.ax) < PAD_FLIP_PX) return null;
    this.done = true;
    return this.ax > 0 ? 1 : -1;
  }

  end(): void {
    this.active = false;
  }
}

export interface PadFlip {
  p0: number;
  start: number;
  free: boolean;
}

export function padFollow(f: PadFlip, ax: number, u: number, zoom: number, n: number, span?: number): number {
  const p = dragPosition(f.p0, -ax * (f.free ? PAD_SERIES_GAIN : PAD_X_GAIN), u, zoom, n, span);
  return f.free ? p : clamp(p, f.start - 1, f.start + 1);
}

export function padSnap(f: PadFlip, posT: number, n: number): number {
  if (n <= 0) return 0;
  return clamp(f.free ? Math.round(posT) : f.start, 0, n - 1);
}

export function padCommit(f: PadFlip, dir: 1 | -1, n: number): { to: number; bump: boolean } {
  const want = f.start + dir;
  const to = clamp(want, 0, Math.max(0, n - 1));
  return { to, bump: to !== want };
}

export function padLaunch(vx: number, dir: 1 | -1): number {
  return dir * clamp(Math.abs(vx) * PAD_X_GAIN * PAD_LAUNCH_K, PAD_LAUNCH_MIN, PAD_LAUNCH_MAX);
}

export function padFling(posT: number, vx: number, pxPerPhoto: number, n: number): number {
  const v = (vx * PAD_SERIES_GAIN * 1000) / Math.max(1, pxPerPhoto);
  return clamp(Math.round(posT + clamp(v * PAD_FLING_S, -PAD_FLING_MAX, PAD_FLING_MAX)), 0, Math.max(0, n - 1));
}
