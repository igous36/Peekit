// Local persistence via tauri-plugin-store or localStorage

import { isTauri } from '@tauri-apps/api/core';
import type { SavedSets } from './sets';
import type { SavedBoards } from './boards';
import { notifyBoardsSaved } from './tauri-io';

export const STORE_FILE = 'library.json';
const SETS_KEY = 'sets';
const LEGACY_KEY = 'library';
const BOARDS_KEY = 'boards';
const LOCAL_SETS = 'peekit:sets';
const LOCAL_LEGACY = 'peekit:library';
const LOCAL_BOARDS = 'peekit:boards';

export interface StoredData {
  sets: unknown;
  legacy: unknown;
  boards: unknown;
}

export interface LibraryStore {
  load(): Promise<StoredData>;
  save(data: SavedSets): void;
  saveBoards(data: SavedBoards): void;
  flush(): Promise<void>;
}

class TauriLibraryStore implements LibraryStore {
  private store: Promise<import('@tauri-apps/plugin-store').Store> | null = null;

  private open() {
    if (!this.store) {
      this.store = import('@tauri-apps/plugin-store').then((m) => m.load(STORE_FILE, { autoSave: 100, defaults: {} }));
    }
    return this.store;
  }

  async load(): Promise<StoredData> {
    const st = await this.open();
    return { sets: await st.get(SETS_KEY), legacy: await st.get(LEGACY_KEY), boards: await st.get(BOARDS_KEY) };
  }

  private pending: Promise<void> = Promise.resolve();

  save(data: SavedSets): void {
    const prev = this.pending;
    this.pending = this.open()
      .then(async (st) => {
        await prev;
        await st.set(SETS_KEY, data);
      })
      .catch((err) => console.error('保存预览集失败', err));
  }

  saveBoards(data: SavedBoards): void {
    const prev = this.pending;
    this.pending = this.open()
      .then(async (st) => {
        await prev;
        await st.set(BOARDS_KEY, data);
        notifyBoardsSaved();
      })
      .catch((err) => console.error('保存情绪板失败', err));
  }

  async flush(): Promise<void> {
    await this.pending;
    if (this.store) await (await this.store).save();
  }
}

class LocalLibraryStore implements LibraryStore {
  async load(): Promise<StoredData> {
    const read = (k: string) => {
      try {
        const raw = localStorage.getItem(k);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    };
    return { sets: read(LOCAL_SETS), legacy: read(LOCAL_LEGACY), boards: read(LOCAL_BOARDS) };
  }

  save(data: SavedSets): void {
    try {
      localStorage.setItem(LOCAL_SETS, JSON.stringify(data));
    } catch {
    }
  }

  saveBoards(data: SavedBoards): void {
    try {
      localStorage.setItem(LOCAL_BOARDS, JSON.stringify(data));
    } catch {
    }
  }

  async flush(): Promise<void> {
  }
}

export function createLibraryStore(): LibraryStore {
  return isTauri() ? new TauriLibraryStore() : new LocalLibraryStore();
}
