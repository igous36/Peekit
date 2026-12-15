// Cascading submenus

import { el } from './dom';

const OPEN_DELAY = 120;
const CLOSE_DELAY = 260;
const GAP = 4;
const EDGE = 8;

export class Flyout {
  readonly el: HTMLElement;
  private anchor: HTMLElement | null = null;
  private openTimer = 0;
  private closeTimer = 0;
  onOpen: () => void = () => {};
  child: Flyout | null = null;

  constructor(
    private host: HTMLElement,
    private build: () => Node[],
    private label: () => string,
    extraClass = '',
  ) {
    this.el = el('div', { class: `menu-panel menu-flyout ${extraClass}`.trim(), role: 'menu' });
    this.el.addEventListener('keydown', this.onKey);
    this.el.addEventListener('pointerenter', () => window.clearTimeout(this.closeTimer));
    this.el.addEventListener('pointerleave', () => this.scheduleClose());
    host.append(this.el);
  }

  get isOpen(): boolean {
    return this.el.classList.contains('is-shown');
  }

  private hovered(): boolean {
    return this.el.matches(':hover') || !!this.anchor?.matches(':hover') || !!this.child?.hovered();
  }

  attach(anchor: HTMLElement): void {
    this.anchor = anchor;
    anchor.setAttribute('aria-haspopup', 'menu');
    anchor.setAttribute('aria-expanded', String(this.isOpen));
    anchor.classList.toggle('is-active', this.isOpen);
    anchor.addEventListener('pointerenter', () => {
      window.clearTimeout(this.closeTimer);
      window.clearTimeout(this.openTimer);
      if (!this.isOpen) this.openTimer = window.setTimeout(() => this.open(false), OPEN_DELAY);
    });
    anchor.addEventListener('pointerleave', () => {
      window.clearTimeout(this.openTimer);
      this.scheduleClose();
    });
    anchor.addEventListener('click', () => {
      window.clearTimeout(this.openTimer);
      if (!this.isOpen) this.open(false);
    });
    anchor.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        this.open(true);
      }
    });
  }

  open(focusFirst: boolean): void {
    if (!this.anchor || !this.anchor.isConnected) return;
    window.clearTimeout(this.closeTimer);
    this.onOpen();
    if (!this.isOpen) {
      this.el.setAttribute('aria-label', this.label());
      this.el.replaceChildren(...this.build());
      this.el.classList.add('is-shown');
      this.anchor.setAttribute('aria-expanded', 'true');
      this.anchor.classList.add('is-active');
    }
    this.place();
    if (focusFirst) this.items()[0]?.focus({ preventScroll: true });
  }

  close(): void {
    window.clearTimeout(this.openTimer);
    window.clearTimeout(this.closeTimer);
    this.child?.close();
    if (!this.isOpen) return;
    const hadFocus = this.el.contains(document.activeElement);
    this.el.classList.remove('is-shown');
    this.anchor?.setAttribute('aria-expanded', 'false');
    this.anchor?.classList.remove('is-active');
    if (hadFocus) this.anchor?.focus({ preventScroll: true });
  }

  refresh(): void {
    if (!this.isOpen) return;
    const focused = document.activeElement instanceof HTMLElement && this.el.contains(document.activeElement)
      ? this.items().indexOf(document.activeElement)
      : -1;
    this.el.setAttribute('aria-label', this.label());
    this.el.replaceChildren(...this.build());
    this.place();
    if (focused >= 0) this.items()[focused]?.focus({ preventScroll: true });
    this.child?.refresh();
  }

  items(): HTMLElement[] {
    return [...this.el.querySelectorAll<HTMLElement>('[role^="menuitem"], .ts-stop[aria-checked="true"], .stars .star[tabindex="0"]')];
  }

  private scheduleClose(): void {
    window.clearTimeout(this.closeTimer);
    this.closeTimer = window.setTimeout(() => {
      if (document.documentElement.classList.contains('is-theme-fading')) {
        this.scheduleClose();
        return;
      }
      if (!this.hovered()) this.close();
    }, CLOSE_DELAY);
  }

  private place(): void {
    const a = this.anchor;
    if (!a) return;
    const panel = (a.closest('.menu-panel') as HTMLElement | null) ?? a;
    const hr = this.host.getBoundingClientRect();
    const ar = a.getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    const w = this.el.offsetWidth, h = this.el.offsetHeight;
    let left = pr.right + GAP;
    if (left + w > window.innerWidth - EDGE) left = Math.max(EDGE, pr.left - GAP - w);
    let top = ar.top - 6;
    top = Math.max(EDGE, Math.min(top, window.innerHeight - EDGE - h));
    this.el.style.left = `${Math.round(left - hr.left)}px`;
    this.el.style.top = `${Math.round(top - hr.top)}px`;
    this.child?.isOpen && this.child.place();
  }

  private onKey = (e: KeyboardEvent): void => {
    if (this.child?.el.contains(e.target as Node)) return;
    const items = this.items();
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const d = e.key === 'ArrowDown' ? 1 : -1;
      items[(i + d + items.length) % items.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'Escape') {
      this.close();
      this.anchor?.focus({ preventScroll: true });
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
}
