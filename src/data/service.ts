// Library service: import, rescan, save and preview sets

import type { Library } from './types';
import type { LibraryStore } from './persist';
import {
  addSources, knownMeta, markRemoved, mergeScan, restoreRemoved, updateSaved, type SavedLibrary, type Source,
} from './library';
import type { MonthShowcaseOverride } from '../engine/showcase';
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

  async rescan(): Promise<ScanOutcome> {
    const result = await this.scan(this.current, []);
    if (!result) throw new Error('Scan superseded');
    return result;
  }

  // 扫描期间界面和自动保存仍属于原预览集。调用方确认结果仍有效后再切换。
  async import(add: Source[], targetSetId: string): Promise<ScanOutcome | null> {
    const target = this.sets.find((s) => s.id === targetSetId);
    if (!target) return null;
    const result = await this.scan(target, add);
    return this.sets.includes(target) ? result : null;
  }

  private async scan(set: PreviewSet, add: Source[]): Promise<ScanOutcome | null> {
    if (this.frozen) return null;
    const revision = ++this.scanRevision;
    const staged = { ...set.library, sources: [...set.library.sources] };
    if (add.length) addSources(staged, add);
    const r = await scanSources(staged.sources, knownMeta(set.library));
    // Never mutate the live set from a superseded or deleted scan, including after freeze.
    if (this.frozen || revision !== this.scanRevision || !this.sets.includes(set)) return null;
    if (add.length) addSources(set.library, add);
    const back = add.length ? restoreRemoved(set.library, add) : [];
    const m = mergeScan(set.library, r.items);
    if (back.length) {
      const have = new Set(m.lib.works.map((w) => w.id));
      m.added = m.added.concat(back.filter((id) => have.has(id)));
    }
    set.count = m.lib.works.length;
    this.persist();
    return { ...m, missing: r.missing };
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
    if (changed) this.scanRevision++;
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

  monthShowcase(): Readonly<Record<string, MonthShowcaseOverride>> {
    return this.saved.monthShowcase ?? {};
  }

  setMonthShowcase(key: string, override: MonthShowcaseOverride | null): void {
    if (this.frozen) return;
    if (!override) {
      if (this.saved.monthShowcase) {
        delete this.saved.monthShowcase[key];
        if (!Object.keys(this.saved.monthShowcase).length) delete this.saved.monthShowcase;
      }
    } else {
      this.saved.monthShowcase ??= {};
      this.saved.monthShowcase[key] = override;
    }
    this.persist();
  }

  clearYearShowcase(year: number): void {
    if (this.frozen || !this.saved.monthShowcase) return;
    const prefix = `${year}-`;
    let changed = false;
    for (const k of Object.keys(this.saved.monthShowcase)) {
      if (k.startsWith(prefix)) {
        delete this.saved.monthShowcase[k];
        changed = true;
      }
    }
    if (!Object.keys(this.saved.monthShowcase).length) delete this.saved.monthShowcase;
    if (changed) this.persist();
  }
}
