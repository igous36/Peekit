// Library service: import, rescan, save and preview sets

import type { Library } from './types';
import type { LibraryStore } from './persist';
import {
  addSources, knownMeta, markRemoved, mergeScan, restoreRemoved, updateSaved, type SavedLibrary, type Source,
} from './library';
import {
  createSet, currentSet, deleteSet, duplicateSet, mergeSets, renameSet, setCurrent, type PreviewSet, type SavedSets,
} from './sets';
import { scanSources } from './tauri-io';

export interface ScanOutcome {
  lib: Library;
  added: string[];
  missing: string[];
}

export class LibraryService {
  private frozen = false;

  constructor(
    readonly data: SavedSets,
    private store: LibraryStore | null,
    readonly desktop: boolean,
  ) {}

  get current(): PreviewSet {
    return currentSet(this.data);
  }

  get sets(): readonly PreviewSet[] {
    return this.data.sets;
  }

  get saved(): SavedLibrary {
    return this.current.library;
  }

  freeze(): void {
    this.frozen = true;
  }

  private persist(): void {
    if (!this.frozen) this.store?.save(this.data);
  }

  noteCount(n: number): void {
    this.current.count = n;
  }

  async flush(): Promise<void> {
    await this.store?.flush();
  }

  save(lib: Library): void {
    if (this.frozen) return;
    updateSaved(this.saved, lib);
    this.current.count = lib.works.length;
    this.persist();
  }

  async rescan(): Promise<ScanOutcome> {
    const set = this.current;
    const r = await scanSources(set.library.sources, knownMeta(set.library));
    const m = mergeScan(set.library, r.items);
    set.count = m.lib.works.length;
    this.persist();
    return { ...m, missing: r.missing };
  }

  async import(add: Source[], targetSetId: string): Promise<ScanOutcome> {
    setCurrent(this.data, targetSetId);
    addSources(this.saved, add);
    const back = restoreRemoved(this.saved, add);
    const r = await this.rescan();
    if (back.length) {
      const have = new Set(r.lib.works.map((w) => w.id));
      r.added = [...r.added, ...back.filter((id) => have.has(id))];
    }
    return r;
  }

  removeWorks(ids: readonly string[], lib: Library): void {
    if (this.frozen || !ids.length) return;
    markRemoved(this.saved, ids);
    this.save(lib);
  }

  restoreWorks(ids: readonly string[], lib: Library): void {
    if (this.frozen) return;
    for (const id of ids) delete this.saved.works[id]?.removed;
    this.save(lib);
  }

  createSet(name?: string): PreviewSet {
    const s = createSet(this.data, name);
    this.persist();
    return s;
  }

  duplicateSet(id: string): PreviewSet | null {
    const s = duplicateSet(this.data, id);
    if (s) this.persist();
    return s;
  }

  mergeSets(ids: readonly string[]): PreviewSet | null {
    const s = mergeSets(this.data, ids);
    if (s) this.persist();
    return s;
  }

  renameSet(id: string, name: string): boolean {
    const ok = renameSet(this.data, id, name);
    if (ok) this.persist();
    return ok;
  }

  deleteSet(id: string): boolean {
    const changed = deleteSet(this.data, id);
    this.persist();
    return changed;
  }

  switchTo(id: string): boolean {
    const changed = setCurrent(this.data, id);
    if (changed) this.persist();
    return changed;
  }

  fileInfo(id: string): { mtime: number; size: number } {
    const w = this.saved.works[id];
    return { mtime: w?.mtime ?? 0, size: w?.size ?? 0 };
  }
}
