// Backfills dominant colors for color filtering

import type { Work } from './types';
import type { Swatch } from '../engine/swatches';

const CONCURRENCY = 3;

export class ColorIndex {
  private run = 0;
  private failed = new Set<string>();

  constructor(private analyze: (w: Work) => Promise<Swatch[] | null>) {}

  missing(works: readonly Work[]): Work[] {
    return works.filter((w) => !w.swatches && !this.failed.has(w.id));
  }

  cancel(): void {
    this.run++;
  }

  async fill(works: readonly Work[], progress: (done: number, total: number) => void): Promise<boolean> {
    const id = ++this.run;
    const todo = this.missing(works);
    const total = todo.length;
    let next = 0, done = 0;
    progress(0, total);
    const worker = async (): Promise<void> => {
      while (id === this.run && next < todo.length) {
        const w = todo[next++];
        let s: Swatch[] | null = null;
        try {
          s = await this.analyze(w);
        } catch {
          s = null;
        }
        if (id !== this.run) return;
        if (s && s.length) w.swatches = s;
        else this.failed.add(w.id);
        done++;
        progress(done, total);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));
    return id === this.run;
  }
}
