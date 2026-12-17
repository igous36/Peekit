// Info card: display and edit

import type { Series, Work } from '../data/types';
import { SERIES_NAME_MAX, TITLE_MAX, displayName, displayTitle } from '../data/series-ops';
import { t } from '../i18n';
import { r3 } from '../engine/math';
import { infoSlide } from '../engine/mapping';
import { el, svgIcon, ICON_CHEVRON_DOWN, ICON_COMPARE, ICON_PENCIL, Styled } from './dom';
import { menuPoint } from './context-menu';
import { StarRow } from './stars';

export const SERIES_COLLAPSED_MAX = 3;
const TAG_HIT_PAD = 4;
const EXPAND_MS = 260;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

export interface ChipData {
  id: string;
  name: string;
  color: string;
  selected: boolean;
}

export interface EditFrame {
  work: Work;
  series: Series;
  chips: ChipData[];
  dirty: boolean;
}

export interface InfoFrame {
  work: Work;
  series: Series;
  count: number;
  index: number;
  frac: number;
  zoom: number;
  interactive: boolean;
  paired: boolean;
  edit: EditFrame | null;
}

export interface InfoHandlers {
  startEdit?: () => void;
  retitle?: (title: string) => void;
  rename?: (name: string) => void;
  pick?: (seriesId: string) => void;
  newSeries?: () => void;
  finish?: () => void;
  cancel?: () => void;
  seriesMenu?: (seriesId: string, x: number, y: number) => void;
  seriesDrag?: (e: PointerEvent, chip: HTMLElement) => void;
  rate?: (n: number) => void;
  compare?: () => void;
  openInTimeline?: () => void;
}

interface Chip {
  btn: Styled<HTMLButtonElement>;
  dot: Styled;
  name: Styled;
}

function bindLiveInput(
  input: HTMLInputElement,
  onChange: (v: string) => void,
  onFinish: () => void,
  onCancel: () => void,
): void {
  input.addEventListener('input', (e) => {
    if ((e as InputEvent).isComposing) return;
    onChange(input.value);
  });
  input.addEventListener('compositionend', () => onChange(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      onFinish();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  });
}

export class InfoPanel {
  readonly root: HTMLElement;
  readonly editButton: HTMLButtonElement;
  private compareButton: HTMLButtonElement;

  private viewBlock: HTMLElement;
  private slide: Styled;
  private dot: Styled;
  private chipName: Styled;
  private title: Styled<HTMLHeadingElement>;
  private date: Styled;
  private source: Styled;
  private count: Styled;
  private dragHint: Styled;
  private stars: StarRow;
  private viewSeriesId: string | null = null;

  private editBlock: HTMLElement;
  private titleInput: HTMLInputElement;
  private seriesInput: HTMLInputElement;
  private chipWrap: HTMLElement;
  private chipRow: HTMLElement;
  private newBtn: HTMLButtonElement;
  private toggleBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement;
  private chips = new Map<string, Chip>();
  private chipOrder: string[] = [];
  private editing = false;
  private editSeriesId: string | null = null;
  private editWorkId: string | null = null;
  private expanded = false;
  private collapseKey = '';
  private expandTimer = 0;

  constructor(public handlers: InfoHandlers = {}) {
    const dot = el('span', { class: 'dot' });
    const chipName = el('span', { class: 'chip-name' });
    this.editButton = el('button', { type: 'button', class: 'icon-btn info-edit', 'data-i18n-aria': 'info.edit' }, [
      svgIcon(ICON_PENCIL, 16),
    ]);
    this.editButton.addEventListener('click', () => this.handlers.startEdit?.());
    const title = el('h1', { class: 'info-title' });
    const date = el('p', { class: 'info-date' });
    const source = el('p', { class: 'info-source' });
    const seriesTag = el('span', { class: 'chip chip--drag', 'data-i18n-title': 'board.dragSeries' }, [dot, chipName]);
    seriesTag.addEventListener('pointerdown', (e) => {
      if (this.viewSeriesId) this.handlers.seriesDrag?.(e, seriesTag);
    });
    seriesTag.addEventListener('contextmenu', (e) => {
      if (!this.viewSeriesId) return;
      e.preventDefault();
      const p = menuPoint(e, seriesTag);
      this.handlers.seriesMenu?.(this.viewSeriesId, p.x, p.y);
    });
    this.stars = new StarRow({
      label: (n) => t('rating.set', { n }),
      onPick: (n) => this.handlers.rate?.(n),
      size: 15,
      cls: 'info-stars',
    });
    this.compareButton = el('button', {
      type: 'button', class: 'icon-btn info-compare', hidden: true, 'data-i18n-aria': 'compare.open', 'data-i18n-title': 'compare.open',
    }, [svgIcon(ICON_COMPARE, 16)]);
    this.compareButton.addEventListener('click', () => this.handlers.compare?.());
    const slide = el('div', { class: 'info-slide' }, [
      el('div', { class: 'info-head' }, [seriesTag, el('span', { class: 'info-actions' }, [this.compareButton, this.editButton])]),
      title,
      date,
      source,
      this.stars.root,
    ]);
    const count = el('span', { class: 'info-pos' });
    const dragHint = el('span', { class: 'info-drag', 'data-i18n': 'info.dragDown' });
    this.dragHint = new Styled(dragHint);
    const open = el('button', { type: 'button', class: 'info-open' }, [
      el('span', { 'data-i18n': 'wall.openInTimeline' }), el('kbd', { 'data-i18n': 'wall.keyEnter' }),
    ]);
    open.addEventListener('click', () => this.handlers.openInTimeline?.());
    this.viewBlock = el('div', { class: 'info-view' }, [
      slide,
      el('div', { class: 'divider' }),
      el('div', { class: 'info-foot' }, [count, dragHint, open]),
    ]);
    this.slide = new Styled(slide);
    this.dot = new Styled(dot);
    this.chipName = new Styled(chipName);
    this.title = new Styled(title);
    this.date = new Styled(date);
    this.source = new Styled(source);
    this.count = new Styled(count);

    const textInput = (id: string, max: number) =>
      el('input', { id, class: 'series-input', type: 'text', maxlength: max, autocomplete: 'off', spellcheck: 'false' });
    this.titleInput = textInput('work-title', TITLE_MAX);
    this.seriesInput = textInput('series-name', SERIES_NAME_MAX);
    this.seriesInput.setAttribute('data-i18n-placeholder', 'editor.seriesPlaceholder');
    const finish = () => this.handlers.finish?.();
    const cancel = () => this.handlers.cancel?.();
    bindLiveInput(this.titleInput, (v) => this.handlers.retitle?.(v), finish, cancel);
    bindLiveInput(this.seriesInput, (v) => this.handlers.rename?.(v), finish, cancel);

    this.newBtn = el('button', { type: 'button', class: 'series-new', 'data-i18n': 'editor.new' });
    this.newBtn.addEventListener('click', () => this.handlers.newSeries?.());
    this.chipRow = el('div', { class: 'series-chips', id: 'series-chips' });
    this.chipWrap = el('div', { class: 'series-chips-wrap' }, [this.chipRow]);
    this.toggleBtn = el('button', {
      type: 'button', class: 'series-toggle', 'aria-expanded': 'false', 'aria-controls': 'series-chips', hidden: true,
    }, [svgIcon(ICON_CHEVRON_DOWN, 18)]);
    this.toggleBtn.addEventListener('click', () => this.setExpanded(!this.expanded));
    const done = el('button', { type: 'button', class: 'editor-done', 'data-i18n': 'editor.done' });
    done.addEventListener('click', finish);
    this.cancelBtn = el('button', { type: 'button', class: 'editor-cancel', 'data-i18n': 'editor.cancel', disabled: true });
    this.cancelBtn.addEventListener('click', cancel);

    const seriesSection = el('div', { class: 'series-section' }, [
      el('p', { class: 'editor-caption editor-pick', 'data-i18n': 'editor.seriesCaption' }),
      this.chipWrap,
      el('div', { class: 'series-foot' }, [this.newBtn, this.toggleBtn]),
    ]);
    seriesSection.addEventListener(
      'wheel',
      (e) => {
        if (!this.collapsible() || !this.overTags(e.clientX, e.clientY)) return;
        e.preventDefault();
        if (e.deltaY > 0 && !this.expanded) this.setExpanded(true);
        else if (e.deltaY < 0 && this.expanded) this.setExpanded(false);
      },
      { passive: false },
    );

    this.editBlock = el('div', { class: 'info-editor', hidden: true }, [
      el('label', { class: 'editor-caption editor-label', for: 'work-title', 'data-i18n': 'editor.title' }),
      this.titleInput,
      el('label', { class: 'editor-caption editor-label editor-label--gap', for: 'series-name', 'data-i18n': 'editor.series' }),
      this.seriesInput,
      seriesSection,
      el('div', { class: 'editor-actions' }, [this.cancelBtn, done]),
    ]);
    this.editBlock.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    });

    this.root = el('aside', { class: 'info', 'data-i18n-aria': 'info.aria' }, [this.viewBlock, this.editBlock]);

    document.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.editing) return;
        const target = e.target as Element | null;
        if (!target || this.root.contains(target) || target.closest?.('.ctx-menu, .popover')) return;
        this.handlers.cancel?.();
      },
      true,
    );
  }

  refreshEditor(): void {
    this.editSeriesId = null;
  }

  hasFocusInEditor(): boolean {
    return this.editBlock.contains(document.activeElement);
  }

  focusInput(): void {
    this.titleInput.focus({ preventScroll: true });
    const end = this.titleInput.value.length;
    this.titleInput.setSelectionRange(end, end);
  }

  render(f: InfoFrame): void {
    const editing = f.edit !== null;
    if (editing !== this.editing) {
      this.editing = editing;
      this.viewBlock.hidden = editing;
      this.editBlock.hidden = !editing;
      if (editing) {
        this.expanded = false;
        this.collapseKey = '';
      }
    }
    if (f.edit) this.renderEditor(f.edit);
    else {
      this.editSeriesId = null;
      this.editWorkId = null;
    }

    if (editing) return;
    const w = f.work;
    const shown = displayTitle(w);
    this.viewSeriesId = f.series.id;
    this.dot.set('background', f.series.color);
    this.chipName.text(displayName(f.series));
    this.title.text(shown);
    this.title.attr('title', shown);
    this.date.text(w.date || t('date.unknown'));
    const src = w.customTitle?.trim() ? (w.fileName ?? w.title) : '';
    this.source.text(src);
    this.source.attr('title', src);
    this.source.set('display', src ? 'block' : 'none');
    this.stars.set(w.rating ?? 0);
    this.stars.setTabbable(f.interactive);
    if (this.compareButton.hidden === f.paired) this.compareButton.hidden = !f.paired;
    this.count.text(`${f.index} / ${f.count}`);
    const pos = t('info.seriesPos', { i: f.index, n: f.count });
    this.count.attr('aria-label', pos);
    this.count.attr('title', pos);
    this.dragHint.set('opacity', String(r3(Math.max(0, Math.min(1, 1 - f.zoom / 0.5)))));
    const s = infoSlide(f.frac);
    this.slide.set('transform', `translateX(${r3(s.tx)}px)`);
    this.slide.set('opacity', String(r3(s.opacity)));
  }

  private renderEditor(e: EditFrame): void {
    if (e.work.id !== this.editWorkId) {
      this.editWorkId = e.work.id;
      this.titleInput.value = e.work.customTitle ?? '';
      this.titleInput.placeholder = e.work.title;
    }
    if (e.series.id !== this.editSeriesId) {
      this.editSeriesId = e.series.id;
      this.seriesInput.value = e.series.name;
    }

    const ids = e.chips.map((c) => c.id);
    for (const c of e.chips) {
      let chip = this.chips.get(c.id);
      if (!chip) chip = this.makeChip(c.id);
      chip.dot.set('background', c.color);
      chip.name.text(c.name);
      chip.btn.attr('title', c.name);
      chip.btn.attr('aria-pressed', String(c.selected));
      chip.btn.el.classList.toggle('is-selected', c.selected);
    }
    if (ids.join('\n') !== this.chipOrder.join('\n')) {
      this.chipOrder = ids;
      this.chipRow.replaceChildren(...ids.map((id) => this.chips.get(id)!.btn.el));
    }
    this.applyCollapse();
    if (this.cancelBtn.disabled === e.dirty) this.cancelBtn.disabled = !e.dirty;
  }

  private applyCollapse(): void {
    const n = this.chipOrder.length;
    const many = n > SERIES_COLLAPSED_MAX;
    const key = `${n}|${many && this.expanded}|${this.chipOrder.join(',')}`;
    if (key === this.collapseKey) return;
    this.collapseKey = key;
    this.chipOrder.forEach((id, i) => {
      const btn = this.chips.get(id)!.btn.el;
      const folded = many && !this.expanded;
      btn.hidden = folded && i > SERIES_COLLAPSED_MAX;
      const peek = folded && i === SERIES_COLLAPSED_MAX;
      btn.classList.toggle('is-peek', peek);
      btn.tabIndex = peek ? -1 : 0;
      if (peek) btn.setAttribute('aria-hidden', 'true');
      else btn.removeAttribute('aria-hidden');
    });
    this.toggleBtn.hidden = !many;
    this.toggleBtn.setAttribute('aria-expanded', String(many && this.expanded));
    this.toggleBtn.classList.toggle('is-expanded', many && this.expanded);
    const label = this.expanded ? t('editor.collapseSeries') : t('editor.showAllSeries', { n });
    this.toggleBtn.setAttribute('aria-label', label);
    this.toggleBtn.title = label;
  }

  private collapsible(): boolean {
    return this.chipOrder.length > SERIES_COLLAPSED_MAX;
  }

  private overTags(x: number, y: number): boolean {
    const hit = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && x >= r.left - TAG_HIT_PAD && x <= r.right + TAG_HIT_PAD
        && y >= r.top - TAG_HIT_PAD && y <= r.bottom + TAG_HIT_PAD;
    };
    if (!this.toggleBtn.hidden && hit(this.toggleBtn)) return true;
    return this.chipOrder.some((id) => {
      const b = this.chips.get(id)?.btn.el;
      return !!b && !b.hidden && hit(b);
    });
  }

  private setExpanded(v: boolean): void {
    if (v === this.expanded) return;
    const wrap = this.chipWrap;
    const from = wrap.getBoundingClientRect().height;
    window.clearTimeout(this.expandTimer);
    wrap.classList.remove('is-animating', 'is-opening', 'is-closing');
    this.expanded = v;
    this.applyCollapse();
    wrap.style.height = '';
    if (reducedMotion.matches) return;
    const to = wrap.offsetHeight;
    wrap.style.height = `${from}px`;
    void wrap.offsetWidth;
    wrap.classList.add('is-animating', v ? 'is-opening' : 'is-closing');
    wrap.style.height = `${to}px`;
    this.expandTimer = window.setTimeout(() => {
      wrap.classList.remove('is-animating', 'is-opening', 'is-closing');
      wrap.style.height = '';
    }, EXPAND_MS + 20);
  }

  private makeChip(id: string): Chip {
    const dot = el('span', { class: 'dot' });
    const name = el('span', { class: 'chip-name' });
    const btn = el('button', { type: 'button', class: 'series-chip', 'aria-pressed': 'false' }, [dot, name]);
    btn.addEventListener('click', () => {
      if (btn.classList.contains('is-peek')) {
        this.setExpanded(true);
        return;
      }
      this.handlers.pick?.(id);
      if (!this.expanded && this.collapsible()) this.setExpanded(true);
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const p = menuPoint(e, btn);
      this.handlers.seriesMenu?.(id, p.x, p.y);
    });
    const chip = { btn: new Styled(btn), dot: new Styled(dot), name: new Styled(name) };
    this.chips.set(id, chip);
    return chip;
  }
}
