// Star rating control

import { MAX_RATING, clampRating } from '../engine/rating';
import { onLangChange } from '../i18n';
import { el, svgIcon, ICON_STAR } from './dom';

export interface StarRowOptions {
  label: (n: number) => string;
  onPick: (n: number) => void;
  size?: number;
  cls?: string;
}

export class StarRow {
  readonly root: HTMLElement;
  private stars: HTMLButtonElement[] = [];
  private value = 0;
  private hover = 0;
  private tabbable = true;
  private focusN = 0;

  constructor(private opts: StarRowOptions) {
    this.root = el('div', { class: `stars ${opts.cls ?? ''}`.trim(), role: 'group' });
    for (let n = 1; n <= MAX_RATING; n++) {
      const b = el('button', { type: 'button', class: 'star', 'data-n': n, tabindex: -1 }, [svgIcon(ICON_STAR, opts.size ?? 16)]);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.opts.onPick(n);
      });
      b.addEventListener('pointerenter', () => this.preview(n));
      b.addEventListener('keydown', (e) => this.onKey(e, n));
      b.addEventListener('focus', () => {
        this.focusN = n;
        this.paint();
      });
      this.stars.push(b);
      this.root.append(b);
    }
    this.root.addEventListener('pointerleave', () => this.preview(0));
    this.root.addEventListener('focusout', (e) => {
      if (this.root.contains(e.relatedTarget as Node | null)) return;
      this.focusN = 0;
      this.paint();
    });
    this.relabel();
    this.paint();
    onLangChange(() => this.relabel());
  }

  get rating(): number {
    return this.value;
  }

  set(v: number): void {
    const r = clampRating(v);
    if (r === this.value) return;
    this.value = r;
    this.paint();
  }

  relabel(): void {
    this.stars.forEach((b, i) => {
      const s = this.opts.label(i + 1);
      b.setAttribute('aria-label', s);
      b.title = s;
    });
  }

  setTabbable(on: boolean): void {
    if (on === this.tabbable) return;
    this.tabbable = on;
    this.paint();
  }

  private preview(n: number): void {
    if (n === this.hover) return;
    this.hover = n;
    this.paint();
  }

  private paint(): void {
    const roving = this.focusN || Math.max(1, this.value);
    this.stars.forEach((b, i) => {
      const n = i + 1;
      b.classList.toggle('is-on', n <= this.value);
      b.classList.toggle('is-preview', this.hover > 0 && n <= this.hover && n > this.value);
      b.classList.toggle('is-dim', this.hover > 0 && n > this.hover && n <= this.value);
      b.setAttribute('aria-pressed', String(n <= this.value));
      b.tabIndex = this.tabbable && n === roving ? 0 : -1;
    });
  }

  private onKey(e: KeyboardEvent, n: number): void {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const to = Math.max(1, Math.min(MAX_RATING, n + step));
    this.stars[to - 1].focus();
  }
}
