// Loads work images at the right size for export

import type { Work } from './types';
import { imageKind } from './formats';
import type { DrawnImage } from '../view/export-render';

const THUMB_LONG = 1600;

export interface ExportImageDeps {
  thumbUrl(w: Work): Promise<string | null>;
  originalUrl(w: Work): Promise<string | null>;
}

async function bitmap(url: string, w: number, h: number): Promise<DrawnImage> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), {
    resizeWidth: Math.max(1, Math.round(w)), resizeHeight: Math.max(1, Math.round(h)), resizeQuality: 'high', imageOrientation: 'from-image',
  });
  return { img: bmp, close: () => bmp.close() };
}

async function svgImage(url: string): Promise<DrawnImage> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blobUrl = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: 'image/svg+xml' }));
  const img = new Image();
  img.decoding = 'async';
  img.src = blobUrl;
  try {
    await img.decode();
  } catch (err) {
    URL.revokeObjectURL(blobUrl);
    throw err;
  }
  return { img, close: () => URL.revokeObjectURL(blobUrl) };
}

export async function loadExportImage(work: Work, w: number, h: number, deps: ExportImageDeps): Promise<DrawnImage | null> {
  if (!work.path || work.broken) return null;
  if (imageKind(work.path) === 'svg') {
    const url = await deps.originalUrl(work);
    return url ? svgImage(url).catch(() => null) : null;
  }
  const big = Math.max(w, h) > THUMB_LONG * 1.05;
  const order = big ? [deps.originalUrl, deps.thumbUrl] : [deps.thumbUrl, deps.originalUrl];
  for (const get of order) {
    const url = await get.call(deps, work).catch(() => null);
    if (!url) continue;
    try {
      return await bitmap(url, w, h);
    } catch {
    }
  }
  return null;
}
