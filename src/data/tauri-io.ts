// Rust bridge: scan, thumbnails, file pickers, drag and drop

import { invoke, convertFileSrc, isTauri } from '@tauri-apps/api/core';
import type { ScanItem, Source } from './library';
import { t } from '../i18n';
import { IMAGE_EXTS, extOf } from './formats';
import type { UpdaterDeps } from '../updater';

export { IMAGE_EXTS };

export interface ScanResult {
  items: ScanItem[];
  missing: string[];
}

export function scanSources(sources: Source[], known: Record<string, unknown>): Promise<ScanResult> {
  return invoke<ScanResult>('scan_sources', { sources, known });
}

export function makeThumbnail(path: string, mtime: number, size: number, edge?: number): Promise<{ path: string; color: string | null }> {
  return invoke('make_thumbnail', { path, mtime, size, edge });
}

export const MINI_EDGE = 384;

export const assetUrl = (path: string): string => convertFileSrc(path);

export async function setWindowFullscreen(on: boolean): Promise<void> {
  if (isTauri()) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setFullscreen(on);
    return;
  }
  if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen?.();
  if (!on && document.fullscreenElement) await document.exitFullscreen();
}

export function logError(msg: string): void {
  void invoke('log_error', { msg }).catch(() => {});
}

export async function diagnoseImage(url: string): Promise<void> {
  try {
    const r = await fetch(url);
    const body = r.ok ? `${(await r.blob()).size} bytes` : (await r.text()).slice(0, 200);
    let extra = '';
    if (r.status === 403) {
      const path = decodeURIComponent(new URL(url).pathname.slice(1));
      const { invoke } = await import('@tauri-apps/api/core');
      extra = ` · ${await invoke<string>('asset_check', { path }).catch((e) => `asset_check 出错 ${String(e)}`)}`;
    }
    logError(`图片加载失败 ${url} → HTTP ${r.status} ${r.headers.get('content-type') ?? ''} ${body}${extra}`);
  } catch (err) {
    logError(`图片加载失败 ${url} → fetch 出错 ${String(err)}`);
  }
}

export async function pickFiles(): Promise<Source[]> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: true, directory: false, filters: [{ name: t('dialog.images'), extensions: IMAGE_EXTS }] });
  const list = r ? (Array.isArray(r) ? r : [r]) : [];
  return list.map((path) => ({ path, kind: 'file' as const }));
}

export async function pickSingleImage(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, filters: [{ name: t('dialog.images'), extensions: IMAGE_EXTS }] });
  if (!r) return null;
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

export async function pickFolders(): Promise<Source[]> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: true, directory: true });
  const list = r ? (Array.isArray(r) ? r : [r]) : [];
  return list.map((path) => ({ path, kind: 'folder' as const }));
}

export function classifyDropped(paths: string[]): Source[] {
  return paths.map((path) => ({ path, kind: IMAGE_EXTS.includes(extOf(path)) ? 'file' : 'folder' }));
}

export type DropPhase = 'over' | 'drop' | 'leave';

export async function onFileDrop(cb: (phase: DropPhase, paths: string[]) => void): Promise<void> {
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  await getCurrentWebview().onDragDropEvent((ev) => {
    const p = ev.payload;
    if (p.type === 'enter' || p.type === 'over') cb('over', p.type === 'enter' ? p.paths : []);
    else if (p.type === 'drop') cb('drop', p.paths);
    else cb('leave', []);
  });
}

export function setThemeBackground(dark: boolean): void {
  if (!isTauri()) return;
  void invoke('set_theme_background', { dark }).catch((err) => logError(`设置窗口底色失败: ${String(err)}`));
}

export function makeDisplay(path: string, mtime: number, size: number, full: boolean): Promise<string> {
  return invoke<string>('make_display', { path, mtime, size, full });
}

export function updaterDeps(beforeInstall: () => Promise<void>): UpdaterDeps {
  return {
    check: async () => {
      if (!isTauri()) throw new Error('只有桌面版能检查更新');
      const { check } = await import('@tauri-apps/plugin-updater');
      return check({ timeout: 30000 });
    },
    beforeInstall,
    restart: () => invoke('restart_app'),
  };
}

export async function updateProbeMode(): Promise<string> {
  if (!isTauri()) return '';
  return invoke<string>('update_probe').catch(() => '');
}

export function logInfo(msg: string): void {
  if (isTauri()) void invoke('log_info', { msg }).catch(() => {});
}

export async function openReferenceWindow(query: string, width: number, height: number, title: string): Promise<void> {
  if (isTauri()) {
    await invoke('open_reference', { query, width: Math.round(width), height: Math.round(height), title });
    return;
  }
  window.open(`${location.pathname}?${query}`, '_blank', `popup,width=${Math.round(width)},height=${Math.round(height)}`);
}

export interface RefRequest {
  verb: 'pin' | 'locate';
  board?: string;
  item?: string;
  key?: string;
}

export async function sendRefRequest(r: RefRequest): Promise<void> {
  if (!isTauri()) return;
  const m = await import('@tauri-apps/api/event');
  await m.emitTo('main', 'peekit:ref-request', r);
}

export function onRefRequest(cb: (r: RefRequest) => void): void {
  if (!isTauri()) return;
  void import('@tauri-apps/api/event').then((m) => m.listen<RefRequest>('peekit:ref-request', (e) => cb(e.payload))).catch(() => {});
}

export async function focusMainWindow(): Promise<void> {
  if (!isTauri()) return;
  const w = (await import('@tauri-apps/api/window')).getCurrentWindow();
  await w.unminimize();
  await w.setFocus();
}

export async function closeMainWindow(): Promise<void> {
  if (!isTauri()) return;
  const w = (await import('@tauri-apps/api/window')).getCurrentWindow();
  await w.close();
}

export function notifyBoardsSaved(): void {
  if (!isTauri()) return;
  void import('@tauri-apps/api/event').then((m) => m.emit('peekit:boards-saved')).catch(() => {});
}

export function onBoardsSaved(cb: () => void): void {
  if (isTauri()) {
    void import('@tauri-apps/api/event').then((m) => m.listen('peekit:boards-saved', () => cb())).catch(() => {});
  } else {
    window.addEventListener('storage', (e) => {
      if (e.key === 'peekit:boards') cb();
    });
  }
}

export async function saveExport(bytes: Uint8Array, fileName: string): Promise<string | null> {
  if (isTauri()) {
    return invoke<string | null>('save_export', bytes, { headers: { 'x-file-name': encodeURIComponent(fileName) } });
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return fileName;
}

export function saveImageAs(path: string): Promise<string | null> {
  return invoke<string | null>('save_image_as', { path });
}

export async function revealInFolder(path: string): Promise<void> {
  const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
  await revealItemInDir(path);
}

export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } else {
    window.open(url, '_blank', 'noopener');
  }
}

export async function appVersion(): Promise<string> {
  if (isTauri()) {
    const { getVersion } = await import('@tauri-apps/api/app');
    return getVersion();
  }
  return __APP_VERSION__;
}

export async function copyImage(url: string, size?: { w: number; h: number }): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let blob = await res.blob();
  const isSvg = blob.type.includes('svg') || decodeURIComponent(url.split('?')[0]).toLowerCase().endsWith('.svg');
  if (isSvg) {
    blob = await rasterizeSvg(blob, size);
  } else if (blob.type !== 'image/png') {
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    blob = await canvasToPng(canvas);
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

const SVG_COPY_EDGE = 2048;

async function rasterizeSvg(blob: Blob, size?: { w: number; h: number }): Promise<Blob> {
  const src = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const w0 = size?.w || img.naturalWidth || 1024;
    const h0 = size?.h || img.naturalHeight || 1024;
    const k = Math.max(1, SVG_COPY_EDGE / Math.max(w0, h0));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w0 * k);
    canvas.height = Math.round(h0 * k);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await canvasToPng(canvas);
  } finally {
    URL.revokeObjectURL(src);
  }
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png'),
  );
}

export interface ArtikitLink {
  verb: 'open-work' | 'open-board' | 'pin-work' | string;
  target: string;
}

export function publishArtikitFeed(feed: Record<string, unknown>, thumbs: { name: string; path: string; mtime: number; size: number }[]): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  return invoke('artikit_publish', { feed, thumbs });
}

export async function takeArtikitLink(): Promise<ArtikitLink | null> {
  if (!isTauri()) return null;
  return invoke<ArtikitLink | null>('take_artikit_link');
}

export interface ArtikitActivityRaw {
  lapsitHours: [number, number][];
  lapsitSessions: [number, number][];
  tickitSessions: [number, number][];
}

export async function readArtikitActivity(): Promise<ArtikitActivityRaw | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<ArtikitActivityRaw>('artikit_activity');
  } catch {
    return null;
  }
}

let systemFontsCache: Promise<string[]> | null = null;

const WEB_FALLBACK_FONTS = [
  'Inter', 'Arial', 'Georgia', 'Times New Roman', 'Verdana', 'Trebuchet MS', 'Impact', 'Courier New',
  'Segoe UI', 'JetBrains Mono', 'Microsoft YaHei', 'SimSun', 'SimHei', 'KaiTi', 'FangSong',
];

export function listSystemFonts(): Promise<string[]> {
  if (!systemFontsCache) {
    systemFontsCache = (async () => {
      if (isTauri()) {
        try {
          const list = await invoke<string[]>('list_system_fonts');
          if (Array.isArray(list) && list.length) return list;
        } catch {
        }
      }
      return [...WEB_FALLBACK_FONTS];
    })();
  }
  return systemFontsCache;
}

export function onArtikitLink(cb: (l: ArtikitLink) => void): void {
  if (!isTauri()) return;
  void import('@tauri-apps/api/event').then((m) => m.listen<ArtikitLink>('artikit:link', (e) => cb(e.payload))).catch(() => {});
}
