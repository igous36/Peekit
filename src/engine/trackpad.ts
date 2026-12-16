// Trackpad wheel gestures: source detection, gesture grouping and photo flip

import { isWheelNotch } from './discrete';
import { dragPosition } from './gesture';
import { clamp } from './math';
import type { Axis } from './springs';

export const PAD_GAP_MS = 180;
export const PAD_AXIS_PX = 6;
export const PAD_LEVEL_PX = 50;
export const PAD_FLIP_SNAP = 0.2;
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
  fired = false;
  private last = -Infinity;

  feed(dx: number, dy: number, now: number, pinch: boolean): boolean {
    const fresh = !this.active || now - this.last > PAD_GAP_MS || pinch !== this.pinch;
    if (fresh) {
      this.active = true;
      this.pinch = pinch;
      this.axis = pinch ? 'y' : null;
      this.ax = 0;
      this.ay = 0;
      this.fired = false;
    }
    this.last = now;
    this.ax += dx;
    this.ay += dy;
    if (!this.axis && Math.hypot(this.ax, this.ay) >= PAD_AXIS_PX) {
      this.axis = Math.abs(this.ax) > Math.abs(this.ay) ? 'x' : 'y';
    }
    return fresh;
  }

  level(): 'in' | 'out' | null {
    if (this.axis !== 'y' || this.fired || Math.abs(this.ay) < PAD_LEVEL_PX) return null;
    this.fired = true;
    return this.ay > 0 ? 'out' : 'in';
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
  const p = dragPosition(f.p0, -ax, u, zoom, n, span);
  return f.free ? p : clamp(p, f.start - 1, f.start + 1);
}

export function padRelease(f: PadFlip, posT: number, n: number): { to: number; bump: boolean } {
  if (n <= 0) return { to: 0, bump: false };
  if (f.free) return { to: clamp(Math.round(posT), 0, n - 1), bump: false };
  const off = posT - f.start;
  const want = off >= PAD_FLIP_SNAP ? f.start + 1 : off <= -PAD_FLIP_SNAP ? f.start - 1 : f.start;
  const to = clamp(want, 0, n - 1);
  return { to, bump: to !== want };
}
