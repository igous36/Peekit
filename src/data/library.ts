// Library save format and scan merge

import type { Library, Series, Work } from './types';
import { nextSeriesColor, newSeriesId, SERIES_NAME_MAX, UNSORTED_ID } from './series-ops';
import { t } from '../i18n';
import { UNASSIGNED_COLOR, color } from '../tokens';
import { clampRating } from '../engine/rating';
import { packSwatches, unpackSubjectSwatches, unpackSwatches } from '../engine/swatches';
import { sanitizeOverride, type MonthShowcaseOverride } from '../engine/showcase';

export const SAVE_VERSION = 2;
export { UNSORTED_ID };

const OLD_AUTO_NAME_MAX = 16;

export interface Source {
  path: string;
  kind: 'file' | 'folder';
}

export interface SavedWork {
  series?: string;
  customTitle?: string;
  color?: string;
  mtime?: number;
  size?: number;
  date?: string | null;
  ts?: number;
  width?: number;
  height?: number;
  removed?: boolean;
  rating?: number;
  swatches?: [string, number][];
  subjectSwatches?: [string, number][];
  pair?: string;
}

export interface SavedLibrary {
  version: number;
  sources: Source[];
  series: Series[];
  folderSeries: Record<string, string>;
  works: Record<string, SavedWork>;
  monthShowcase?: Record<string, MonthShowcaseOverride>;
}

export interface ScanItem {
  path: string;
  fileName: string;
  title: string;
  folder: string | null;
  folderName: string | null;
  date: string | null;
  ts: number;
  mtime: number;
  size: number;
  width: number;
  height: number;
  raw?: string;
}

export function emptySaved(): SavedLibrary {
  return { version: SAVE_VERSION, sources: [], series: [], folderSeries: {}, works: {} };
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isSeries = (x: unknown): x is Series =>
  isObj(x) && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.color === 'string';
const isSource = (x: unknown): x is Source =>
  isObj(x) && typeof x.path === 'string' && (x.kind === 'file' || x.kind === 'folder');

export function parseSaved(raw: unknown): SavedLibrary | null {
  if (!isObj(raw) || raw.version !== SAVE_VERSION) return null;
  const { sources, series, folderSeries, works } = raw;
  if (!Array.isArray(sources) || !sources.every(isSource)) return null;
  if (!Array.isArray(series) || !series.every(isSeries)) return null;
  if (!isObj(folderSeries) || !isObj(works)) return null;
  const out: SavedLibrary = {
    version: SAVE_VERSION,
    sources: sources.map((s) => ({ path: s.path, kind: s.kind })),
    series: series.map((s) => ({ id: s.id, name: s.name, color: s.color })),
    folderSeries: Object.fromEntries(Object.entries(folderSeries).filter(([, v]) => typeof v === 'string')) as Record<
      string,
      string
    >,
    works: Object.fromEntries(Object.entries(works).filter(([, v]) => isObj(v))) as Record<string, SavedWork>,
  };
  if (isObj(raw.monthShowcase)) {
    const ms: Record<string, MonthShowcaseOverride> = {};
    for (const [k, v] of Object.entries(raw.monthShowcase)) {
      if (!/^\d{4}-\d{2}$/.test(k)) continue;
      const ov = sanitizeOverride(v);
      if (ov) ms[k] = ov;
    }
    if (Object.keys(ms).length) out.monthShowcase = ms;
  }
  return out;
}

export function formatLocalDate(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime()) || ms <= 0) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}

export function addSources(saved: SavedLibrary, add: Source[]): Source[] {
  const have = new Set(saved.sources.map((s) => pathKey(s.path)));
  const fresh: Source[] = [];
  for (const s of add) {
    const k = pathKey(s.path);
    if (have.has(k)) continue;
    have.add(k);
    fresh.push(s);
  }
  saved.sources.push(...fresh);
  return fresh;
}

const pathKey = (p: string): string => p.replace(/[\\/]+$/, '').toLowerCase();

function inSource(p: string, s: Source): boolean {
  const a = pathKey(p), b = pathKey(s.path);
  if (a === b) return true;
  return s.kind === 'folder' && (a.startsWith(b + '\\') || a.startsWith(b + '/'));
}

export function markRemoved(saved: SavedLibrary, ids: readonly string[]): void {
  for (const id of ids) saved.works[id] = { ...saved.works[id], removed: true };
}

export function restoreRemoved(saved: SavedLibrary, sources: readonly Source[]): string[] {
  const back: string[] = [];
  for (const [id, w] of Object.entries(saved.works)) {
    if (w.removed && sources.some((s) => inSource(id, s))) {
      delete w.removed;
      back.push(id);
    }
  }
  return back;
}

const baseName = (p: string): string => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p;

export function knownMeta(saved: SavedLibrary): Record<string, Required<Pick<SavedWork, 'mtime' | 'size' | 'ts' | 'width' | 'height'>> & { date: string | null }> {
  const out: ReturnType<typeof knownMeta> = {};
  for (const [path, w] of Object.entries(saved.works)) {
    if (w.mtime !== undefined && w.size !== undefined && w.ts !== undefined && w.width && w.height) {
      out[path] = { mtime: w.mtime, size: w.size, ts: w.ts, width: w.width, height: w.height, date: w.date ?? null };
    }
  }
  return out;
}

function ensureSeries(saved: SavedLibrary, id: string, name: string, colorHex: string): string {
  if (!saved.series.some((s) => s.id === id)) saved.series.push({ id, name, color: colorHex });
  return id;
}

export function mergeScan(
  saved: SavedLibrary,
  items: readonly ScanItem[],
  makeId: () => string = newSeriesId,
): { lib: Library; added: string[] } {
  const seriesIds = () => new Set(saved.series.map((s) => s.id));
  let ids = seriesIds();
  const added: string[] = [];
  const works: Work[] = [];
  const migrated = new Set<string>();

  for (const it of items) {
    const prev = saved.works[it.path];
    if (prev?.removed) continue;
    if (!prev) added.push(it.path);
    if (it.folder && it.folderName && !migrated.has(it.folder)) {
      migrated.add(it.folder);
      const s = saved.series.find((x) => x.id === saved.folderSeries[it.folder!]);
      const oldAuto = baseName(it.folder).slice(0, OLD_AUTO_NAME_MAX);
      if (s && s.name === oldAuto && s.name !== it.folderName) s.name = it.folderName.slice(0, SERIES_NAME_MAX);
    }
    let sid = prev?.series && ids.has(prev.series) ? prev.series : undefined;
    if (!sid && it.folder) {
      const fs = saved.folderSeries[it.folder];
      if (fs && ids.has(fs)) sid = fs;
      else {
        const name = (it.folderName || t('series.unnamed')).slice(0, SERIES_NAME_MAX);
        sid = ensureSeries(saved, makeId(), name, nextSeriesColor(saved.series));
        saved.folderSeries[it.folder] = sid;
        ids = seriesIds();
      }
    }
    if (!sid) {
      sid = ensureSeries(saved, UNSORTED_ID, t('series.unassigned'), UNASSIGNED_COLOR);
      ids = seriesIds();
    }

    const changed = !!prev && (prev.mtime !== it.mtime || prev.size !== it.size);
    const swatches = changed ? undefined : unpackSwatches(prev?.swatches);
    const subjectSwatches = changed ? undefined : unpackSubjectSwatches(prev?.subjectSwatches);
    saved.works[it.path] = {
      ...prev,
      color: changed ? undefined : prev?.color,
      swatches: swatches ? packSwatches(swatches) : undefined,
      subjectSwatches: subjectSwatches !== undefined ? packSwatches(subjectSwatches) : undefined,
      series: sid,
      mtime: it.mtime,
      size: it.size,
      date: it.date,
      ts: it.ts,
      width: it.width,
      height: it.height,
    };
    const w: Work = {
      id: it.path,
      path: it.path,
      mtime: it.mtime,
      size: it.size,
      title: it.title,
      fileName: it.fileName,
      date: it.date ?? formatLocalDate(it.mtime),
      ts: it.ts,
      series: sid,
      bg: saved.works[it.path].color ?? color['color-chip'],
      width: it.width,
      height: it.height,
    };
    if (prev?.customTitle) w.customTitle = prev.customTitle;
    const rating = clampRating(prev?.rating);
    if (rating) w.rating = rating;
    if (swatches) w.swatches = swatches;
    if (subjectSwatches !== undefined) w.subjectSwatches = subjectSwatches;
    if (typeof prev?.pair === 'string') w.pair = prev.pair;
    if (it.raw) w.raw = it.raw;
    works.push(w);
  }

  works.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0) || (a.fileName ?? a.title).localeCompare(b.fileName ?? b.title));
  return { lib: { works, series: saved.series.map((s) => ({ ...s })) }, added };
}

export function applyToSample(lib: Library, saved: SavedLibrary): void {
  if (saved.series.length) lib.series = saved.series.map((s) => ({ ...s }));
  lib.works = lib.works.filter((w) => !saved.works[w.id]?.removed);
  for (const w of lib.works) {
    const sw = saved.works[w.id];
    if (!sw) continue;
    if (sw.series) w.series = sw.series;
    if (sw.customTitle) w.customTitle = sw.customTitle;
    const rating = clampRating(sw.rating);
    if (rating) w.rating = rating;
    if (typeof sw.pair === 'string') w.pair = sw.pair;
  }
}

export function updateSaved(saved: SavedLibrary, lib: Library): void {
  saved.series = lib.series.map((s) => ({ ...s }));
  for (const w of lib.works) {
    const prev = saved.works[w.id] ?? {};
    const next: SavedWork = { ...prev, series: w.series };
    if (w.customTitle?.trim()) next.customTitle = w.customTitle;
    else delete next.customTitle;
    const rating = clampRating(w.rating);
    if (rating) next.rating = rating;
    else delete next.rating;
    if (w.swatches?.length) next.swatches = packSwatches(w.swatches);
    if (w.subjectSwatches !== undefined) next.subjectSwatches = packSwatches(w.subjectSwatches);
    if (w.pair) next.pair = w.pair;
    else delete next.pair;
    if (w.path && w.bg !== color['color-chip']) next.color = w.bg;
    saved.works[w.id] = next;
  }
}
