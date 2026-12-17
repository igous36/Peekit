// HUD elements outside the cards

import { r3 } from '../engine/math';
import { t } from '../i18n';
import {
  el, svgIcon, ICON_HINT_BROWSE, ICON_HINT_LIFT, ICON_HINT_MAGNIFY, ICON_HINT_ZOOM, ICON_NEXT, ICON_PENCIL, ICON_PREV, Styled,
} from './dom';
import { Counter } from './counter';
import { markSvg, PEEKIT, WORDMARK_HEIGHT, writeMark } from './wordmark';

export interface HudFrame {
  cur: number;
  n: number;
  pos: number;
  flipping: boolean;
  zc: number;
  level: number;
  meterVisible: boolean;
  hintVisible: boolean;
  header: { name: string; color: string; count: number; opacity: number; page: number; pages: number };
}

export interface HudHandlers {
  startEdit?: () => void;
  pagePrev?: () => void;
  pageNext?: () => void;
  seriesMenu?: (x: number, y: number) => void;
  wordmark?: () => void;
}

export class Hud {
  readonly dragRegion: HTMLElement;
  readonly wordmark: HTMLElement;
  readonly setSlot: HTMLElement;
  readonly statusSlot: HTMLElement;
  readonly meter: HTMLElement;
  readonly pill: HTMLElement;
  readonly hint: HTMLElement;
  readonly live: HTMLElement;
  readonly counter: Counter;
  private mark: SVGSVGElement;
  private markBtn: HTMLButtonElement;
  private markTip: HTMLElement;
  private wallMode = false;

  private meterEl: Styled;
  private meterFill: Styled;
  private meterKnob: Styled;
  private pillEl: Styled;
  private pillDot: Styled;
  private pillName: Styled;
  private pillCount: Styled;
  private pillEdit: Styled;
  private pillNote: Styled;
  private pager: Styled;
  private pageText: Styled;
  private pagePrevBtn: Styled<HTMLButtonElement>;
  private pageNextBtn: Styled<HTMLButtonElement>;
  private hintEl: Styled;
  private liveEl: Styled;

  constructor(public handlers: HudHandlers = {}) {
    this.dragRegion = el('div', { class: 'drag-region', 'data-tauri-drag-region': true, 'aria-hidden': 'true' });

    this.counter = new Counter();
    this.setSlot = el('span', { class: 'wordmark-slot' });
    this.statusSlot = el('span', { class: 'wordmark-status' });
    this.mark = markSvg(PEEKIT, WORDMARK_HEIGHT, 'wordmark-name');
    this.mark.setAttribute('aria-hidden', 'true');
    this.markBtn = el('button', { type: 'button', class: 'wordmark-btn' }, [this.mark]);
    this.markBtn.addEventListener('click', () => {
      this.markBtn.classList.add('is-tip-off');
      this.handlers.wordmark?.();
    });
    this.markBtn.addEventListener('pointerleave', () => this.markBtn.classList.remove('is-tip-off'));
    this.markTip = el('span', { class: 'wordmark-tip', 'aria-hidden': 'true' });
    this.wordmark = el('div', { class: 'wordmark' }, [
      el('span', { class: 'wordmark-mark' }, [this.markBtn, this.markTip]),
      this.setSlot,
      this.counter.root,
      this.statusSlot,
    ]);

    const fill = el('div', { class: 'meter-fill' });
    const knob = el('div', { class: 'meter-knob-pos' }, [el('span', { class: 'meter-knob' })]);
    this.meter = el('div', { class: 'zoom-meter', 'aria-hidden': 'true' }, [
      el('span', { 'data-i18n': 'meter.near' }),
      el('div', { class: 'meter-track' }, [el('span', { class: 'meter-mid' }), fill, knob]),
      el('span', { 'data-i18n': 'meter.far' }),
    ]);
    this.meterEl = new Styled(this.meter);
    this.meterFill = new Styled(fill);
    this.meterKnob = new Styled(knob);

    const dot = el('span', { class: 'dot' });
    const name = el('span', { class: 'pill-name' });
    const count = el('span', { class: 'pill-count' });
    const edit = el('button', { type: 'button', class: 'icon-btn', 'data-i18n-aria': 'info.edit' }, [svgIcon(ICON_PENCIL, 16)]);
    edit.addEventListener('click', () => this.handlers.startEdit?.());
    const note = el('span', { class: 'pill-note', 'data-i18n': 'pill.single' });
    const prev = el('button', { type: 'button', class: 'icon-btn pill-page-btn', 'data-i18n-aria': 'pill.pagePrev' }, [
      svgIcon(ICON_PREV, 14),
    ]);
    const next = el('button', { type: 'button', class: 'icon-btn pill-page-btn', 'data-i18n-aria': 'pill.pageNext' }, [
      svgIcon(ICON_NEXT, 14),
    ]);
    prev.addEventListener('click', () => this.handlers.pagePrev?.());
    next.addEventListener('click', () => this.handlers.pageNext?.());
    const pageText = el('span', { class: 'pill-page-text' });
    const pager = el('span', { class: 'pill-pager' }, [prev, pageText, next]);
    this.pill = el('div', { class: 'series-pill' }, [dot, name, count, pager, edit, note]);
    this.pill.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const r = this.pill.getBoundingClientRect();
      this.handlers.seriesMenu?.(e.clientX || r.left + 18, e.clientY || r.bottom);
    });
    this.pager = new Styled(pager);
    this.pageText = new Styled(pageText);
    this.pagePrevBtn = new Styled(prev);
    this.pageNextBtn = new Styled(next);
    this.pillEl = new Styled(this.pill);
    this.pillDot = new Styled(dot);
    this.pillName = new Styled(name);
    this.pillCount = new Styled(count);
    this.pillEdit = new Styled(edit);
    this.pillNote = new Styled(note);

    this.hint = el('div', { class: 'hint', 'aria-hidden': 'true' }, [
      ...([
        ['hint.browse', ICON_HINT_BROWSE],
        ['hint.zoom', ICON_HINT_ZOOM],
        ['hint.magnify', ICON_HINT_MAGNIFY],
        ['hint.lift', ICON_HINT_LIFT],
      ] as const).map(([key, icon]) => el('span', { class: 'hint-item' }, [svgIcon(icon, 14), el('span', { 'data-i18n': key })])),
    ]);
    this.hintEl = new Styled(this.hint);

    this.live = el('div', { class: 'sr-only', 'aria-live': 'polite' });
    this.liveEl = new Styled(this.live);
    this.relabel();
  }

  writeWordmark(delay?: number): void {
    writeMark(this.mark, PEEKIT, delay);
  }

  setWall(on: boolean): void {
    this.wallMode = on;
    this.relabel();
  }

  relabel(): void {
    const label = t(this.wallMode ? 'wall.back' : 'wall.open');
    const key = this.wallMode ? 'Esc' : 'W';
    this.markBtn.setAttribute('aria-label', `${label} (${key})`);
    this.markBtn.setAttribute('aria-keyshortcuts', key === 'W' ? 'W' : 'Escape');
    this.markTip.replaceChildren(el('span', {}, [label]), el('kbd', {}, [key]));
  }

  render(f: HudFrame): void {
    this.counter.render(f.pos, f.cur, f.n, f.flipping);

    this.meterEl.set('opacity', f.meterVisible ? '1' : '0');
    const l = Math.max(-1, Math.min(1, f.level));
    this.meterFill.set('transform', `scaleY(${r3(l)})`);
    this.meterKnob.set('transform', `translateY(${r3(l * 50)}%)`);

    const h = f.header;
    this.pillDot.set('background', h.color);
    this.pillName.text(h.name);
    this.pillCount.text(t('pill.count', { n: h.count }));
    this.pillEl.set('opacity', String(r3(h.opacity)));
    this.pillEl.set('transform', `translate(-50%, calc(-100% + ${r3((1 - h.opacity) * 12)}px))`);
    const live = h.opacity > 0.5;
    this.pillEl.set('pointer-events', live ? 'auto' : 'none');
    this.pillEl.attr('aria-hidden', live ? 'false' : 'true');
    this.pillEdit.attr('tabindex', live ? '0' : '-1');
    this.pillNote.set('display', h.count === 1 ? 'inline' : 'none');
    const paged = h.pages > 1;
    this.pager.set('display', paged ? 'inline-flex' : 'none');
    if (paged) {
      this.pageText.text(`${h.page + 1} / ${h.pages}`);
      this.pagePrevBtn.el.disabled = h.page <= 0;
      this.pageNextBtn.el.disabled = h.page >= h.pages - 1;
      this.pagePrevBtn.attr('tabindex', live ? '0' : '-1');
      this.pageNextBtn.attr('tabindex', live ? '0' : '-1');
    }

    this.hintEl.set('opacity', f.hintVisible ? '1' : '0');
  }

  announce(text: string): void {
    this.liveEl.text(text);
  }
}
