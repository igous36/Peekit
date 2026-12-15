// Supported image formats and how each is shown

export const RAW_EXTS = ['dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'sr2', 'raf', 'orf', 'rw2', 'pef', 'srw'];

export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'svg', ...RAW_EXTS];

export type ImageKind = 'web' | 'gif' | 'svg' | 'convert';

export function extOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function imageKind(path: string): ImageKind {
  const ext = extOf(path);
  if (ext === 'gif') return 'gif';
  if (ext === 'svg') return 'svg';
  if (ext === 'tif' || ext === 'tiff' || RAW_EXTS.includes(ext)) return 'convert';
  return 'web';
}

export const isRaw = (path: string): boolean => RAW_EXTS.includes(extOf(path));

export const GIF_ANIM_BUDGET = 8;
export const GIF_ANIM_MAX_BYTES = 8 * 1024 * 1024;
export const GIF_ANIM_MAX_PIXELS = 1600 * 1600;

export function gifMayAnimate(path: string, bytes: number, width?: number, height?: number): boolean {
  if (imageKind(path) !== 'gif') return false;
  if (bytes > GIF_ANIM_MAX_BYTES) return false;
  if (width && height && width * height > GIF_ANIM_MAX_PIXELS) return false;
  return true;
}

export function gifCandidates(cur: number, pageItems: readonly number[], zoom: number, mag: number): number[] {
  if (mag >= 0.5) return [cur];
  const out = [cur, cur - 1, cur + 1];
  if (zoom > 0.01) out.push(...pageItems);
  return [...new Set(out)];
}
