// Pinned reference window view math: rotate, flip, zoom, fit

import { clamp, r3 } from './math';

export const Z_MIN = 0.02;
export const Z_MAX = 64;

export type Vec = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

export function rotVec(v: Vec, quarter: number): Vec {
  switch (((quarter % 4) + 4) % 4) {
    case 1: return { x: -v.y, y: v.x };
    case 2: return { x: -v.x, y: -v.y };
    case 3: return { x: v.y, y: -v.x };
    default: return { x: v.x, y: v.y };
  }
}

export interface View {
  x: number;
  y: number;
  z: number;
  rot: number;
  fx: number;
  fy: number;
}

export function screenToContent(v: View, sx: number, sy: number, vw: number, vh: number): Vec {
  const u = rotVec({ x: (sx - vw / 2) / v.z, y: (sy - vh / 2) / v.z }, -v.rot);
  return { x: v.x + u.x * v.fx, y: v.y + u.y * v.fy };
}

export function zoomView(v: View, z: number, sx: number, sy: number, vw: number, vh: number): View {
  const nz = clamp(z, Z_MIN, Z_MAX);
  const c = screenToContent(v, sx, sy, vw, vh);
  const u = rotVec({ x: (sx - vw / 2) / nz, y: (sy - vh / 2) / nz }, -v.rot);
  return { ...v, x: c.x - u.x * v.fx, y: c.y - u.y * v.fy, z: nz };
}

export function panView(v: View, dx: number, dy: number): View {
  const u = rotVec({ x: dx / v.z, y: dy / v.z }, -v.rot);
  return { ...v, x: v.x - u.x * v.fx, y: v.y - u.y * v.fy };
}

export function fitView(v: View, b: Box, vw: number, vh: number, pad: number, zMax: number): View {
  if (b.w <= 0 || b.h <= 0) return { ...v, x: 0, y: 0, z: 1 };
  const side = v.rot % 2 === 1;
  const w = side ? b.h : b.w, h = side ? b.w : b.h;
  const z = clamp(Math.min(Math.max(1, vw - pad * 2) / w, Math.max(1, vh - pad * 2) / h, zMax), Z_MIN, Z_MAX);
  return { ...v, x: b.x + b.w / 2, y: b.y + b.h / 2, z };
}

export function viewTransform(v: View, vw: number, vh: number): string {
  return `translate(${r3(vw / 2)}px, ${r3(vh / 2)}px) scale(${r3(v.z)}) rotate(${v.rot * 90}deg) scale(${v.fx}, ${v.fy}) translate(${r3(-v.x)}px, ${r3(-v.y)}px)`;
}

export function aspectWindow(vw: number, vh: number, aspect: number): { w: number; h: number } {
  const area = Math.max(1, vw * vh);
  let w = Math.sqrt(area * aspect), h = Math.sqrt(area / aspect);
  const k = Math.max(1, 160 / w, 120 / h);
  w *= k;
  h *= k;
  return { w: Math.round(w), h: Math.round(h) };
}
