// Timeline color barcode computation

import { normalizeHex } from './color';
import { rgbOf } from './swatches';

export const BAND_MIN_PX = 6;
export const PLATEAU = 0.55;

const toLin = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (v: number) => {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, c)) * 255);
};
const hex2 = (v: number) => v.toString(16).padStart(2, '0');

export function mixColors(colors: readonly (string | null)[]): string | null {
  let r = 0, g = 0, b = 0, n = 0;
  for (const c of colors) {
    if (!c || !normalizeHex(c)) continue;
    const [cr, cg, cb] = rgbOf(c);
    r += toLin(cr);
    g += toLin(cg);
    b += toLin(cb);
    n++;
  }
  if (!n) return null;
  return `#${hex2(toSrgb(r / n))}${hex2(toSrgb(g / n))}${hex2(toSrgb(b / n))}`.toUpperCase();
}

export function barcodeColumns(colors: readonly (string | null)[], columns: number): (string | null)[] {
  const n = colors.length, out: (string | null)[] = [];
  if (!n || columns <= 0) return out;
  for (let x = 0; x < columns; x++) {
    const span = n > 1 ? (n - 1) / columns : 0;
    const center = n > 1 ? ((x + 0.5) / columns) * (n - 1) : 0;
    const from = Math.max(0, Math.round(center - span / 2));
    const to = Math.min(n - 1, Math.max(from, Math.round(center + span / 2)));
    out.push(mixColors(colors.slice(from, to + 1)));
  }
  return out;
}

export interface GradientStop {
  at: number;
  color: string;
}

export function barcodeStops(colors: readonly (string | null)[], fallback: string): GradientStop[] {
  const n = colors.length;
  if (!n) return [];
  const c = (i: number) => colors[i] ?? fallback;
  if (n === 1) return [{ at: 0, color: c(0) }, { at: 1, color: c(0) }];
  const step = 1 / (n - 1);
  const half = (PLATEAU * step) / 2;
  const stops: GradientStop[] = [];
  for (let i = 0; i < n; i++) {
    const x = i * step;
    stops.push({ at: i === 0 ? 0 : Math.max(0, x - half), color: c(i) });
    stops.push({ at: i === n - 1 ? 1 : Math.min(1, x + half), color: c(i) });
  }
  return stops;
}

export const indexAt = (x: number, n: number): number => (n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(x * (n - 1)))));
