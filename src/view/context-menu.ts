// Context menu

import { el, svgIcon, type Icon } from './dom';

export interface CtxAction {
  label: string;
  icon?: Icon;
  dot?: string;
  danger?: boolean;
  disabled?: boolean;
  trail?: string;
  run: () => void;
}

export type CtxItem = CtxAction | 'divider' | { caption: string };

const MARGIN = 8;

export function menuPoint(e: MouseEvent, fallback: Element): { x: number; y: number } {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
  const r = fallback.getBoundingClientRect();
  return { x: r.left + Math.min(24, r.width / 2), y: r.bottom };
}

export class ContextMenu {
  readonly root: HTMLElement;
  private open = false;
  private returnFocus: HTMLElement | null = null;
  private onClose: ((chosen: boolean) => void) | null = null;
  private chosen = false;

  constructor() {
    this.root = el('div', { class: 'ctx-menu menu-panel', role: 'menu', hidden: true });
    this.root.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.open && !this.root.contains(e.target as Node)) this.close(false);
      },
      true,
    );
    document.addEventListener(
      'keydown',
      (e) => {
        if (!this.open || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        this.close(true);
      },
      true,
    );
    window.addEventListener('blur', () => this.close(false));
    window.addEventListener('resize', () => this.close(false));
    document.addEventListener(
      'wheel',
      (e) => {
        if (!this.root.contains(e.target as Node)) this.close(false);
      },
      { capture: true, passive: true },
    );
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(items: CtxItem[], x: number, y: number, label: string, onClose?: (chosen: boolean) => void): void {
    const nodes: HTMLElement[] = [];
    for (const it of items) {
      if (it === 'divider') nodes.push(el('div', { class: 'menu-divider', role: 'separator' }));
      else if ('caption' in it) nodes.push(el('div', { class: 'menu-caption ctx-caption', 'aria-hidden': 'true', title: it.caption }, [it.caption]));
      else nodes.push(this.item(it));
    }
    const cleaned = nodes.filter((n, i, arr) => {
      if (!n.classList.contains('menu-divider')) return true;
      const prev = arr.slice(0, i).reverse().find((x) => !x.classList.contains('ctx-caption'));
      const next = arr[i + 1];
      return !!prev && !prev.classList.contains('menu-divider') && !!next;
    });
    if (!cleaned.some((n) => n.getAttribute('role') === 'menuitem')) {
      onClose?.(false);
      return;
    }
    if (this.open && this.onClose) {
      const cb = this.onClose;
      this.onClose = null;
      cb(false);
    }
    this.onClose = onClose ?? null;
    this.chosen = false;

    this.returnFocus = this.open ? this.returnFocus : (document.activeElement as HTMLElement | null);
    this.root.replaceChildren(...cleaned);
    this.root.setAttribute('aria-label', label);
    this.root.hidden = false;
    this.root.classList.remove('is-shown');
    this.root.style.left = '0px';
    this.root.style.top = '0px';
    const r = this.root.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const left = x + r.width + MARGIN > vw ? Math.max(MARGIN, x - r.width) : x;
    const top = y + r.height + MARGIN > vh ? Math.max(MARGIN, y - r.height) : y;
    this.root.style.left = `${Math.round(left)}px`;
    this.root.style.top = `${Math.round(top)}px`;
    this.root.style.transformOrigin = `${left < x ? '100%' : '0'} ${top < y ? '100%' : '0'}`;
    void this.root.offsetWidth;
    this.root.classList.add('is-shown');
    this.open = true;
    this.items()[0]?.focus({ preventScroll: true });
  }

  close(restoreFocus = true): void {
    if (!this.open) return;
    this.open = false;
    this.root.classList.remove('is-shown');
    this.root.hidden = true;
    this.root.replaceChildren();
    const cb = this.onClose;
    this.onClose = null;
    cb?.(this.chosen);
    const back = this.returnFocus;
    this.returnFocus = null;
    if (restoreFocus && back && document.contains(back)) back.focus({ preventScroll: true });
  }

  private item(a: CtxAction): HTMLElement {
    const lead = a.dot ? [el('span', { class: 'dot', style: `background:${a.dot}` })] : a.icon ? [svgIcon(a.icon, 16)] : [];
    const children: Node[] = [el('span', { class: 'menu-lead' }, lead)];
    children.push(el('span', { class: 'menu-label' }, [a.label]));
    if (a.trail) children.push(el('span', { class: 'menu-count' }, [a.trail]));
    const b = el('button', {
      type: 'button',
      class: `menu-item${a.danger ? ' menu-item--danger' : ''}`,
      role: 'menuitem',
    }, children);
    if (a.disabled) {
      b.disabled = true;
      b.setAttribute('aria-disabled', 'true');
    }
    b.addEventListener('click', () => {
      this.chosen = true;
      this.close(true);
      a.run();
    });
    return b;
  }

  private items(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')];
  }

  private onKey(e: KeyboardEvent): void {
    const items = this.items();
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      this.close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      items[(i + d + items.length) % items.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
    }
  }
}
