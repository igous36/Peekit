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
  private scanRevision = 0;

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

  rescan(): Promise<ScanOutcome> {
    return this.scan(this.current, []);
  }

  async import(add: Source[], targetSetId: string): Promise<ScanOutcome> {
    const target = this.sets.find(set => set.id === targetSetId);
    if (!target) throw new Error('Unknown preview set');
    return this.scan(target, add);
  }

  private async scan(target: PreviewSet, additions: Source[]): Promise<ScanOutcome> {
    const revision = ++this.scanRevision;
    // Stage the source list only. Keep the live library and selection intact on I/O failure.
    const draft = { ...target.library, sources: [...target.library.sources] };
    addSources(draft, additions);
    const result = await scanSources(draft.sources, knownMeta(target.library));
    if (this.frozen || revision !== this.scanRevision || !this.sets.includes(target)) {
      throw new Error('Scan superseded');
    }
    const restored = additions.length ? restoreRemoved(target.library, additions) : [];
    target.library.sources = draft.sources;
    const merged = mergeScan(target.library, result.items);
    if (restored.length) {
      const visible = new Set(merged.lib.works.map(work => work.id));
      for (const id of restored) if (visible.has(id)) merged.added.push(id);
    }
    target.count = merged.lib.works.length;
    setCurrent(this.data, target.id);
    this.persist();
    return { ...merged, missing: result.missing };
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
    if (changed) {
      this.scanRevision++;
      this.persist();
    }
    return changed;
  }

  fileInfo(id: string): { mtime: number; size: number } {
    const w = this.saved.works[id];
    return { mtime: w?.mtime ?? 0, size: w?.size ?? 0 };
  }
}
