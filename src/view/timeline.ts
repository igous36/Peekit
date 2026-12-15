// Bottom timeline

import type { Work } from '../data/types';
import { displayTitle } from '../data/series-ops';
import { lang, t } from '../i18n';
import { r3 } from '../engine/math';
import { indicator } from '../engine/mapping';
import { placeLabels, timelineLabels, type TimelineLabel } from '../engine/months';
import {
  bucketOf, bucketStart, tickCount, tickPosition, waveHeight, waveLift, waveSigma, waveStrength, WAVE_WAKE,
} from '../engine/ticks';
import { el, svgIcon, ICON_PREV, ICON_NEXT, Styled } from './dom';
import { ColorStrip } from './barcode';
import { color } from '../tokens';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

export interface TimelineFrame {
  works: readonly Work[];
  cur: number;
  pos: number;
  vel: number;
  labelsVersion: number;
  members: readonly number[];
  seriesColor: string | null;
}

export interface TimelineHandlers {
  go?: (index: number) => void;
  prev?: () => void;
  next?: () => void;
  monthJump?: (dir: 1 | -1) => void;
  scrubStart?: () => void;
  scrubTo?: (pos: number) => void;
  scrubEnd?: () => void;
}

interface Tick {
  btn: HTMLButtonElement;
  mark: Styled;
}

export class Timeline {
  readonly root: HTMLElement;
  readonly nextButton: HTMLButtonElement;
  private track: HTMLElement;
  private ticks: Tick[] = [];
  private tickLayer: HTMLElement;
  private labelLayer: HTMLElement;
  private labels: TimelineLabel[] = [];
  private labelNodes: HTMLElement[] = [];
  private indPos: Styled;
  private indBar: Styled;
  private builtFor: readonly Work[] | null = null;
  private labelled = -1;
  private n = 0;
  private m = 0;
  private markedCur = -1;
  private markedMembers: readonly number[] | null = null;
  private markedColor: string | null | undefined = undefined;
  private trackW = 0;
  private baseH: number[] = [];
  private waved: number[] = [];
  private last: TimelineFrame | null = null;

  private scrub: { id: number; offset: number } | null = null;
  private strip: ColorStrip;

  constructor(public handlers: TimelineHandlers = {}) {
    const prev = el('button', {
      type: 'button', class: 'tl-step', 'data-i18n-aria': 'timeline.prev', 'data-i18n-title': 'timeline.prevTitle',
    }, [svgIcon(ICON_PREV, 18)]);
    const next = el('button', {
      type: 'button', class: 'tl-step', 'data-i18n-aria': 'timeline.next', 'data-i18n-title': 'timeline.nextTitle',
    }, [svgIcon(ICON_NEXT, 18)]);
    prev.addEventListener('click', () => this.handlers.prev?.());
    next.addEventListener('click', () => this.handlers.next?.());
    prev.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.handlers.monthJump?.(-1);
    });
    next.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.handlers.monthJump?.(1);
    });

    this.tickLayer = el('div', { class: 'tl-ticks' });
    this.labelLayer = el('div', { class: 'tl-labels', 'aria-hidden': 'true' });
    const bar = el('div', {
      class: 'tl-indicator',
      role: 'slider',
      tabindex: 0,
      'data-i18n-aria': 'timeline.scrub',
      'aria-valuemin': 1,
    });
    const barPos = el('div', { class: 'tl-indicator-pos' }, [bar]);
    this.indPos = new Styled(barPos);
    this.indBar = new Styled(bar);
    this.track = el('div', { class: 'tl-track' }, [el('div', { class: 'tl-line' }), this.labelLayer, this.tickLayer, barPos]);
    this.root = el('nav', { class: 'timeline', 'data-i18n-aria': 'timeline.aria' }, [prev, this.track, next]);
    this.nextButton = next;
    this.strip = new ColorStrip(
      this.root,
      this.track,
      (w) => (w.bg && w.bg !== color['color-chip'] ? w.bg : (w.swatches?.[0]?.hex ?? null)),
      (i) => this.handlers.go?.(i),
    );
    this.root.append(this.strip.root);

    bar.addEventListener('pointerdown', this.onBarDown);
    bar.addEventListener('pointermove', this.onBarMove);
    bar.addEventListener('pointerup', this.onBarUp);
    bar.addEventListener('pointercancel', this.onBarUp);
    bar.addEventListener('keydown', this.onBarKey);
    new ResizeObserver(() => {
      this.trackW = this.track.clientWidth;
      this.layoutLabels();
      this.strip.resize();
      if (this.builtFor && tickCount(this.n, this.track.clientWidth) !== this.m) {
        this.builtFor = null;
        if (this.last) this.render(this.last);
      }
    }).observe(this.track);
  }

  private posFromX(clientX: number, offset: number): number {
    const r = this.track.getBoundingClientRect();
    const f = r.width > 0 ? (clientX - offset - r.left) / r.width : 0;
    return Math.max(0, Math.min(1, f)) * Math.max(0, this.n - 1);
  }

  private onBarDown = (e: PointerEvent): void => {
    if (e.button !== 0 || this.n < 2) return;
    e.preventDefault();
    const bar = this.indBar.el;
    const r = bar.getBoundingClientRect();
    this.scrub = { id: e.pointerId, offset: e.clientX - (r.left + r.width / 2) };
    try {
      bar.setPointerCapture(e.pointerId);
    } catch {
    }
    bar.classList.add('is-dragging');
    this.handlers.scrubStart?.();
  };

  private onBarMove = (e: PointerEvent): void => {
    if (!this.scrub || e.pointerId !== this.scrub.id) return;
    this.handlers.scrubTo?.(this.posFromX(e.clientX, this.scrub.offset));
  };

  private onBarUp = (e: PointerEvent): void => {
    if (!this.scrub || e.pointerId !== this.scrub.id) return;
    this.scrub = null;
    this.indBar.el.classList.remove('is-dragging');
    this.handlers.scrubEnd?.();
  };

  private onBarKey = (e: KeyboardEvent): void => {
    const h = this.handlers;
    const map: Record<string, (() => void) | undefined> = {
      ArrowLeft: h.prev,
      ArrowDown: h.prev,
      ArrowRight: h.next,
      ArrowUp: h.next,
      Home: () => h.go?.(0),
      End: () => h.go?.(this.n - 1),
      PageUp: () => h.monthJump?.(-1),
      PageDown: () => h.monthJump?.(1),
    };
    const act = map[e.key];
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  };

  private build(works: readonly Work[]): void {
    this.builtFor = works;
    this.labelled = -1;
    this.markedCur = -1;
    this.markedMembers = null;
    this.ticks = [];
    const n = (this.n = works.length);
    const trackPx = (this.trackW = this.track.clientWidth);
    const m = (this.m = tickCount(n, trackPx));
    this.baseH = new Array<number>(m).fill(8);
    this.waved = [];
    const spacing = trackPx > 0 && m > 1 ? trackPx / (m - 1) : 28;
    const hitW = Math.max(6, Math.min(28, Math.floor(spacing)));
    const nodes: HTMLElement[] = [];
    for (let b = 0; b < m; b++) {
      const mark = el('span', { class: 'tl-mark' });
      const btn = el('button', { type: 'button', class: 'tl-tick' }, [mark]);
      btn.style.left = `${r3(tickPosition(b, n, m) * 100)}%`;
      btn.style.width = `${hitW}px`;
      btn.style.marginLeft = `${-hitW / 2}px`;
      btn.addEventListener('click', () => this.handlers.go?.(m === n ? b : bucketStart(b, n, m)));
      nodes.push(btn);
      this.ticks.push({ btn, mark: new Styled(mark) });
    }
    this.tickLayer.replaceChildren(...nodes);
    this.indBar.attr('aria-valuemax', String(n));
  }

  private labelTicks(works: readonly Work[]): void {
    const n = this.n, m = this.m;
    const date = (w: Work | undefined) => w?.date || t('date.unknown');
    this.ticks.forEach((tk, b) => {
      if (m === n) {
        const w = works[b];
        tk.btn.setAttribute('aria-label', t('timeline.tick', { title: displayTitle(w), date: date(w) }));
      } else {
        const from = bucketStart(b, n, m), to = bucketStart(b + 1, n, m) - 1;
        tk.btn.setAttribute(
          'aria-label',
          t('timeline.tickRange', { from: date(works[from]), to: date(works[to]), n: to - from + 1 }),
        );
      }
    });
  }

  private markTicks(cur: number, members: readonly number[], color: string | null): void {
    const n = this.n, m = this.m;
    const curB = m === n ? cur : bucketOf(cur, n, m);
    if (curB === this.markedCur && members === this.markedMembers && color === this.markedColor) return;
    this.markedCur = curB;
    this.markedMembers = members;
    this.markedColor = color;
    const seriesBg = color ?? 'var(--color-tick-series)';
    const same = new Set<number>();
    for (const i of members) same.add(m === n ? i : bucketOf(i, n, m));
    for (let b = 0; b < this.ticks.length; b++) {
      const isCur = b === curB;
      const inSeries = same.has(b);
      const mark = this.ticks[b].mark;
      const h = isCur ? 18 : inSeries ? 12 : 8;
      this.baseH[b] = h;
      mark.set('height', `${h}px`);
      mark.set('background', isCur ? 'var(--color-tick-current)' : inSeries ? seriesBg : 'var(--color-tick-other)');
    }
  }

  private renderWave(indLeft: number, vel: number, n: number): void {
    const m = this.ticks.length;
    const w = this.trackW;
    const strength = reducedMotion.matches ? 0 : waveStrength(vel);
    const next: number[] = [];
    if (m > 0 && w > 0 && strength > 0.01) {
      const spacing = m > 1 ? w / (m - 1) : w;
      const sigma = waveSigma(spacing);
      const x = indLeft * w;
      const reach = Math.ceil((sigma * (1 + WAVE_WAKE) * 3) / spacing) + 1;
      const center = Math.round(indLeft * (m - 1));
      const dir = Math.sign(vel);
      for (let b = Math.max(0, center - reach); b <= Math.min(m - 1, center + reach); b++) {
        const lift = waveLift(tickPosition(b, n, m) * w - x, sigma, strength, dir);
        if (lift < 0.25) continue;
        const base = this.baseH[b] ?? 8;
        this.ticks[b].mark.set('transform', `scaleY(${r3(waveHeight(base, lift) / base)})`);
        next.push(b);
      }
    }
    if (this.waved.length) {
      const keep = new Set(next);
      for (const b of this.waved) if (!keep.has(b)) this.ticks[b]?.mark.set('transform', 'none');
    }
    this.waved = next;
  }

  private leftOf(i: number, n: number): string {
    return `${r3(n > 1 ? (i / (n - 1)) * 100 : 50)}%`;
  }

  private buildLabels(works: readonly Work[]): void {
    const n = works.length;
    this.labels = timelineLabels(works.map((w) => w.date), lang());
    this.labelNodes = this.labels.map((l) => {
      const s = el('span', { class: `tl-label tl-label--${l.kind}` }, [l.text]);
      s.style.left = this.leftOf(l.index, n);
      return s;
    });
    this.labelLayer.replaceChildren(...this.labelNodes);
    this.layoutLabels();
  }

  private layoutLabels(): void {
    if (!this.labels.length) return;
    const w = this.track.clientWidth;
    if (w <= 0) return;
    const n = Math.max(1, this.n - 1);
    const xs = this.labels.map((l) => (this.n > 1 ? (l.index / n) * w : w / 2));
    const show = placeLabels(this.labels, xs, 34, this.n);
    this.labelNodes.forEach((node, i) => node.classList.toggle('is-hidden', !show[i]));
  }

  render(f: TimelineFrame): void {
    this.last = f;
    const { works, cur } = f;
    if (this.builtFor !== works) this.build(works);
    if (this.labelled !== f.labelsVersion) {
      this.labelled = f.labelsVersion;
      this.labelTicks(works);
      this.buildLabels(works);
    }
    if (works.length) this.markTicks(cur, f.members, f.seriesColor);
    const ind = indicator(f.pos, works.length, f.vel);
    this.indPos.set('transform', `translateX(${r3(ind.left * 100)}%)`);
    this.indBar.set('width', `${ind.width}px`);
    this.renderWave(ind.left, f.vel, works.length);
    this.strip.update(works, f.pos);
    const w = works[cur];
    this.indBar.attr('aria-valuenow', String(cur + 1));
    this.indBar.attr('aria-valuetext', w ? t('timeline.scrubValue', { i: cur + 1, n: works.length, title: displayTitle(w) }) : '');
  }
}
