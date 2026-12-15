// Preview sets: independent libraries in one file

import { addSources, emptySaved, parseSaved, type SavedLibrary } from './library';
import { t } from '../i18n';

export const SETS_VERSION = 3;
export const SET_NAME_MAX = 24;

export interface PreviewSet {
  id: string;
  name: string;
  createdAt: number;
  count: number;
  library: SavedLibrary;
}

export interface SavedSets {
  version: number;
  current: string;
  sets: PreviewSet[];
}

export function newSetId(): string {
  return 'set-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

function makeSet(name: string, makeId: () => string, library: SavedLibrary = emptySaved()): PreviewSet {
  return { id: makeId(), name: name.slice(0, SET_NAME_MAX), createdAt: Date.now(), count: 0, library };
}

export function parseSets(raw: unknown): SavedSets | null {
  if (!isObj(raw) || raw.version !== SETS_VERSION || !Array.isArray(raw.sets) || typeof raw.current !== 'string') return null;
  const sets: PreviewSet[] = [];
  for (const s of raw.sets) {
    if (!isObj(s) || typeof s.id !== 'string' || typeof s.name !== 'string') return null;
    const library = parseSaved(s.library);
    if (!library) return null;
    sets.push({
      id: s.id,
      name: s.name,
      createdAt: typeof s.createdAt === 'number' ? s.createdAt : 0,
      count: typeof s.count === 'number' ? s.count : Object.keys(library.works).length,
      library,
    });
  }
  if (sets.length === 0) return null;
  const current = sets.some((s) => s.id === raw.current) ? raw.current : sets[0].id;
  return { version: SETS_VERSION, current, sets };
}

export function loadSets(rawSets: unknown, rawLegacy: unknown, makeId: () => string = newSetId): SavedSets {
  const v3 = parseSets(rawSets);
  if (v3) return v3;
  const legacy = parseSaved(rawLegacy);
  const first = makeSet(t('sets.defaultName'), makeId, legacy ?? emptySaved());
  if (legacy) first.count = Object.keys(legacy.works).length;
  return { version: SETS_VERSION, current: first.id, sets: [first] };
}

export function currentSet(s: SavedSets): PreviewSet {
  return s.sets.find((x) => x.id === s.current) ?? s.sets[0];
}

export function uniqueSetName(s: SavedSets, base: string): string {
  const b = base.trim().slice(0, SET_NAME_MAX) || t('sets.newName');
  const names = new Set(s.sets.map((x) => x.name));
  if (!names.has(b)) return b;
  for (let k = 2; ; k++) {
    const suffix = ` ${k}`;
    const name = b.slice(0, SET_NAME_MAX - suffix.length) + suffix;
    if (!names.has(name)) return name;
  }
}

export function createSet(s: SavedSets, name?: string, makeId: () => string = newSetId): PreviewSet {
  const set = makeSet(uniqueSetName(s, name ?? t('sets.newName')), makeId);
  s.sets.push(set);
  return set;
}

export function duplicateSet(s: SavedSets, id: string, makeId: () => string = newSetId): PreviewSet | null {
  const i = s.sets.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const src = s.sets[i];
  const copy: PreviewSet = {
    id: makeId(),
    name: uniqueSetName(s, t('sets.copyName', { name: src.name })),
    createdAt: Date.now(),
    count: src.count,
    library: structuredClone(src.library),
  };
  s.sets.splice(i + 1, 0, copy);
  return copy;
}

export function mergeSets(s: SavedSets, ids: readonly string[]): PreviewSet | null {
  const picked = s.sets.filter((x) => ids.includes(x.id));
  if (picked.length < 2) return null;
  const [dst, ...rest] = picked;
  const lib = dst.library;
  for (const src of rest) {
    addSources(lib, src.library.sources.map((x) => ({ ...x })));
    for (const sr of src.library.series) if (!lib.series.some((x) => x.id === sr.id)) lib.series.push({ ...sr });
    for (const [k, v] of Object.entries(src.library.folderSeries)) if (!(k in lib.folderSeries)) lib.folderSeries[k] = v;
    for (const [p, w] of Object.entries(src.library.works)) {
      const have = lib.works[p];
      if (!have || (have.removed && !w.removed)) lib.works[p] = structuredClone(w);
    }
  }
  dst.count = Object.values(lib.works).filter((w) => !w.removed).length;
  if (rest.some((x) => x.id === s.current)) s.current = dst.id;
  s.sets = s.sets.filter((x) => !rest.includes(x));
  return dst;
}

export function renameSet(s: SavedSets, id: string, name: string): boolean {
  const set = s.sets.find((x) => x.id === id);
  const v = name.trim().slice(0, SET_NAME_MAX);
  if (!set || !v || v === set.name) return false;
  set.name = v;
  return true;
}

export function setCurrent(s: SavedSets, id: string): boolean {
  if (!s.sets.some((x) => x.id === id) || s.current === id) return false;
  s.current = id;
  return true;
}

export function deleteSet(s: SavedSets, id: string, makeId: () => string = newSetId): boolean {
  const i = s.sets.findIndex((x) => x.id === id);
  if (i < 0) return false;
  s.sets.splice(i, 1);
  if (s.sets.length === 0) s.sets.push(makeSet(t('sets.defaultName'), makeId));
  if (s.current !== id) return false;
  s.current = s.sets[Math.min(i, s.sets.length - 1)].id;
  return true;
}

export function nameFromSources(paths: readonly string[], kind: 'file' | 'folder'): string | undefined {
  if (kind !== 'folder' || paths.length !== 1) return undefined;
  const parts = paths[0].replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || undefined;
}
