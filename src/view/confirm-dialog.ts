// Confirm dialog

import { t } from '../i18n';
import { el } from './dom';

export interface ConfirmOptions {
  title: string;
  confirmLabel?: string;
}

export class ConfirmDialog {
  readonly root: HTMLElement;
  private title: HTMLElement;
  private ok: HTMLButtonElement;
  private cancel: HTMLButtonElement;
  private onConfirm: (() => void) | null = null;
  private returnFocus: HTMLElement | null = null;
  private closeTimer = 0;

  constructor() {
    this.title = el('h2', { id: 'confirm-title', class: 'confirm-title' });
    this.cancel = el('button', { type: 'button', class: 'about-btn confirm-btn' });
    this.ok = el('button', { type: 'button', class: 'about-btn about-btn--primary confirm-btn' });
    this.cancel.addEventListener('click', () => this.close(false));
    this.ok.addEventListener('click', () => this.close(true));
    const dialog = el('div', {
      class: 'about-dialog confirm-dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'confirm-title',
    }, [this.title, el('div', { class: 'about-actions' }, [this.cancel, this.ok])]);
    this.root = el('div', { class: 'about-scrim confirm-scrim', hidden: true }, [dialog]);
    this.root.addEventListener('pointerdown', (e) => {
      if (e.target === this.root) this.close(false);
    });
    this.root.addEventListener('keydown', (e) => this.onKey(e));
  }

  get isOpen(): boolean {
    return !this.root.hidden && this.root.classList.contains('is-open');
  }

  open(opts: ConfirmOptions, confirm: () => void): void {
    window.clearTimeout(this.closeTimer);
    if (!this.isOpen) this.returnFocus = document.activeElement as HTMLElement | null;
    this.onConfirm = confirm;
    this.title.textContent = opts.title;
    this.cancel.textContent = t('sets.cancel');
    this.ok.textContent = opts.confirmLabel ?? t('sets.confirmDelete');
    this.root.hidden = false;
    void this.root.offsetWidth;
    this.root.classList.add('is-open');
    this.cancel.focus({ preventScroll: true });
  }

  private close(confirmed: boolean): void {
    if (!this.isOpen) return;
    const run = confirmed ? this.onConfirm : null;
    this.onConfirm = null;
    this.root.classList.remove('is-open');
    this.closeTimer = window.setTimeout(() => (this.root.hidden = true), 160);
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
    run?.();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close(false);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      (document.activeElement === this.cancel ? this.ok : this.cancel).focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      (e.key === 'ArrowLeft' ? this.cancel : this.ok).focus();
    }
    e.stopPropagation();
  }
}
