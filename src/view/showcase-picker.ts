// Month representative work picker popover

import type { Work } from '../data/types';
import { lang, t } from '../i18n';
import { monthLabel } from '../engine/months';
import { workDay } from '../engine/calendar';
import {
  defaultFocalY, type MonthShowcaseOverride, type ResolvedMonthShowcase,
} from '../engine/showcase';
import { fillArt } from './art';
import { Popover } from './popover';
import { el, svgIcon, ICON_IMPORT_FILES, ICON_REFRESH, ICON_SEARCH, ICON_STAR } from './dom';

export interface ExternalImagePick {
  filePath: string;
  fileName: string;
  mtime?: number;
  size?: number;
  width?: number;
  height?: number;
  color?: string;
}

export interface ShowcasePickerHost {
  works: () => readonly Work[];
  thumbOf: (w: Work) => Promise<string | null>;
  fileThumbOf: (file: { filePath: string; mtime?: number; size?: number }) => Promise<string | null>;
  pickExternalImage: () => Promise<ExternalImagePick | null>;
  onChange: (year: number, month: number, override: MonthShowcaseOverride | null) => ResolvedMonthShowcase;
}

type SourceTab = 'month' | 'year' | 'all';

const p2 = (n: number) => String(n).padStart(2, '0');
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export class ShowcasePicker {
  readonly root: HTMLElement;
  private pop: Popover;
  private body: HTMLElement;
  private year = 0;
  private month = 1;
  private slot: ResolvedMonthShowcase | null = null;
  private tab: SourceTab = 'month';
  private query = '';
  private seq = 0;

  constructor(private host: ShowcasePickerHost) {
    this.body = el('div', { class: 'sp-body' });
    this.pop = new Popover('showcase-pop', [this.body]);
    this.root = this.pop.root;
  }

  get isOpen(): boolean {
    return this.pop.isOpen;
  }

  close(): void {
    this.pop.hide();
  }

  open(year: number, month: number, slot: ResolvedMonthShowcase, x: number, y: number): void {
    this.year = year;
    this.month = month;
    this.slot = slot;
    this.query = '';
    const hasMonthWorks = this.host.works().some((w) => {
      const d = workDay(w);
      return !w.broken && !!d && d.y === year && d.m === month;
    });
    this.tab = hasMonthWorks ? 'month' : 'year';
    this.render();
    const label = t('calendar.showcasePickTitle', { month: monthLabel(month, lang()) });
    this.pop.show(x, y, label);
  }

  private commit(ov: MonthShowcaseOverride | null): void {
    this.slot = this.host.onChange(this.year, this.month, ov);
    this.render();
  }

  private overrideFromCurrent(fx: number, fy: number): MonthShowcaseOverride | null {
    const s = this.slot;
    if (!s || s.kind === 'empty') return null;
    if (s.kind === 'work' && s.work) {
      return { kind: 'work', workId: s.work.id, focalX: fx, focalY: fy };
    }
    if (s.kind === 'file' && s.filePath) {
      return {
        kind: 'file',
        filePath: s.filePath,
        fileName: s.fileName,
        mtime: s.mtime,
        size: s.size,
        width: s.width,
        height: s.height,
        color: s.color,
        focalX: fx,
        focalY: fy,
      };
    }
    return null;
  }

  private render(): void {
    const slot = this.slot;
    if (!slot) return;
    const token = ++this.seq;
    const L = lang();
    const allWorks = this.host.works().filter((w) => !w.broken);
    const monthWorks = allWorks.filter((w) => {
      const d = workDay(w);
      return !!d && d.y === this.year && d.m === this.month;
    });
    const yearWorks = allWorks.filter((w) => workDay(w)?.y === this.year);

    const actions: HTMLElement[] = [];
    if (slot.overridden) {
      const reset = el('button', { type: 'button', class: 'sp-act', title: t('calendar.showcaseReset') }, [
        svgIcon(ICON_REFRESH, 13),
        el('span', {}, [t('calendar.showcaseReset')]),
      ]);
      reset.addEventListener('click', () => this.commit(null));
      actions.push(reset);
    }
    if (slot.kind !== 'empty') {
      const clear = el('button', { type: 'button', class: 'sp-act' }, [t('calendar.showcaseClear')]);
      clear.addEventListener('click', () => this.commit({ kind: 'empty' }));
      actions.push(clear);
    }

    const head = el('div', { class: 'sp-head' }, [
      el('div', { class: 'sp-head-left' }, [
        el('span', { class: 'sp-num', 'aria-hidden': 'true' }, [p2(this.month)]),
        el('h3', { class: 'sp-title' }, [t('calendar.showcasePickTitle', { month: monthLabel(this.month, L) })]),
      ]),
      el('div', { class: 'sp-acts' }, actions),
    ]);

    const nodes: HTMLElement[] = [head];

    if (slot.kind !== 'empty') {
      nodes.push(this.buildPreview(slot, token));
    }

    // Tabs
    const tabBtn = (id: SourceTab, label: string) => {
      const b = el('button', {
        type: 'button',
        class: `sp-tab${this.tab === id ? ' is-active' : ''}`,
        role: 'tab',
        'aria-selected': String(this.tab === id),
      }, [label]);
      b.addEventListener('click', () => {
        if (this.tab === id) return;
        this.tab = id;
        this.render();
      });
      return b;
    };
    const tabs = el('div', { class: 'sp-tabs', role: 'tablist' }, [
      tabBtn('month', `${t('calendar.showcaseTabMonth')} (${monthWorks.length})`),
      tabBtn('year', `${t('calendar.showcaseTabYear')} (${yearWorks.length})`),
      tabBtn('all', t('calendar.showcaseTabAll')),
    ]);
    nodes.push(tabs);

    let list = this.tab === 'month' ? monthWorks : this.tab === 'year' ? yearWorks : allWorks;
    if (this.tab === 'all') {
      const input = el('input', {
        type: 'text',
        class: 'sp-search-input',
        value: this.query,
        placeholder: t('calendar.searchPlaceholder'),
        autocomplete: 'off',
        spellcheck: 'false',
      });
      input.addEventListener('input', () => {
        this.query = input.value;
        this.fillGrid(grid, this.filterWorks(allWorks), slot, token);
      });
      nodes.push(el('div', { class: 'sp-search' }, [svgIcon(ICON_SEARCH, 14), input]));
      list = this.filterWorks(allWorks);
    }

    const grid = el('div', { class: 'sp-grid' });
    this.fillGrid(grid, list, slot, token);
    nodes.push(grid);

    const imp = el('button', { type: 'button', class: 'sp-import' }, [
      svgIcon(ICON_IMPORT_FILES, 15),
      el('span', {}, [t('calendar.showcaseImport')]),
    ]);
    imp.addEventListener('click', () => {
      void this.host.pickExternalImage().then((picked) => {
        if (!picked) return;
        this.commit({
          kind: 'file',
          filePath: picked.filePath,
          fileName: picked.fileName,
          mtime: picked.mtime,
          size: picked.size,
          width: picked.width,
          height: picked.height,
          color: picked.color,
          focalX: 0.5,
          focalY: defaultFocalY(picked.width, picked.height),
        });
      });
    });
    nodes.push(imp);

    this.body.replaceChildren(...nodes);
  }

  private filterWorks(all: readonly Work[]): Work[] {
    const q = this.query.trim().toLowerCase();
    if (!q) return [...all];
    return all.filter((w) => {
      const title = (w.customTitle || w.title || '').toLowerCase();
      return title.includes(q) || (w.date ?? '').toLowerCase().includes(q);
    });
  }

  private buildPreview(slot: ResolvedMonthShowcase, token: number): HTMLElement {
    const frame = el('div', { class: 'sp-frame' });
    let fx = slot.focalX;
    let fy = slot.focalY;
    let media: HTMLImageElement | null = null;

    if (slot.kind === 'work' && slot.work && !slot.work.path && slot.work.shapes) {
      const art = el('div', { class: 'art-canvas' });
      fillArt(art, slot.work, undefined);
      frame.append(art);
    } else {
      const img = el('img', { alt: '', draggable: 'false' });
      img.style.objectPosition = `${Math.round(fx * 100)}% ${Math.round(fy * 100)}%`;
      frame.append(img);
      media = img;
      const load = slot.kind === 'work' && slot.work
        ? this.host.thumbOf(slot.work)
        : slot.filePath
          ? this.host.fileThumbOf({ filePath: slot.filePath, mtime: slot.mtime, size: slot.size })
          : Promise.resolve(null);
      void load.then((url) => {
        if (this.seq !== token || !url) return;
        img.src = url;
      });
    }

    // Direct drag to adjust framing
    let drag: { id: number; x0: number; y0: number; fx0: number; fy0: number; moved: boolean } | null = null;
    frame.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !media) return;
      e.preventDefault();
      try {
        frame.setPointerCapture(e.pointerId);
      } catch {
      }
      frame.classList.add('is-dragging');
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, fx0: fx, fy0: fy, moved: false };
    });
    frame.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id || !media) return;
      const dx = e.clientX - drag.x0;
      const dy = e.clientY - drag.y0;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;
      fx = clamp01(drag.fx0 - dx / 180);
      fy = clamp01(drag.fy0 - dy / 140);
      media.style.objectPosition = `${Math.round(fx * 100)}% ${Math.round(fy * 100)}%`;
    });
    const endDrag = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const moved = drag.moved;
      drag = null;
      frame.classList.remove('is-dragging');
      if (moved) {
        const ov = this.overrideFromCurrent(Math.round(fx * 100) / 100, Math.round(fy * 100) / 100);
        if (ov) this.commit(ov);
      }
    };
    frame.addEventListener('pointerup', endDrag);
    frame.addEventListener('pointercancel', endDrag);

    const alignBtn = (label: string, targetY: number, active: boolean) => {
      const b = el('button', { type: 'button', class: `sp-align-btn${active ? ' is-active' : ''}` }, [label]);
      b.addEventListener('click', () => {
        const ov = this.overrideFromCurrent(fx, targetY);
        if (ov) this.commit(ov);
      });
      return b;
    };
    const alignRow = el('div', { class: 'sp-align' }, [
      alignBtn(t('calendar.showcaseAlignTop'), 0.22, fy < 0.36),
      alignBtn(t('calendar.showcaseAlignCenter'), 0.5, fy >= 0.36 && fy <= 0.64),
      alignBtn(t('calendar.showcaseAlignBottom'), 0.78, fy > 0.64),
    ]);

    return el('div', { class: 'sp-preview' }, [frame, alignRow]);
  }

  private fillGrid(grid: HTMLElement, list: readonly Work[], slot: ResolvedMonthShowcase, token: number): void {
    if (!list.length) {
      grid.replaceChildren(el('p', { class: 'sp-empty' }, [t('calendar.showcaseMonthEmpty')]));
      return;
    }
    const cards: HTMLElement[] = [];
    for (const w of list.slice(0, 60)) {
      const active = slot.kind === 'work' && slot.work?.id === w.id;
      const b = el('button', {
        type: 'button',
        class: `sp-tile${active ? ' is-selected' : ''}`,
        title: w.customTitle?.trim() || w.title,
      });
      if (!w.path && w.shapes) {
        const art = el('div', { class: 'art-canvas' });
        fillArt(art, w, undefined);
        b.append(art);
      } else {
        const img = el('img', { alt: '', loading: 'lazy', draggable: 'false' });
        b.append(img);
        void this.host.thumbOf(w).then((url) => {
          if (this.seq !== token || !url) return;
          img.src = url;
        });
      }
      if (this.tab === 'year') {
        const d = workDay(w);
        if (d) b.append(el('span', { class: 'sp-badge sp-badge--month' }, [p2(d.m)]));
      }
      if (w.rating && w.rating > 0) {
        b.append(el('span', { class: 'sp-badge sp-badge--star' }, [svgIcon(ICON_STAR, 9), String(w.rating)]));
      }
      b.addEventListener('click', () => {
        this.commit({
          kind: 'work',
          workId: w.id,
          focalX: 0.5,
          focalY: defaultFocalY(w.width, w.height),
        });
      });
      cards.push(b);
    }
    grid.replaceChildren(...cards);
  }
}
