// Trackpad wheel gestures: source detection, gesture grouping and virtual drag

import { isWheelNotch } from './discrete';
import { sampleVelocityX, type Sample } from './gesture';
import { clamp } from './math';
import type { Axis } from './springs';

export const PAD_GAP_MS = 180;
export const PAD_AXIS_PX = 6;
export const PAD_LEVEL_PX = 120;
export const PAD_HOLD_MS = 600;
export const PAD_X_GAIN = 0.5;
export const PAD_Y_GAIN = 0.85;
export const PAD_FLICK_V = 1;
export const PAD_GLIDE = 0.2;
export const PAD_FRAME_MS = 16;
export const PAD_EXIT_PX = 60;
export const PINCH_LEVEL_PX = 40;
export const PAD_FLIP_PX = 120;
export const PAD_FLING_SKIP = 3;
export const PAD_PUSH_MIN = 3;
export const PAD_TRAIL = 4;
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
  private last = -Infinity;
  private prevMag = 0;
  private trail: { t: number; mag: number }[] = [];
  private floor = Infinity;
  private fall = 0;
  private coast = false;
  private skip = 0;

  get gap(): number {
    return this.pinch || this.lifted || this.done ? PAD_GAP_MS : PAD_HOLD_MS;
  }

  private rate(): number {
    const a = this.trail[0], b = this.trail[this.trail.length - 1];
    if (this.trail.length < 2) return 0;
    const sum = this.trail.reduce((v, e) => v + e.mag, 0) - a.mag;
    return (sum * PAD_FRAME_MS) / Math.max(PAD_FRAME_MS * (this.trail.length - 1), b.t - a.t);
  }

  lift(now: number): boolean {
    if (!this.active || now - this.last > this.gap || this.lifted) return false;
    this.last = now;
    this.lifted = true;
    this.skip = PAD_FLING_SKIP;
    this.floor = Infinity;
    this.trail = [];
    return true;
  }

  feed(dx: number, dy: number, now: number, pinch: boolean): boolean {
    const mag = Math.hypot(dx, dy);
    const stale = !this.active || now - this.last > this.gap || pinch !== this.pinch;
    let fresh = stale;
    if (!stale && !pinch && this.lifted && this.skip > 0) {
      this.skip--;
    } else if (!stale && !pinch && (this.lifted || this.coast)) {
      this.trail.push({ t: now, mag });
      if (this.trail.length > PAD_TRAIL) this.trail.shift();
      const rate = this.rate();
      const jump = rate >= PAD_PUSH_MIN && rate > this.floor * PAD_JUMP;
      this.floor = Math.min(this.floor, rate || Infinity);
      const along = this.axis === 'x' ? dx : this.axis === 'y' ? dy : 0;
      const sum = this.axis === 'x' ? this.ax : this.ay;
      const reverse = Math.abs(along) >= PAD_PUSH_MIN && Math.sign(along) === -Math.sign(sum);
      fresh = jump || reverse;
    } else if (!stale && !pinch && this.done) {
      this.fall = mag < this.prevMag ? this.fall + 1 : 0;
      if (this.fall >= PAD_COAST_EVENTS) {
        this.coast = true;
        this.floor = Infinity;
        this.trail = [];
      }
    }
    if (fresh) {
      this.active = true;
      this.pinch = pinch;
      this.axis = pinch ? 'y' : null;
      this.ax = 0;
      this.ay = 0;
      this.done = false;
      this.lifted = false;
      this.floor = Infinity;
      this.trail = [];
      this.fall = 0;
      this.coast = false;
    }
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
    if (this.axis !== 'y' || this.done || this.lifted || Math.abs(this.ay) < (this.pinch ? PINCH_LEVEL_PX : PAD_LEVEL_PX)) return null;
    this.done = true;
    return this.ay > 0 ? 'out' : 'in';
  }

  end(): void {
    this.active = false;
  }
}

export function padRelease(samples: readonly Sample[], posT: number, n: number, ax: number, base: number, single: boolean): number {
  const v = sampleVelocityX(samples);
  const dir = Math.sign(v);
  let to = Math.round(posT);
  if (Math.abs(v) >= PAD_FLICK_V && Math.abs(ax) >= PAD_FLIP_PX) {
    to = dir * Math.ceil(dir * posT + PAD_GLIDE);
    if (dir === Math.sign(ax)) to = dir * Math.max(dir * to, dir * (base + dir));
  }
  if (single) to = clamp(to, base - 1, base + 1);
  return clamp(to, 0, Math.max(0, n - 1));
}
