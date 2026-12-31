// Theme colors of the current work for the counter ring

import type { Work } from './types';
import { derivePalette, pickPalette } from '../engine/palette';
import { imageKind } from './formats';

const SIZE = 48;
const SVG_SIZE = 48;
const DWELL_MS = 140;
const CACHE_MAX = 400;

export function fallbackPalette(w: Work): string[] {
  const shapeColors = [...new Set((w.shapes ?? []).map((s) => s.c).filter((c) => /^#[0-9a-f]{6}$/i.test(c)))];
  if (shapeColors.length >= 3) return shapeColors.slice(0, 3);
  return derivePalette(shapeColors[0] ?? w.bg, 3);
}

export async function sampleSvg(url: string, size = SVG_SIZE): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blobUrl = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = blobUrl;
    await img.decode();
    const canvas = new OffscreenCanvas(size, size);
    const g = canvas.getContext('2d');
    if (!g) throw new Error('no 2d context');
    g.drawImage(img, 0, 0, size, size);
    return g.getImageData(0, 0, size, size).data;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export async function sampleImage(url: string, size = SIZE): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { resizeWidth: size, resizeHeight: size, resizeQuality: 'low' });
  try {
    const canvas = new OffscreenCanvas(size, size);
    const g = canvas.getContext('2d');
    if (!g) throw new Error('no 2d context');
    g.drawImage(bmp, 0, 0);
    return g.getImageData(0, 0, size, size).data;
  } finally {
    bmp.close();
  }
}

export class PaletteLoader {
  private cache = new Map<string, string[]>();
  private want: string | null = null;
  private revision = 0;
  private settled = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private onPalette: (colors: string[], fast: boolean) => void,
    private onPixels?: (w: Work, px: Uint8ClampedArray, size: number) => void,
  ) {}

  request(w: Work | undefined, moving = false): void {
    if (!w) {
      clearTimeout(this.timer);
      this.want = null;
      this.revision++;
      return;
    }
    // The first render often precedes thumbnail generation. A fallback must not mask a later thumbnail.
    const key = w.id + '\0' + (w.thumb ?? '');
    const same = this.want === key;
    if (same && (moving || this.settled)) return;
    if (!same) {
      this.want = key;
      this.revision++;
      this.settled = false;
      clearTimeout(this.timer);
      const hit = this.cache.get(key);
      this.onPalette(hit ?? fallbackPalette(w), moving);
      if (hit) {
        this.settled = true;
        return;
      }
    }
    if (moving) return;
    this.settled = true;
    const url = w.thumb && w.path && !w.broken ? w.thumb : null;
    if (!url) {
      const colors = fallbackPalette(w);
      this.store(key, colors);
      if (same) this.onPalette(colors, false);
      return;
    }
    const revision = this.revision;
    const svg = imageKind(w.path!) === 'svg';
    this.timer = setTimeout(() => {
      const sz = svg ? SVG_SIZE : SIZE;
      void (svg ? sampleSvg(url, sz) : sampleImage(url, sz))
        .then((px) => {
          if (revision === this.revision) this.onPixels?.(w, px, sz);
          return pickPalette(px, 3);
        })
        .catch(() => fallbackPalette(w))
        .then((colors) => {
          this.store(key, colors);
          if (revision === this.revision) this.onPalette(colors, false);
        });
    }, DWELL_MS);
  }

  private store(id: string, colors: string[]): void {
    this.cache.delete(id);
    this.cache.set(id, colors);
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
  }
}
