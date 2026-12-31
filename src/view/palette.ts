// Command palette

import { t, type MessageKey } from '../i18n';
import { prepare, search, type Prepared, type SearchItem, type SearchKind } from '../engine/search';
import { el, svgIcon, ICON_BOARD, ICON_BOLT, ICON_IMAGE, ICON_LAYERS, ICON_SEARCH, type Icon } from './dom';

const KIND_ICON: Record<SearchKind, Icon> = {
  action: ICON_BOLT,
  work: ICON_IMAGE,
  series: ICON_LAYERS,
  set: ICON_LAYERS,
  board: ICON_BOARD,
};

const KIND_LABEL: Record<SearchKind, MessageKey> = {
  action: 'palette.kindAction',
  work: 'palette.kindWork',
  series: 'palette.kindSeries',
  set: 'palette.kindSet',
  board: 'palette.kindBoard',
};

const GROUP_DELAY = 220;

export interface PaletteGroup {
  heading: string;
  note?: string;
  items: SearchItem[];
}

export interface PaletteSource {
  initial: SearchItem[];
  all: () => SearchItem[];
  placeholder?: string;
  extra?: { heading: string; run: (query: string) => Promise<PaletteGroup | null> };
  initialGroup?: { heading: string; load: () => Promise<PaletteGroup | null> };
}

export class Palette {
  readonly root: HTMLElement;
  private panel: HTMLElement;
  private input: HTMLInputElement;
  private list: HTMLElement;
  private empty: HTMLElement;
  private source: PaletteSource | null = null;
  private prepared: Prepared[] | null = null;
  private results: SearchItem[] = [];
  private group: { query: string; heading: string; data: PaletteGroup | null } | null = null;
  private groupTimer = 0;
  private rows: HTMLElement[] = [];
  private options: SearchItem[] = [];
  private active = 0;
  private returnFocus: HTMLElement | null = null;
  private seq = 0;

  constructor() {
    this.input = el('input', {
      class: 'palette-input', type: 'text', autocomplete: 'off', spellcheck: 'false',
      role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-autocomplete': 'list',
      'data-i18n-placeholder': 'palette.placeholder', 'data-i18n-aria': 'palette.placeholder',
    });
    this.list = el('div', { id: 'palette-list', class: 'palette-list', role: 'listbox' });
    this.empty = el('p', { class: 'palette-empty', 'data-i18n': 'palette.none', hidden: true });
    this.panel = el('div', { class: 'palette', role: 'dialog', 'aria-modal': 'true', 'data-i18n-aria': 'palette.menu' }, [
      el('div', { class: 'palette-head' }, [
        el('span', { class: 'palette-glass', 'aria-hidden': 'true' }, [svgIcon(ICON_SEARCH, 18)]),
        this.input,
        el('kbd', { class: 'palette-esc', 'aria-hidden': 'true' }, ['Esc']),
      ]),
      this.list,
      this.empty,
    ]);
    this.root = el('div', { class: 'palette-layer', hidden: true }, [this.panel]);
    this.root.addEventListener('pointerdown', (e) => {
      if (!this.panel.contains(e.target as Node)) this.close();
    });
    this.input.addEventListener('input', (e) => {
      if ((e as InputEvent).isComposing) return;
      this.update();
    });
    this.input.addEventListener('compositionend', () => this.update());
    this.input.addEventListener('keydown', (e) => this.onKey(e));
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(source: PaletteSource): void {
    if (!this.isOpen) this.returnFocus = document.activeElement as HTMLElement | null;
    this.source = source;
    this.prepared = null;
    this.group = null;
    this.root.hidden = false;
    this.input.value = '';
    const hint = source.placeholder ?? t('palette.placeholder');
    this.input.placeholder = hint;
    this.input.setAttribute('aria-label', hint);
    this.update();
    void this.panel.offsetWidth;
    this.root.classList.add('is-open');
    this.input.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    window.clearTimeout(this.groupTimer);
    this.input.blur();
    this.root.classList.remove('is-open');
    this.root.hidden = true;
    this.source = null;
    this.prepared = null;
    this.group = null;
    this.results = [];
    this.options = [];
    this.rows = [];
    this.list.replaceChildren();
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
  }

  private update(): void {
    const src = this.source;
    if (!src) return;
    const q = this.input.value.trim();
    if (q) {
      this.prepared ??= prepare(src.all());
      this.results = search(this.input.value, this.prepared);
    } else {
      this.results = src.initial;
    }
    this.requestGroup(src, q);
    this.active = 0;
    this.renderList(!!q);
  }

  private requestGroup(src: PaletteSource, q: string): void {
    // IME input can fire twice for the same edit. Keep the pending timer.
    if (this.group?.query === q) return;
    window.clearTimeout(this.groupTimer);
    const spec = q ? src.extra : src.initialGroup;
    if (!spec) {
      this.group = null;
      return;
    }
    const request = { query: q, heading: spec.heading, data: null };
    this.group = request;
    const fetch = async () => {
      let result: PaletteGroup | null;
      try {
        result = q ? await src.extra!.run(q) : await src.initialGroup!.load();
      } catch (error) {
        result = { heading: spec.heading, note: t('ai.failed', { error: String(error) }), items: [] };
      }
      // After A → B → A, the first A is stale even though the query matches.
      if (this.group !== request) return;
      if (result?.items.length || result?.note) this.group.data = result;
      else this.group = null;
      this.renderList(!!q, true);
    };
    if (q) this.groupTimer = window.setTimeout(() => void fetch(), GROUP_DELAY);
    else void fetch();
  }

  private row(it: SearchItem, i: number, id: number): HTMLElement {
    const lead = it.thumb
      ? el('span', { class: 'palette-thumb', 'aria-hidden': 'true' }, [el('img', { src: it.thumb, alt: '', loading: 'lazy', decoding: 'async' })])
      : el('span', { class: 'palette-icon', 'aria-hidden': 'true' }, [svgIcon(KIND_ICON[it.kind], 16)]);
    const row = el('div', {
      id: `palette-opt-${id}-${i}`, class: 'palette-row', role: 'option', 'aria-selected': 'false',
    }, [
      lead,
      el('span', { class: 'palette-text' }, [
        el('span', { class: 'palette-label' }, [it.label]),
        ...(it.sub ? [el('span', { class: 'palette-sub' }, [it.sub])] : []),
      ]),
      it.shortcut
        ? el('kbd', { class: 'palette-kbd' }, [it.shortcut])
        : el('span', { class: 'palette-kind' }, [it.tag ?? t(KIND_LABEL[it.kind])]),
    ]);
    row.addEventListener('pointermove', () => this.setActive(i, false));
    row.addEventListener('click', () => this.runAt(i));
    return row;
  }

  private renderList(searching: boolean, keepActive = false): void {
    const id = ++this.seq;
    const options: SearchItem[] = [...this.results];
    const nodes: HTMLElement[] = [];
    const rows: HTMLElement[] = this.results.map((it, i) => this.row(it, i, id));
    nodes.push(...rows);
    const g = this.group;
    if (g) {
      const groupResult = g.data;
      nodes.push(el('div', { class: 'palette-group', role: 'presentation' }, [
        el('span', { class: 'palette-group-title' }, [groupResult?.heading ?? g.heading]),
        el('span', { class: 'palette-group-note' }, [groupResult ? groupResult.note ?? '' : t('ai.searching')]),
      ]));
      for (const it of groupResult?.items ?? []) {
        const r = this.row(it, options.length, id);
        options.push(it);
        rows.push(r);
        nodes.push(r);
      }
    }
    this.options = options;
    this.rows = rows;
    this.list.replaceChildren(...nodes);
    this.empty.hidden = !searching || rows.length > 0 || !!g;
    this.setActive(keepActive ? this.active : 0, !keepActive);
  }

  private setActive(i: number, scroll: boolean): void {
    const rows = this.rows;
    if (!rows.length) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    this.active = (i + rows.length) % rows.length;
    rows.forEach((r, k) => {
      const on = k === this.active;
      r.classList.toggle('is-active', on);
      r.setAttribute('aria-selected', String(on));
    });
    const row = rows[this.active];
    this.input.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }

  private runAt(i: number): void {
    const it = this.options[i];
    if (!it) return;
    this.close();
    it.run();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      this.setActive(this.active + (e.key === 'ArrowDown' ? 1 : -1), true);
    } else if (e.key === 'Enter') {
      this.runAt(this.active);
    } else if (e.key === 'Escape') {
      this.close();
    } else if (e.key === 'Tab') {
    } else {
      if (e.key.length === 1) e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
}
