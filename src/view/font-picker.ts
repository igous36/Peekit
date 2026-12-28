// Searchable font picker popover with pinned Artikit custom fonts + local system fonts

import { t } from '../i18n';
import {
  ARTIKIT_GRID_DISPLAY, ARTIKIT_YEAR_SCRIPT, cssFontFamily, DEFAULT_UI_FONT,
} from '../engine/showcase';
import { Popover } from './popover';
import { el, svgIcon, ICON_SEARCH } from './dom';

export interface FontPickerOptions {
  current: string;
  sample: string;
  systemFonts: readonly string[];
  onPick: (font: string) => void;
}

const PINNED_LOWER = new Set([
  ARTIKIT_YEAR_SCRIPT.toLowerCase(),
  ARTIKIT_GRID_DISPLAY.toLowerCase(),
  'peekit year script',
]);

export function fontDisplayName(font: string): string {
  if (!font || font === DEFAULT_UI_FONT) return t('calendar.fontDefault');
  return font;
}

export class FontPicker {
  readonly root: HTMLElement;
  private pop: Popover;
  private searchInput: HTMLInputElement;
  private listEl: HTMLElement;
  private opts: FontPickerOptions | null = null;

  constructor() {
    this.searchInput = el('input', {
      type: 'text',
      class: 'fp-search-input',
      autocomplete: 'off',
      spellcheck: 'false',
    });
    this.searchInput.addEventListener('input', () => this.renderList());
    const searchWrap = el('div', { class: 'fp-search' }, [svgIcon(ICON_SEARCH, 14), this.searchInput]);
    this.listEl = el('div', { class: 'fp-list', role: 'listbox' });
    this.pop = new Popover('font-pop', [searchWrap, this.listEl]);
    this.root = this.pop.root;
  }

  get isOpen(): boolean {
    return this.pop.isOpen;
  }

  close(): void {
    this.pop.hide();
  }

  open(anchor: HTMLElement, opts: FontPickerOptions): void {
    this.opts = opts;
    this.searchInput.value = '';
    this.searchInput.placeholder = t('calendar.fontSearch');
    this.renderList();
    const r = anchor.getBoundingClientRect();
    this.pop.show(r.left, r.bottom + 6, t('calendar.fontPick'), this.searchInput);
    const active = this.listEl.querySelector<HTMLElement>('.is-selected');
    active?.scrollIntoView({ block: 'nearest' });
  }

  private renderList(): void {
    const o = this.opts;
    if (!o) return;
    const q = this.searchInput.value.trim().toLowerCase();
    const nodes: HTMLElement[] = [];

    const makeItem = (value: string, label: string, badge?: string) => {
      const selected = o.current === value;
      const sample = el('span', { class: 'fp-sample', 'aria-hidden': 'true' }, [o.sample]);
      sample.style.fontFamily = cssFontFamily(value, 'var(--font-family-sans)');
      if (value === ARTIKIT_YEAR_SCRIPT) {
        sample.style.fontWeight = '400';
        sample.style.fontFeatureSettings = '"liga" 1, "calt" 1';
        sample.style.fontSize = '19px';
      } else if (value === ARTIKIT_GRID_DISPLAY) {
        sample.style.fontWeight = '900';
        sample.style.fontSize = '14px';
        sample.style.letterSpacing = '0.04em';
      } else {
        sample.style.fontWeight = '600';
        sample.style.fontSize = '15px';
      }
      const left = el('span', { class: 'fp-item-main' }, [
        el('span', { class: 'fp-item-name' }, [label]),
        ...(badge ? [el('span', { class: 'fp-badge' }, [badge])] : []),
      ]);
      const btn = el('button', {
        type: 'button',
        role: 'option',
        class: `fp-item${selected ? ' is-selected' : ''}`,
        'aria-selected': String(selected),
      }, [left, sample]);
      btn.addEventListener('click', () => {
        o.onPick(value);
        this.pop.hide();
      });
      return btn;
    };

    // Pinned Artikit custom fonts (always first)
    const pinned: [string, string, string][] = [
      [ARTIKIT_YEAR_SCRIPT, ARTIKIT_YEAR_SCRIPT, t('calendar.fontBadgeScript')],
      [ARTIKIT_GRID_DISPLAY, ARTIKIT_GRID_DISPLAY, t('calendar.fontBadgeDisplay')],
    ];
    const matchedPinned = pinned.filter(([, label]) => !q || label.toLowerCase().includes(q));
    if (matchedPinned.length) {
      nodes.push(el('div', { class: 'fp-group' }, [t('calendar.fontGroupArtikit')]));
      for (const [val, label, badge] of matchedPinned) nodes.push(makeItem(val, label, badge));
    }

    // Default UI font + local installed system fonts
    const defLabel = t('calendar.fontDefault');
    const showDefault = !q || defLabel.toLowerCase().includes(q) || 'default'.includes(q);
    const locals = o.systemFonts.filter((f) => {
      if (PINNED_LOWER.has(f.toLowerCase())) return false;
      return !q || f.toLowerCase().includes(q);
    });

    if (showDefault || locals.length) {
      nodes.push(el('div', { class: 'fp-group' }, [t('calendar.fontGroupLocal')]));
      if (showDefault) nodes.push(makeItem(DEFAULT_UI_FONT, defLabel));
      for (const f of locals) nodes.push(makeItem(f, f));
    }

    if (!nodes.length) {
      nodes.push(el('p', { class: 'fp-empty' }, [t('palette.none')]));
    }
    this.listEl.replaceChildren(...nodes);
  }
}
