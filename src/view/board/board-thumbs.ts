// Mood board thumbnails

import type { BoardItem } from '../../data/boards';

const MAX_ACTIVE = 3;

type Size = 'mini' | 'full';

export class BoardThumbs {
  private urls = new Map<string, string>();
  private state = new Map<string, 'loading' | 'failed'>();
  private queue: { it: BoardItem; size: Size }[] = [];
  private active = 0;
  private timer = 0;

  constructor(
    private make: ((it: BoardItem, size: Size) => Promise<{ url: string; color: string | null }>) | null,
    private known: (path: string) => string | undefined,
    private ready: () => void,
  ) {}

  url(it: BoardItem, mini = false): string | undefined {
    const p = it.path;
    if (!p) return undefined;
    const size: Size = mini ? 'mini' : 'full';
    const key = mini ? `${p}\u0000mini` : p;
    let u = this.urls.get(key);
    if (!u && !mini) {
      u = this.known(p);
      if (u) this.urls.set(key, u);
    }
    if (u) return u;
    if (this.make && !this.state.has(key)) {
      this.state.set(key, 'loading');
      this.queue.push({ it, size });
      this.pump();
    }
    return undefined;
  }

  private pump(): void {
    while (this.make && this.active < MAX_ACTIVE && this.queue.length) {
      const { it, size } = this.queue.shift()!;
      const p = it.path!;
      const key = size === 'mini' ? `${p}\u0000mini` : p;
      this.active++;
      this.make(it, size)
        .then(
          (r) => {
            this.urls.set(key, r.url);
            this.state.delete(key);
            if (r.color && !it.color) it.color = r.color;
          },
          () => this.state.set(key, 'failed'),
        )
        .finally(() => {
          this.active--;
          this.pump();
          this.notify();
        });
    }
  }

  private notify(): void {
    if (this.timer) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.ready();
    }, 60);
  }
}
