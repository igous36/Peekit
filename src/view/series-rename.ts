// Series rename popover

import { t } from '../i18n';
import { SERIES_NAME_MAX } from '../data/series-ops';
import { el } from './dom';
import { Popover } from './popover';

export class RenamePopover {
  readonly root: HTMLElement;
  private pop: Popover;
  private dot: HTMLElement;
  private input: HTMLInputElement;
  private done: HTMLButtonElement;
  private commit: ((name: string) => void) | null = null;
  private cancelled: (() => void) | null = null;
  private titleDefault: HTMLElement;
  private titleCustom: HTMLElement;

  constructor() {
    this.dot = el('span', { class: 'dot' });
    this.input = el('input', {
      class: 'series-input', type: 'text', maxlength: SERIES_NAME_MAX, spellcheck: 'false', autocomplete: 'off',
      'data-i18n-aria': 'rename.title',
    });
    const cancel = el('button', { type: 'button', class: 'pop-btn', 'data-i18n': 'pop.cancel' });
    this.done = el('button', { type: 'button', class: 'pop-btn pop-btn--primary', 'data-i18n': 'pop.done' });
    cancel.addEventListener('click', () => this.pop.dismiss());
    this.done.addEventListener('click', () => this.finish());
    this.input.addEventListener('input', () => (this.done.disabled = !this.input.value.trim()));
    this.input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        this.finish();
      }
    });
    this.titleDefault = el('span', { 'data-i18n': 'rename.title' });
    this.titleCustom = el('span', { hidden: true });
    this.pop = new Popover('rename-pop', [
      el('p', { class: 'pop-title' }, [this.titleDefault, this.titleCustom, this.dot]),
      this.input,
      el('div', { class: 'pop-actions' }, [cancel, this.done]),
    ]);
    this.pop.onDismiss = () => {
      const c = this.cancelled;
      this.commit = null;
      this.cancelled = null;
      c?.();
    };
    this.root = this.pop.root;
  }

  open(
    series: { name: string; color: string }, x: number, y: number, commit: (name: string) => void,
    opts: { title?: string; cancel?: () => void } = {},
  ): void {
    this.pop.dismiss();
    this.commit = commit;
    this.cancelled = opts.cancel ?? null;
    this.titleDefault.hidden = !!opts.title;
    this.titleCustom.hidden = !opts.title;
    this.titleCustom.textContent = opts.title ?? '';
    this.dot.hidden = !series.color;
    this.dot.style.background = series.color;
    this.input.value = series.name;
    this.done.disabled = !series.name.trim();
    this.pop.show(x, y, opts.title ?? t('rename.title'), this.input);
    this.input.select();
  }

  private finish(): void {
    const name = this.input.value.trim();
    if (!name) return;
    const c = this.commit;
    this.commit = null;
    this.cancelled = null;
    c?.(name);
    this.pop.hide();
  }
}
