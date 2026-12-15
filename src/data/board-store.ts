// Mood board persistence

import type { LibraryStore } from './persist';
import type { Board, SavedBoards } from './boards';

const SAVE_DELAY_MS = 600;

export class BoardStore {
  private timer = 0;
  private frozen = false;

  constructor(readonly data: SavedBoards, private store: LibraryStore | null) {}

  get boards(): Board[] {
    return this.data.boards;
  }

  byId(id: string | null | undefined): Board | undefined {
    return id ? this.data.boards.find((b) => b.id === id) : undefined;
  }

  freeze(): void {
    this.frozen = true;
    window.clearTimeout(this.timer);
  }

  saveSoon(): void {
    if (this.frozen) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.saveNow(), SAVE_DELAY_MS);
  }

  saveNow(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
    if (!this.frozen) this.store?.saveBoards(this.data);
  }

  async flush(): Promise<void> {
    if (this.timer) this.saveNow();
    await this.store?.flush();
  }
}
