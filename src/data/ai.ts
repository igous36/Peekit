// Frontend wrapper for AI image search

import { invoke, isTauri } from '@tauri-apps/api/core';

export interface AiStatus {
  supported: boolean;
  phase: 'missing' | 'downloading' | 'ready';
  got: number;
  total: number;
  error: string | null;
  indexed: number;
  scope: number;
  indexing: boolean;
}

export interface AiScopeItem {
  id: string;
  path: string;
  mtime: number;
  size: number;
}

export interface AiHit {
  id: string;
  score: number;
}

const OFF: AiStatus = { supported: false, phase: 'missing', got: 0, total: 0, error: null, indexed: 0, scope: 0, indexing: false };

export class AiSearch {
  status: AiStatus = OFF;
  private listeners = new Set<(s: AiStatus) => void>();
  private gen = 0;
  private ids: string[] = [];
  private scopeKey = '';

  async init(): Promise<void> {
    if (!isTauri()) return;
    try {
      this.set(await invoke<AiStatus>('ai_status'));
      const { listen } = await import('@tauri-apps/api/event');
      await listen<AiStatus>('ai-status', (e) => this.set(e.payload));
    } catch {
    }
  }

  private set(s: AiStatus): void {
    this.status = s;
    for (const fn of this.listeners) fn(s);
  }

  onChange(fn: (s: AiStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get ready(): boolean {
    return this.status.supported && this.status.phase === 'ready';
  }

  install(): void {
    void invoke('ai_install').catch(() => {});
  }

  cancel(): void {
    void invoke('ai_cancel').catch(() => {});
  }

  remove(): Promise<void> {
    return invoke('ai_remove');
  }

  async setScope(items: readonly AiScopeItem[]): Promise<void> {
    if (!this.status.supported) return;
    const key = items.map((it) => `${it.id}\u0000${it.mtime}\u0000${it.size}`).join('\u0001');
    if (key === this.scopeKey) return;
    this.scopeKey = key;
    const ids = items.map((it) => it.id);
    const gen = await invoke<number>('ai_scope', { items: items.map(({ path, mtime, size }) => ({ path, mtime, size })) });
    if (key !== this.scopeKey) return;
    this.gen = gen;
    this.ids = ids;
  }

  async search(text: string, k: number): Promise<AiHit[] | null> {
    if (!this.ready || !text.trim()) return null;
    return this.map(invoke('ai_search', { gen: this.gen, text: text.trim(), k }));
  }

  async similar(item: Omit<AiScopeItem, 'id'>, k: number): Promise<AiHit[] | null> {
    if (!this.ready) return null;
    return this.map(invoke('ai_similar', { gen: this.gen, item, k }));
  }

  probeMode(): Promise<string> {
    return isTauri() ? invoke<string>('ai_probe').catch(() => '') : Promise.resolve('');
  }

  warm(): void {
    if (this.ready) void invoke('ai_warm').catch(() => {});
  }

  private async map(p: Promise<unknown>): Promise<AiHit[] | null> {
    const gen = this.gen, ids = this.ids;
    try {
      const hits = (await p) as { i: number; score: number }[];
      if (gen !== this.gen) return null;
      return hits.map((h) => ({ id: ids[h.i], score: h.score })).filter((h) => h.id !== undefined);
    } catch (e) {
      if (String(e).includes('stale') || String(e).includes('not-ready')) return null;
      throw e;
    }
  }
}
