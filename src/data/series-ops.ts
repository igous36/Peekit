// Series editing: rename, assign, create, titles

import type { Library, Series, Work } from './types';
import { seriesPalette, UNASSIGNED_COLOR } from '../tokens';
import { t } from '../i18n';

export const SERIES_NAME_MAX = 40;

export const UNSORTED_ID = 'unsorted';
export const TITLE_MAX = 60;

export const displayName = (s: Series): string => s.name || t('series.unnamed');

export const displayTitle = (w: Work): string => w.customTitle?.trim() || w.title;

export function renameSeries(lib: Library, seriesId: string, name: string): void {
  const s = lib.series.find((x) => x.id === seriesId);
  if (s) s.name = name.slice(0, SERIES_NAME_MAX);
}

export function setCustomTitle(lib: Library, workIndex: number, title: string): void {
  const w = lib.works[workIndex];
  if (!w) return;
  const v = title.slice(0, TITLE_MAX);
  if (v.trim()) w.customTitle = v;
  else delete w.customTitle;
}

export function assignWork(lib: Library, workIndex: number, seriesId: string): void {
  const w = lib.works[workIndex];
  if (w) w.series = seriesId;
}

export function nextSeriesColor(series: readonly Series[]): string {
  const used = new Set(series.map((s) => s.color.toUpperCase()));
  return seriesPalette.find((c) => !used.has(c.toUpperCase())) ?? seriesPalette[series.length % seriesPalette.length];
}

export function createSeries(lib: Library, workIndex: number, makeId: () => string = newSeriesId): Series {
  const names = new Set(lib.series.map((s) => s.name));
  let k = 1;
  while (names.has(t('series.newName', { n: k }))) k++;
  const s: Series = { id: makeId(), name: t('series.newName', { n: k }), color: nextSeriesColor(lib.series) };
  lib.series.push(s);
  assignWork(lib, workIndex, s.id);
  return s;
}

export function finalizeNames(lib: Library): void {
  for (const s of lib.series) {
    if (!s.name.trim()) s.name = t('series.unnamed');
  }
}

export function visibleSeries(lib: Library): Series[] {
  const inUse = new Set(lib.works.map((w) => w.series));
  return lib.series.filter((s) => inUse.has(s.id));
}

export function ensureUnsorted(lib: Library): string {
  if (!lib.series.some((s) => s.id === UNSORTED_ID)) {
    lib.series.push({ id: UNSORTED_ID, name: t('series.unassigned'), color: UNASSIGNED_COLOR });
  }
  return UNSORTED_ID;
}

export function removeWorks(lib: Library, ids: ReadonlySet<string>): string[] {
  const removed = lib.works.filter((w) => ids.has(w.id)).map((w) => w.id);
  if (removed.length) lib.works = lib.works.filter((w) => !ids.has(w.id));
  return removed;
}

export function deleteSeries(lib: Library, seriesId: string, withWorks: boolean): string[] {
  let removed: string[] = [];
  if (withWorks) {
    removed = removeWorks(lib, new Set(lib.works.filter((w) => w.series === seriesId).map((w) => w.id)));
  } else {
    if (seriesId === UNSORTED_ID) return [];
    const members = lib.works.filter((w) => w.series === seriesId);
    if (members.length) {
      const to = ensureUnsorted(lib);
      for (const w of members) w.series = to;
    }
  }
  lib.series = lib.series.filter((s) => s.id !== seriesId);
  return removed;
}

export interface EditSnapshot {
  series: Series[];
  works: Map<string, { series: string; customTitle?: string }>;
}

export function snapshotEdit(lib: Library): EditSnapshot {
  return {
    series: lib.series.map((s) => ({ ...s })),
    works: new Map(lib.works.map((w) => [w.id, { series: w.series, customTitle: w.customTitle }])),
  };
}

export function restoreEdit(lib: Library, snap: EditSnapshot): void {
  lib.series = snap.series.map((s) => ({ ...s }));
  for (const w of lib.works) {
    const s = snap.works.get(w.id);
    if (!s) continue;
    w.series = s.series;
    if (s.customTitle) w.customTitle = s.customTitle;
    else delete w.customTitle;
  }
}

export function editChanged(snap: EditSnapshot, lib: Library): boolean {
  if (snap.series.length !== lib.series.length) return true;
  for (let i = 0; i < lib.series.length; i++) {
    const a = snap.series[i], b = lib.series[i];
    if (a.id !== b.id || a.name !== b.name || a.color !== b.color) return true;
  }
  for (const w of lib.works) {
    const s = snap.works.get(w.id);
    if (!s) continue;
    if (s.series !== w.series || (s.customTitle ?? '') !== (w.customTitle ?? '')) return true;
  }
  return false;
}

export function newSeriesId(): string {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
