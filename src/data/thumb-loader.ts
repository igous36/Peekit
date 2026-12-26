// Thumbnail queue prioritized by distance

import type { Work } from './types';

export interface ThumbResult {
  url: string;
  color: string | null;
}

export const THUMB_CONCURRENCY = 3;
export const PREFETCH_RADIUS = 1500;

export class ThumbLoader {
  private works: readonly Work[] = [];
  private cur = 0;
  private priority: readonly number[] = [];
  private reach = 0;
  private inflight = new Set<string>();

  constructor(
    private request: (w: Work) => Promise<ThumbResult>,
    private onSettled: (w: Work) => void,
    private concurrency = THUMB_CONCURRENCY,
    private radius = PREFETCH_RADIUS,
  ) {}

  update(works: readonly Work[], cur: number, priority: readonly number[] = []): void {
    if (works !== this.works || cur !== this.cur) this.reach = 0;
    this.works = works;
    this.cur = cur;
    this.priority = priority;
    this.pump();
  }

  get busy(): number {
    return this.inflight.size;
  }

  private wanted(w: Work | undefined): w is Work {
    return !!w && !!w.path && !w.thumb && !w.broken && !this.inflight.has(w.id);
  }

  private next(): Work | null {
    for (const i of this.priority) {
      const w = this.works[i];
      if (this.wanted(w)) return w;
    }
    const n = this.works.length;
    const limit = Math.min(this.radius, n);
    for (let d = this.reach; d <= limit; d++) {
      const a = this.works[this.cur - d];
      if (this.wanted(a)) {
        this.reach = d;
        return a;
      }
      const b = d > 0 ? this.works[this.cur + d] : undefined;
      if (this.wanted(b)) {
        this.reach = d;
        return b;
      }
    }
    this.reach = limit + 1;
    return null;
  }

  private pump(): void {
    while (this.inflight.size < this.concurrency) {
      const w = this.next();
      if (!w) return;
      const works = this.works;
      this.inflight.add(w.id);
      this.request(w)
        .then((r) => {
          w.thumb = r.url;
          if (r.color) w.bg = r.color;
        })
        .catch((err) => {
          console.warn('缩略图生成失败', w.path, err);
          w.broken = true;
        })
        .finally(() => {
          this.inflight.delete(w.id);
          // 换库或重扫时同路径可能已经指向新对象，重新检查曾被旧请求占用的下标。
          if (works !== this.works) this.reach = 0;
          if (works === this.works || this.works.includes(w)) this.onSettled(w);
          this.pump();
        });
    }
  }
}
