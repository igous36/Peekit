// AI 搜图（2026-11-29，附加模块，Rust 端在 src-tauri/src/ai/）：前端这边只是一层薄封装。
//
// - 状态：Rust 有变化就发 ai-status 事件（下载进度、建索引进度），这里存一份最新的，订阅者跟着刷新
// - 范围：当前预览集的全部作品（不管筛选）交给 Rust（setScope），它在后台给没算过的建索引；
//   搜索结果是范围里的序号，这里换回作品 id。范围换了，之前发出去、还没回来的搜索结果作废
// - 浏览器调试（npm run dev）没有 Tauri：supported = false，所有入口都不显示
import { invoke, isTauri } from '@tauri-apps/api/core';

export interface AiStatus {
  supported: boolean;
  phase: 'missing' | 'downloading' | 'ready';
  /** 下载进度（字节） */
  got: number;
  total: number;
  error: string | null;
  /** 当前范围里已经建好索引的幅数、能建的幅数 */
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
      /* 拿不到就当没有这个功能 */
    }
  }

  private set(s: AiStatus): void {
    this.status = s;
    for (const fn of this.listeners) fn(s);
  }

  /** 订阅状态变化，返回取消订阅 */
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

  /** 搜索和建索引的范围。作品没变（同样的 id 和文件信息）就不重发 */
  async setScope(items: readonly AiScopeItem[]): Promise<void> {
    if (!this.status.supported) return;
    const key = items.map((it) => `${it.id}\u0000${it.mtime}\u0000${it.size}`).join('\u0001');
    if (key === this.scopeKey) return;
    this.scopeKey = key;
    const ids = items.map((it) => it.id);
    const gen = await invoke<number>('ai_scope', { items: items.map(({ path, mtime, size }) => ({ path, mtime, size })) });
    // 等待期间又换了范围：以后来的为准
    if (key !== this.scopeKey) return;
    this.gen = gen;
    this.ids = ids;
  }

  /** 按文字描述搜；范围换了（结果作废）或没装好返回 null */
  async search(text: string, k: number): Promise<AiHit[] | null> {
    if (!this.ready || !text.trim()) return null;
    return this.map(invoke('ai_search', { gen: this.gen, text: text.trim(), k }));
  }

  /** 找和这一幅相似的（不含它自己）；它不在范围里（情绪板上的照片）也行 */
  async similar(item: Omit<AiScopeItem, 'id'>, k: number): Promise<AiHit[] | null> {
    if (!this.ready) return null;
    return this.map(invoke('ai_similar', { gen: this.gen, item, k }));
  }

  /** 自测模式（环境变量 PEEKIT_AI_PROBE），没设是空字符串 */
  probeMode(): Promise<string> {
    return isTauri() ? invoke<string>('ai_probe').catch(() => '') : Promise.resolve('');
  }

  /** 提前加载文字模型（打开命令面板时） */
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
