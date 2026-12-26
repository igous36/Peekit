// Waterfall wall view: masonry cards, scroll rail, peek and selection

import type { Work } from '../data/types';
import { displayTitle } from '../data/series-ops';
import { lang, langTag, t } from '../i18n';
import { clamp } from '../engine/math';
import { monthKey, monthLabel } from '../engine/months';
import { clampRating } from '../engine/rating';
import { WheelSense } from '../engine/trackpad';
import type { Spring } from '../engine/springs';
import {
  DEFAULT_WALL, WALL_LEVELS, anchorScroll, centerItem, easeIn, lerp, maxScrollOf, orderStep, parseWallSettings, railMarks,
  railScroll, railSegments, railThumb, rangeBetween, rippleDelay, rubberScroll, springFrame, springSettle, stepLevel, visibleItems,
  wallColumns, wallGroups, wallLayout, wallNeighbor,
  type WallArrow, type WallBox, type WallGroup, type WallLayout, type WallOrder, type WallSettings,
} from '../engine/wall';
import { spring } from '../tokens';
import { artKey, fillArt } from './art';
import { menuPoint, type CtxItem } from './context-menu';
import { Dropdown } from './dropdown';
import { StarRow } from './stars';
import {
  el, svgIcon, Styled, ICON_BOARD, ICON_CHECK, ICON_CHEVRON_DOWN, ICON_CLOSE, ICON_DOWNLOAD, ICON_HINT_MAGNIFY, ICON_IMAGE,
  ICON_MOVE_TO, ICON_PLUS, ICON_REMOVE, ICON_SHUFFLE, ICON_SORT, ICON_STAR, ICON_TRASH,
} from './dom';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WallBatch {
  board(list: Work[], x: number, y: number): void;
  series(list: Work[], x: number, y: number): void;
  exportWorks(list: Work[]): void;
  remove(list: Work[]): void;
}

export interface WallHost {
  works(): readonly Work[];
  seriesOf(w: Work): { name: string; color: string };
  thumb(w: Work): string | undefined;
  big(w: Work): string | undefined;
  artError(id: string, original: boolean, src: string): void;
  wantThumbs(center: number, list: readonly number[]): void;
  stageRect(i: number): Rect | null;
  peekChanged(i: number | null): void;
  exited(i: number): void;
  closed(): void;
  rate(list: Work[], n: number): void;
  menu(i: number, x: number, y: number, extra: CtxItem[]): void;
  showMenu(items: CtxItem[], x: number, y: number, label: string): void;
  menuOpen(): boolean;
  blocked(): boolean;
  toast(msg: string): void;
  batch: WallBatch;
}

interface Card {
  i: number;
  node: HTMLElement;
  pos: Styled;
  face: HTMLElement;
  canvas: HTMLElement;
  dot: Styled;
  title: Styled;
  stars: HTMLElement;
  key: string;
  capKey: string;
}

interface Anim {
  kind: 'move' | 'enter' | 'leave';
  t0: number;
  delay: number;
  s: Spring;
  from?: Rect;
  r0?: number;
  dx?: number;
  dy?: number;
  z?: number;
}

interface PeekAnim {
  from: Rect;
  to: Rect | null;
  t0: number;
  r0: number;
  r1: number;
}

const STORE_KEY = 'peekit:wall';
const SCROLL_SPRING: Spring = [190, 27];
const MOUNT_MARGIN = 0.6;
const LEAVE_MS = 200;
const DRAG_PX = 6;
const HOLD_MS = 380;
const RATE_REFLOW_MS = 700;
const TILE_R = 10;
const ART_R = 14;
const PEEK_TOP = 76;
const PEEK_BOTTOM = 92;
const PEEK_SIDE = 40;
const INFO_W = 300;
const INFO_GAP = 24;
const SIDE_MIN = 1080;

const now = (): number => performance.now();
const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

function loadSettings(): WallSettings & { seen: boolean } {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
    return { ...parseWallSettings(raw), seen: !!(raw && raw.seen) };
  } catch {
    return { ...DEFAULT_WALL, seen: false };
  }
}

const ymFormats = new Map<string, Intl.DateTimeFormat>();
function yearMonth(mk: string): string {
  if (!mk) return t('date.unknown');
  const tag = langTag(lang());
  let f = ymFormats.get(tag);
  if (!f) {
    f = new Intl.DateTimeFormat(tag, { year: 'numeric', month: 'long', timeZone: 'UTC' });
    ymFormats.set(tag, f);
  }
  return f.format(new Date(Date.UTC(Number(mk.slice(0, 4)), Number(mk.slice(5, 7)) - 1, 1)));
}

export class WallView {
  readonly root: HTMLElement;
  readonly tools: HTMLElement;
  readonly scrim: HTMLElement;
  readonly peekEl: HTMLElement;
  readonly hint: HTMLElement;

  private inner: HTMLElement;
  private rail: HTMLElement;
  private railTrack: HTMLElement;
  private railHeight = 0;
  private railMarksEl: HTMLElement;
  private railLabs: HTMLElement;
  private railThumbEl: Styled;
  private railBubble: HTMLElement;
  private selbar: HTMLElement;
  private selCount: HTMLElement;
  private selStars: StarRow;
  private meter: HTMLElement;
  private meterKnob: Styled;
  private meterCols: Styled;
  private count: Styled;
  private arrangeLabel: Styled;
  private arrange: Dropdown;
  private arrangePanel: HTMLElement;

  private settings = loadSettings();
  private seed = Math.floor(Math.random() * 1e9);
  private works: readonly Work[] = [];
  private L: WallLayout | null = null;
  private vw = window.innerWidth;
  private vh = window.innerHeight;

  private phase: 'closed' | 'open' | 'leaving' = 'closed';
  private busyUntil = 0;
  private origin = 0;
  private scroll = 0;
  private scrollT = 0;
  private sv = 0;
  private dragging = false;
  private railDrag: { off: number; jump: boolean } | null = null;
  private raf = 0;
  private last = 0;

  private cards = new Map<number, Card>();
  private pool: Card[] = [];
  private anims = new Map<number, Anim>();
  private heads: HTMLElement[] = [];
  private headKey = '';

  private hover: number | null = null;
  private focus: number | null = null;
  private keyed = false;
  private sel = new Set<string>();
  private anchor: string | null = null;
  private swallow = false;

  private peek: number | null = null;
  private peekAnim: PeekAnim | null = null;
  private peekKey = '';
  private spaceAt = 0;
  private spaceHeld = false;

  private bubbleOn = false;
  private bubbleTimer = 0;
  private meterTimer = 0;
  private reflowTimer = 0;
  private ratingReflowDue = false;
  private resizeTimer = 0;
  private exitTimer = 0;
  private hintTimer = 0;
  private wantKey = '';
  private wheel = new WheelSense();
  private zoomAcc = 0;
  private zoomAt = 0;
  private marks: { at: number; node: HTMLElement }[] = [];

  constructor(private host: WallHost) {
    this.inner = el('div', { class: 'wall-in' });
    this.root = el('section', { class: 'wall', tabindex: 0, hidden: true, 'data-i18n-aria': 'wall.aria' }, [
      el('div', { class: 'wall-port' }, [this.inner]),
    ]);

    this.railMarksEl = el('div', { class: 'wall-rail-marks' });
    const thumb = el('div', { class: 'wall-rail-thumb' });
    this.railThumbEl = new Styled(thumb);
    this.railTrack = el('div', { class: 'wall-rail-track' }, [this.railMarksEl, thumb]);
    this.railLabs = el('div', { class: 'wall-rail-labs', 'aria-hidden': 'true' });
    this.railBubble = el('div', { class: 'wall-rail-bubble', 'aria-hidden': 'true' });
    this.rail = el('div', {
      class: 'wall-rail', role: 'scrollbar', 'aria-orientation': 'vertical', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0,
      'data-i18n-aria': 'wall.rail',
    }, [this.railTrack, this.railLabs, this.railBubble]);
    this.root.append(this.rail);

    this.selCount = el('span', { class: 'wall-sel-n' });
    this.selStars = new StarRow({ label: (n) => t('rating.set', { n }), onPick: (n) => {
        const list = this.selected();
        this.rateList(list, list.length && list.every((w) => clampRating(w.rating) === n) ? 0 : n);
      }, size: 15, cls: 'wall-sel-stars' });
    const act = (icon: Parameters<typeof svgIcon>[0], key: 'wall.addToBoard' | 'wall.moveSeries' | 'wall.export' | 'wall.remove', run: (b: HTMLButtonElement) => void) => {
      const b = el('button', {
        type: 'button', class: 'wall-sel-btn', title: t(key), 'aria-label': t(key), 'data-i18n-title': key, 'data-i18n-aria': key,
      }, [svgIcon(icon, 16), el('span', { 'data-i18n': key, 'aria-hidden': 'true' }, [t(key)])]);
      b.addEventListener('click', () => run(b));
      return b;
    };
    const clear = el('button', { type: 'button', class: 'icon-btn wall-sel-x', 'data-i18n-aria': 'wall.clearSel', 'data-i18n-title': 'wall.clearSel' }, [
      svgIcon(ICON_CLOSE, 16),
    ]);
    clear.addEventListener('click', () => this.clearSel());
    this.selbar = el('div', { class: 'wall-selbar', role: 'toolbar', 'data-i18n-aria': 'wall.selection' }, [
      this.selCount,
      this.selStars.root,
      el('span', { class: 'wall-sel-sep', 'aria-hidden': 'true' }),
      act(ICON_BOARD, 'wall.addToBoard', (b) => {
        const r = b.getBoundingClientRect();
        this.host.batch.board(this.selected(), r.left, r.top - 8);
      }),
      act(ICON_MOVE_TO, 'wall.moveSeries', (b) => {
        const r = b.getBoundingClientRect();
        this.host.batch.series(this.selected(), r.left, r.top - 8);
      }),
      act(ICON_DOWNLOAD, 'wall.export', () => this.host.batch.exportWorks(this.selected())),
      act(ICON_TRASH, 'wall.remove', () => this.host.batch.remove(this.selected())),
      clear,
    ]);
    this.root.append(this.selbar);

    const knob = el('span', { class: 'wall-meter-knob' });
    const cols = el('span', { class: 'wall-meter-cols' });
    this.meterKnob = new Styled(knob);
    this.meterCols = new Styled(cols);
    this.meter = el('div', { class: 'wall-meter', 'aria-hidden': 'true' }, [
      el('span', { 'data-i18n': 'wall.meterBig' }, [t('wall.meterBig')]),
      el('div', { class: 'wall-meter-track' }, [knob, cols]),
      el('span', { 'data-i18n': 'wall.meterSmall' }, [t('wall.meterSmall')]),
    ]);
    this.root.append(this.meter);

    this.scrim = el('div', { class: 'wall-scrim', 'aria-hidden': 'true' });
    this.peekEl = el('div', { class: 'wall-peek', 'data-i18n-title': 'wall.peekClose' });
    this.hint = el('div', { class: 'wall-hint', 'aria-hidden': 'true' });
    this.scrim.addEventListener('click', () => this.closePeek());
    this.peekEl.addEventListener('click', () => this.closePeek());
    for (const x of [this.scrim, this.peekEl]) x.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
    this.peekEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.peek !== null) this.openMenu(this.peek, e);
    });

    const label = el('span', { class: 'set-chip-name' });
    this.arrangeLabel = new Styled(label);
    const chip = el('button', { type: 'button', class: 'set-chip wall-arrange-chip', 'aria-controls': 'wall-arrange' }, [
      svgIcon(ICON_SORT, 15), label, el('span', { class: 'set-chip-caret' }, [svgIcon(ICON_CHEVRON_DOWN, 14)]),
    ]);
    this.arrangePanel = el('div', { id: 'wall-arrange', class: 'menu-panel wall-arrange-panel', role: 'menu' });
    const arrangeRoot = el('div', { class: 'set-switch wall-arrange' }, [chip, this.arrangePanel]);
    this.arrange = new Dropdown(arrangeRoot, chip, this.arrangePanel, () => this.buildArrange());
    const count = el('span', { class: 'wall-count' });
    this.count = new Styled(count);
    this.tools = el('span', { class: 'wall-tools' }, [el('span', { class: 'wall-tools-sep', 'aria-hidden': 'true' }), arrangeRoot, count]);

    this.bindPointer();
    this.bindRail();
    window.addEventListener('pointerdown', () => {
      this.swallow = this.phase === 'open' && (this.host.menuOpen() || this.arrange.isOpen);
    }, true);
    document.addEventListener('keydown', this.onKey);
    document.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', () => {
      if (this.phase !== 'open') return;
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.onResize(), 90);
    });
  }

  get isOpen(): boolean {
    return this.phase !== 'closed';
  }

  get peeking(): number | null {
    return this.peek;
  }

  private get reduced(): boolean {
    return reducedQuery.matches;
  }

  private sp(s: Spring): Spring {
    return this.reduced ? spring.reducedMotion : s;
  }

  private get busy(): boolean {
    return this.phase !== 'open' || now() < this.busyUntil;
  }

  open(origin: number, rects: ReadonlyMap<number, Rect>): void {
    if (this.phase !== 'closed') return;
    this.works = this.host.works();
    if (!this.works.length) return;
    this.phase = 'open';
    this.origin = clamp(origin, 0, this.works.length - 1);
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.root.hidden = false;
    this.sel.clear();
    this.anchor = null;
    this.focus = null;
    this.hover = null;
    this.keyed = false;
    this.relayout(false, null);
    const b = this.L!.boxes.get(this.origin)!;
    this.scroll = this.scrollT = clamp(b.y + b.h / 2 - this.vh / 2 + 6, 0, maxScrollOf(this.L!, this.vh));
    this.sv = 0;
    const t0 = now();
    if (!this.reduced) {
      const oc = { x: b.x + b.w / 2, y: b.y + b.h / 2 - this.scroll };
      for (const i of visibleItems(this.L!, this.scroll, this.vh, 0)) {
        const r = rects.get(i);
        if (r) {
          this.anims.set(i, {
            kind: 'move', t0, delay: 0, s: spring.settleStandard, r0: ART_R, z: i === this.origin ? 40 : 30,
            from: { x: r.x, y: r.y + this.scroll, w: r.w, h: r.h },
          });
          continue;
        }
        const q = this.L!.boxes.get(i)!;
        const d = Math.hypot(q.x + q.w / 2 - oc.x, q.y - this.scroll + q.h / 2 - oc.y);
        this.anims.set(i, { kind: 'enter', t0, delay: rippleDelay(d), s: spring.settleStandard });
      }
    }
    this.busyUntil = t0 + 320;
    this.syncSel();
    this.root.focus({ preventScroll: true });
    if (!this.settings.seen) {
      this.settings.seen = true;
      this.save();
      this.hintTimer = window.setTimeout(() => {
        if (this.phase === 'open' && this.peek === null) this.host.toast(t('wall.firstHint'));
      }, 700);
    }
  }

  leave(): void {
    if (this.phase !== 'open') return;
    if (this.peek !== null) {
      this.exit(this.peek, true);
      return;
    }
    this.exit(this.origin, false);
  }

  openTarget(): void {
    if (this.peek !== null) this.exit(this.peek, true);
  }

  exit(i: number, fromPeek: boolean): void {
    if (this.phase !== 'open' || !this.L) return;
    this.arrange.close(false);
    const t0 = now();
    const to = this.host.stageRect(i);
    const box = this.L.boxes.get(i);
    const src = fromPeek && this.peek !== null ? this.peekRect() : box ? this.slotRect(box) : null;
    const visible = !!src && (fromPeek || (src.y + src.h > 40 && src.y < this.vh - 20));
    this.phase = 'leaving';
    this.scrollT = this.scroll;
    this.sv = 0;
    this.anims.clear();
    this.root.classList.add('is-leaving');
    this.clearSel(true);
    this.hideBubble(0);
    const cx = src ? src.x + src.w / 2 : this.vw / 2, cy = src ? src.y + src.h / 2 : this.vh / 2;
    for (const [k, c] of this.cards) {
      if (k === i && visible && !fromPeek) continue;
      const q = this.L.boxes.get(k);
      if (!q) continue;
      const sy = q.y - this.scroll;
      const d = Math.hypot(q.x + q.w / 2 - cx, sy + q.h / 2 - cy);
      this.anims.set(k, {
        kind: 'leave', t0, delay: this.reduced ? 0 : Math.min(110, d * 0.08), s: spring.settleStandard,
        dx: this.reduced ? 0 : (q.x + q.w / 2 - cx) * 0.05, dy: this.reduced ? 0 : (sy + q.h / 2 - cy) * 0.05,
      });
      c.node.classList.remove('is-focus');
    }
    for (const h of this.heads) h.classList.add('is-leaving');
    let flyMs = LEAVE_MS + 120;
    if (visible && to && src) {
      if (fromPeek) {
        this.peekAnim = { from: src, to, t0, r0: ART_R, r1: ART_R };
        this.root.classList.remove('has-peek');
        this.scrim.classList.remove('is-shown');
        this.hint.classList.remove('is-shown');
      } else {
        this.anims.set(i, {
          kind: 'move', t0, delay: 0, s: spring.settleStandard, z: 50, r0: TILE_R,
          from: { x: src.x, y: src.y + this.scroll, w: src.w, h: src.h },
        });
        const c = this.cards.get(i);
        c?.node.classList.add('is-fly');
        this.flyTo = { i, rect: to };
      }
      flyMs = Math.min(springSettle(this.sp(spring.settleStandard), 0.01) * 1000, 520);
    } else if (fromPeek) {
      this.scrim.classList.remove('is-shown');
      this.hint.classList.remove('is-shown');
      this.peekEl.classList.add('is-fading');
    }
    this.kick();
    this.exitTimer = window.setTimeout(() => this.finishExit(i), flyMs);
  }

  private flyTo: { i: number; rect: Rect } | null = null;

  private finishExit(i: number): void {
    if (this.phase !== 'leaving') return;
    this.host.exited(i);
    this.root.classList.add('is-handoff');
    this.exitTimer = window.setTimeout(() => this.closeNow(), 260);
  }

  closeNow(): void {
    if (this.phase === 'closed') return;
    const hadPeek = this.peek !== null;
    this.phase = 'closed';
    this.arrange.close(false);
    window.clearTimeout(this.exitTimer);
    window.clearTimeout(this.resizeTimer);
    window.clearTimeout(this.reflowTimer);
    this.ratingReflowDue = false;
    window.clearTimeout(this.hintTimer);
    window.clearTimeout(this.meterTimer);
    this.meter.classList.remove('is-shown');
    window.cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0;
    this.root.hidden = true;
    this.root.classList.remove('is-handoff', 'is-leaving', 'has-peek', 'has-sel', 'is-grab', 'is-keyed');
    this.peek = null;
    this.spaceHeld = false;
    this.finishClosePeek();
    this.peekEl.classList.remove('is-fading');
    this.scrim.classList.remove('is-shown');
    this.hint.classList.remove('is-shown');
    this.flyTo = null;
    this.L = null;
    this.works = [];
    this.anims.clear();
    for (const c of this.cards.values()) this.release(c);
    this.cards.clear();
    // 保留节点池，但关闭视图后不让离屏卡片继续持有已解码的图片。
    for (const c of this.pool) {
      c.canvas.replaceChildren();
      c.key = '';
    }
    for (const h of this.heads) h.remove();
    this.heads = [];
    this.headKey = '';
    this.sel.clear();
    this.railDrag = null;
    this.rail.classList.remove('is-drag');
    this.dragging = false;
    this.hideBubble(0);
    if (hadPeek) this.host.peekChanged(null);
    this.host.closed();
  }

  refresh(force = false): void {
    if (this.phase !== 'open') return;
    const works = this.host.works();
    if (force || works !== this.works) {
      if (this.closing !== null) this.finishClosePeek();
      const keep = this.peek ?? this.centerIndex();
      const oldBox = keep !== null ? this.L?.boxes.get(keep) : undefined;
      const oldScroll = this.scroll;
      const keepId = keep !== null ? this.works[keep]?.id : undefined;
      const peekId = this.peek !== null ? this.works[this.peek]?.id : undefined;
      const originId = this.works[this.origin]?.id;
      this.works = works;
      if (!works.length) {
        this.closeNow();
        return;
      }
      this.headKey = '';
      const indices = new Map(works.map((w, i) => [w.id, i]));
      this.origin = indices.get(originId) ?? Math.min(this.origin, works.length - 1);
      for (const id of this.sel) if (!indices.has(id)) this.sel.delete(id);
      if (this.anchor && !indices.has(this.anchor)) this.anchor = null;
      for (const c of this.cards.values()) this.release(c);
      this.cards.clear();
      this.hover = this.focus = null;
      const at = keepId ? indices.get(keepId) : undefined;
      this.relayout(false, null);
      if (at !== undefined && oldBox && this.L) {
        const b = this.L.boxes.get(at)!;
        this.scroll = this.scrollT = anchorScroll(oldBox, oldScroll, b, maxScrollOf(this.L, this.vh));
      }
      if (this.peek !== null) {
        const pi = peekId ? indices.get(peekId) : undefined;
        if (pi !== undefined) {
          this.peek = pi;
          this.host.peekChanged(pi);
          this.paintPeek(false);
          this.renderHint();
        } else this.closePeek(true);
      }
      this.syncSel();
      return;
    }
    for (const c of this.cards.values()) this.paintCard(c);
    if (this.peek !== null) this.paintPeek(false);
  }

  setRated(): void {
    for (const c of this.cards.values()) this.paintCard(c);
    if (this.settings.order !== 'rating') return;
    window.clearTimeout(this.reflowTimer);
    this.ratingReflowDue = false;
    this.reflowTimer = window.setTimeout(() => {
      this.ratingReflowDue = true;
      this.kick();
    }, RATE_REFLOW_MS);
  }

  private save(): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.settings));
    } catch {
    }
  }

  private centerIndex(): number | null {
    return this.L ? centerItem(this.L, this.scroll, this.vh) : null;
  }

  private relayout(animate: boolean, anchor: number | null, fallbackScroll = this.scroll): void {
    window.clearTimeout(this.reflowTimer);
    this.ratingReflowDue = false;
    const works = this.works;
    // 分组里的下标只对本次布局的作品列表有效，切换预览集后不能复用。
    const groups = wallGroups(works, this.settings.order, this.settings.monthHeads, this.seed);
    const old = this.L, oldScroll = this.scroll;
    const width = this.root.clientWidth || this.vw;
    this.L = wallLayout(groups, (i) => {
      const w = works[i];
      return w.width && w.height ? w.width / w.height : NaN;
    }, width, this.settings.level);
    const max = maxScrollOf(this.L, this.vh);
    if (old && anchor !== null && old.boxes.get(anchor) && this.L.boxes.get(anchor)) {
      this.scroll = this.scrollT = anchorScroll(old.boxes.get(anchor)!, oldScroll, this.L.boxes.get(anchor)!, max);
    } else {
      this.scroll = this.scrollT = clamp(fallbackScroll, 0, max);
    }
    this.sv = 0;
    this.anims.clear();
    if (animate && old && !this.reduced) {
      const t0 = now();
      const before = new Set(visibleItems(old, oldScroll, this.vh, 200));
      for (const i of visibleItems(this.L, this.scroll, this.vh, 200)) {
        const q = old.boxes.get(i);
        // 屏外作品沿用入场动效，避免随机排列时从几万像素外飞入。
        if (!q || !before.has(i)) {
          this.anims.set(i, { kind: 'enter', t0, delay: 0, s: spring.settleStandard });
          continue;
        }
        this.anims.set(i, { kind: 'move', t0, delay: 0, s: spring.settleStandard, r0: TILE_R, from: { x: q.x, y: q.y - oldScroll + this.scroll, w: q.w, h: q.h } });
      }
    }
    this.buildHeads(groups, animate);
    this.buildRail(groups);
    this.count.text(t('pill.count', { n: works.length }));
    this.arrangeLabel.text(t(`wall.order.${this.settings.order}`));
    this.wantKey = '';
    this.kick();
  }

  private buildHeads(groups: readonly WallGroup[], animate: boolean): void {
    const L = this.L!;
    const key = `${groups.map((g) => `${g.key}:${g.items.length}`).join('|')}@${L.width}:${L.cols}`;
    if (key === this.headKey && this.heads.length === L.heads.length) {
      L.heads.forEach((h, k) => (this.heads[k].style.transform = `translate(${h.x}px, ${h.y}px)`));
      return;
    }
    this.headKey = key;
    for (const h of this.heads) h.remove();
    this.heads = L.heads.map((h) => {
      const g = groups[h.group];
      const kids: (Node | string)[] = [];
      if (g.kind === 'series') {
        const s = this.host.seriesOf(this.works[g.items[0]]);
        kids.push(el('i', { class: 'dot', style: `background:${s.color}` }), el('span', {}, [s.name]));
      } else if (g.kind === 'rating') {
        if (g.rating) kids.push(el('span', { class: 'wall-head-stars' }, Array.from({ length: g.rating }, () => svgIcon(ICON_STAR, 12, 2))));
        else kids.push(el('span', {}, [t('wall.unrated')]));
      } else if (g.kind === 'month') {
        kids.push(el('span', {}, [yearMonth(g.month ?? '')]));
      }
      kids.push(el('span', { class: 'wall-head-n' }, [t('pill.count', { n: g.items.length })]));
      const node = el('div', { class: `wall-head${animate ? ' is-new' : ''}` }, kids);
      node.style.transform = `translate(${h.x}px, ${h.y}px)`;
      this.inner.append(node);
      return node;
    });
  }

  private buildRail(groups: readonly WallGroup[]): void {
    const L = this.L!;
    const H = this.railTrack.clientHeight || Math.max(0, this.vh - 92 - 22);
    this.railHeight = H;
    const o = this.settings.order;
    const segs: HTMLElement[] = [];
    if (o === 'series' || o === 'rating') {
      for (const s of railSegments(L, groups, H, this.vh)) {
        const g = groups[s.group];
        const color = g.kind === 'series'
          ? this.host.seriesOf(this.works[g.items[0]]).color
          : g.rating ? `color-mix(in srgb, var(--color-accent) ${40 + g.rating * 12}%, var(--color-tick))` : 'var(--color-tick-other)';
        const gap = s.group > 0 ? 2 : 0;
        const node = el('i', { class: 'wall-rail-seg' });
        node.style.top = `${s.from + gap}px`;
        node.style.height = `${Math.max(2, s.to - s.from - gap - (s.group < groups.length - 1 ? 2 : 0))}px`;
        node.style.background = color;
        segs.push(node);
      }
    }
    const marks = railMarks(L, groups, this.works, o, H, this.vh);
    this.marks = [];
    const labs: HTMLElement[] = [];
    for (const m of marks) {
      let node: HTMLElement;
      if (m.kind === 'group') {
        const g = groups[m.group!];
        const kids: (Node | string)[] = [];
        if (g.kind === 'series') {
          const s = this.host.seriesOf(this.works[g.items[0]]);
          kids.push(el('i', { class: 'dot', style: `background:${s.color}` }), s.name);
        } else kids.push(g.rating ? t('wall.stars', { n: g.rating }) : t('wall.unrated'));
        node = el('span', { class: 'wall-rail-lab is-group' }, kids);
      } else {
        node = el('span', { class: `wall-rail-lab${m.kind === 'year' ? ' is-year' : ''}` }, [
          m.kind === 'year' ? m.text! : monthLabel(Number(m.text), lang()),
        ]);
        if (m.kind === 'year') {
          const tick = el('i', { class: 'wall-rail-tick' });
          tick.style.top = `${m.at}px`;
          segs.push(tick);
        }
      }
      node.style.top = `${clamp(m.at, 11, H - 11)}px`;
      labs.push(node);
      this.marks.push({ at: m.at, node });
    }
    this.railMarksEl.replaceChildren(...segs);
    this.railLabs.replaceChildren(...labs);
    this.rail.classList.toggle('is-flat', L.height <= this.vh + 1);
  }

  private onResize(): void {
    if (this.phase !== 'open') return;
    const anchor = this.peek ?? this.centerIndex();
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.relayout(true, anchor);
    if (this.peek !== null && this.peekAnim) {
      this.peekAnim = { from: this.peekRect(), to: null, t0: now() - 5000, r0: ART_R, r1: ART_R };
    }
    if (this.arrange.isOpen) this.buildArrange();
  }

  kick(): void {
    if (this.phase === 'closed' || this.raf) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (ts: number): void => {
    // 定时器只唤醒帧循环，分组、滚动位置和卡片坐标在同一帧更新。
    if (this.ratingReflowDue && this.phase === 'open') {
      this.relayout(true, this.target() ?? this.centerIndex());
    }
    this.raf = 0;
    if (this.phase === 'closed') return;
    const dt = this.last ? Math.min(1 / 30, Math.max(0.001, (ts - this.last) / 1000)) : 1 / 60;
    this.last = ts;
    let active = false;
    if (!this.dragging && !(this.railDrag && !this.railDrag.jump)) {
      const [k, c] = SCROLL_SPRING;
      const h = dt / 4;
      for (let s = 0; s < 4; s++) {
        this.sv += (-k * (this.scroll - this.scrollT) - c * this.sv) * h;
        this.scroll += this.sv * h;
      }
      if (Math.abs(this.scroll - this.scrollT) < 0.3 && Math.abs(this.sv) < 4) {
        this.scroll = this.scrollT;
        this.sv = 0;
      } else active = true;
    }
    if (this.render(now())) active = true;
    if (active || this.dragging || this.railDrag) this.raf = requestAnimationFrame(this.frame);
    else this.last = 0;
  };

  private slotRect(b: WallBox): Rect {
    return { x: b.x, y: b.y - this.scroll, w: b.w, h: b.h };
  }

  private render(tnow: number): boolean {
    const L = this.L;
    if (!L) return false;
    this.inner.style.transform = `translate3d(0, ${-Math.round(this.scroll * 100) / 100}px, 0)`;
    const mounted = visibleItems(L, this.scroll, this.vh, this.vh * MOUNT_MARGIN);
    const want = new Set(mounted);
    for (const i of this.anims.keys()) {
      if (this.phase === 'leaving') want.add(i);
      else if (!want.has(i)) this.anims.delete(i);
    }
    for (const [i, c] of this.cards) {
      if (!want.has(i)) {
        this.release(c);
        this.cards.delete(i);
      }
    }
    let animating = false;
    for (const i of want) {
      const b = L.boxes.get(i);
      if (!b) continue;
      let c = this.cards.get(i);
      if (!c) {
        c = this.mount(i);
        this.cards.set(i, c);
      }
      if (this.placeCard(c, b, tnow)) animating = true;
    }
    const center = centerItem(L, this.scroll, this.vh, mounted);
    this.updateRail(center);
    if (this.renderPeek(tnow)) animating = true;
    if (center !== null) this.requestThumbs(center, mounted);
    return animating;
  }

  private placeCard(c: Card, b: WallBox, tnow: number): boolean {
    const a = this.anims.get(c.i);
    let x = b.x, y = b.y, w = b.w, h = b.h, o = 1, r = TILE_R, z = '';
    let live = false;
    if (a) {
      const tt = (tnow - a.t0 - a.delay) / 1000;
      if (a.kind === 'leave') {
        const q = easeIn((tnow - a.t0 - a.delay) / LEAVE_MS);
        o = 1 - q;
        x += (a.dx ?? 0) * q + b.w * 0.02 * q;
        y += (a.dy ?? 0) * q + b.h * 0.02 * q;
        w *= 1 - 0.04 * q;
        h *= 1 - 0.04 * q;
        live = q < 1;
        if (!live) o = 0;
      } else {
        const s = this.sp(a.s);
        const { progress: p, done } = springFrame(s, tt);
        if (a.kind === 'enter') {
          const k = clamp(p, 0, 1.2);
          o = clamp(k * 1.25, 0, 1);
          const sc = 0.94 + 0.06 * k;
          w = b.w * sc;
          h = b.h * sc;
          x = b.x + (b.w - w) / 2;
          y = b.y + (b.h - h) / 2 + (1 - k) * 28;
        } else if (a.from) {
          let to: Rect = b;
          if (this.flyTo && this.flyTo.i === c.i) to = { ...this.flyTo.rect, y: this.flyTo.rect.y + this.scroll };
          x = lerp(a.from.x, to.x, p);
          y = lerp(a.from.y, to.y, p);
          w = Math.max(1, lerp(a.from.w, to.w, p));
          h = Math.max(1, lerp(a.from.h, to.h, p));
          r = lerp(a.r0 ?? TILE_R, this.flyTo?.i === c.i ? ART_R : TILE_R, clamp(p, 0, 1));
          if (a.z) z = String(a.z);
        }
        if (done && this.phase !== 'leaving') {
          this.anims.delete(c.i);
          z = '';
          c.node.classList.remove('is-fly');
        } else live = !done || this.phase === 'leaving';
      }
    }
    c.pos.set('transform', `translate3d(${Math.round(x * 10) / 10}px, ${Math.round(y * 10) / 10}px, 0)`);
    c.pos.set('width', `${Math.round(w * 10) / 10}px`);
    c.pos.set('height', `${Math.round(h * 10) / 10}px`);
    c.pos.set('opacity', o >= 0.999 ? '' : String(Math.round(o * 1000) / 1000));
    c.pos.set('z-index', z);
    c.pos.set('--wall-r', `${Math.round(r * 10) / 10}px`);
    return live;
  }

  private mount(i: number): Card {
    let c = this.pool.pop();
    if (!c) {
      const canvas = el('span', { class: 'art-canvas' });
      const dot = el('i', { class: 'dot' });
      const title = el('span', { class: 'wall-cap-t' });
      const stars = el('span', { class: 'wall-cap-stars' });
      const face = el('span', { class: 'wall-face' }, [
        canvas,
        el('span', { class: 'wall-cap' }, [dot, title, stars]),
        el('span', { class: 'wall-check', 'aria-hidden': 'true' }, [svgIcon(ICON_CHECK, 13, 3)]),
      ]);
      const node = el('div', { class: 'wall-card', role: 'img' }, [face]);
      c = { i, node, pos: new Styled(node), face, canvas, dot: new Styled(dot), title: new Styled(title), stars, key: '', capKey: '' };
    }
    c.i = i;
    c.node.dataset.i = String(i);
    c.node.classList.toggle('is-sel', this.sel.has(this.works[i]?.id ?? ''));
    c.node.classList.toggle('is-focus', this.focus === i);
    c.node.classList.toggle('is-peeked', this.peek === i && this.peekAnim !== null);
    this.paintCard(c);
    this.inner.append(c.node);
    return c;
  }

  private release(c: Card): void {
    window.clearTimeout(Number(c.node.dataset.bump ?? 0));
    c.node.remove();
    c.node.classList.remove('is-sel', 'is-focus', 'is-peeked', 'is-fly', 'is-bump');
    c.pos.set('opacity', '');
    c.pos.set('z-index', '');
    if (this.pool.length < 80) this.pool.push(c);
  }

  private paintCard(c: Card): void {
    const w = this.works[c.i];
    if (!w) return;
    const src = this.host.thumb(w);
    const key = artKey(w, src);
    if (key !== c.key) {
      c.key = key;
      fillArt(c.canvas, w, src, () => {
        if (src && c.key === key && this.works[c.i] === w) this.host.artError(w.id, false, src);
      });
    }
    const s = this.host.seriesOf(w);
    const title = displayTitle(w);
    const r = clampRating(w.rating);
    const capKey = `${lang()}|${title}|${s.color}|${r}|${w.date}`;
    if (capKey !== c.capKey) {
      c.capKey = capKey;
      c.dot.set('background', s.color);
      c.title.text(title);
      c.stars.replaceChildren(...Array.from({ length: r }, () => svgIcon(ICON_STAR, 10, 2)));
      c.node.setAttribute('aria-label', t('thumb.view', { title, date: w.date || t('date.unknown') }));
    }
  }

  private requestThumbs(center: number, vis: number[]): void {
    const L = this.L;
    if (!L || this.phase !== 'open') return;
    const key = `${vis.join(',')}:${center}:${this.peek}`;
    if (key === this.wantKey) return;
    this.wantKey = key;
    const cy = this.scroll + this.vh / 2;
    const list = vis.sort((a, b) => {
      const pa = L.boxes.get(a)!, pb = L.boxes.get(b)!;
      return Math.abs(pa.y + pa.h / 2 - cy) - Math.abs(pb.y + pb.h / 2 - cy);
    });
    if (this.peek !== null) list.unshift(this.peek);
    this.host.wantThumbs(center, list);
  }

  private updateRail(i: number | null): void {
    const L = this.L!;
    const H = this.railHeight;
    const g = railThumb(H, this.vh, L.height, this.scroll);
    this.railThumbEl.set('height', `${g.size}px`);
    this.railThumbEl.set('transform', `translateY(${Math.round(g.top * 10) / 10}px)`);
    const max = maxScrollOf(L, this.vh);
    this.rail.setAttribute('aria-valuenow', String(Math.round(max ? (clamp(this.scroll, 0, max) / max) * 100 : 0)));
    if (!this.bubbleOn) return;
    const c = g.top + g.size / 2;
    this.railBubble.style.top = `${c}px`;
    const text = i === null ? '' : this.bubbleText(i);
    if (this.railBubble.dataset.t !== text) {
      this.railBubble.dataset.t = text;
      this.railBubble.replaceChildren();
      const w = i === null ? undefined : this.works[i];
      if (w && this.settings.order === 'series') {
        this.railBubble.append(el('i', { class: 'dot', style: `background:${this.host.seriesOf(w).color}` }));
      }
      this.railBubble.append(text);
    }
    for (const m of this.marks) m.node.classList.toggle('is-hid', Math.abs(m.at - c) < 26);
  }

  private bubbleText(i: number): string {
    const w = this.works[i];
    const o = this.settings.order;
    if (o === 'series') return this.host.seriesOf(w).name;
    if (o === 'rating') {
      const r = clampRating(w.rating);
      return r ? t('wall.stars', { n: r }) : t('wall.unrated');
    }
    if (o === 'random') return `${(this.L?.order.indexOf(i) ?? 0) + 1} / ${this.works.length}`;
    return yearMonth(monthKey(w.date));
  }

  private showBubble(): void {
    window.clearTimeout(this.bubbleTimer);
    this.bubbleOn = true;
    this.railBubble.classList.add('is-shown');
    this.kick();
  }

  private hideBubble(delay: number): void {
    window.clearTimeout(this.bubbleTimer);
    const off = () => {
      this.bubbleOn = false;
      this.railBubble.classList.remove('is-shown');
      for (const m of this.marks) m.node.classList.remove('is-hid');
    };
    if (delay <= 0) off();
    else this.bubbleTimer = window.setTimeout(off, delay);
  }

  private bindRail(): void {
    const thumb = this.railThumbEl.el;
    this.rail.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.busy || this.peek !== null || !this.L) return;
      e.preventDefault();
      e.stopPropagation();
      this.rail.setPointerCapture(e.pointerId);
      const H = this.railTrack.clientHeight;
      const top = this.railTrack.getBoundingClientRect().top;
      const g = railThumb(H, this.vh, this.L.height, this.scroll);
      const y = e.clientY - top;
      const onThumb = y >= g.top - 6 && y <= g.top + g.size + 6;
      this.railDrag = { off: onThumb ? clamp(y - g.top, 0, g.size) : g.size / 2, jump: !onThumb };
      this.rail.classList.add('is-drag');
      this.showBubble();
      if (onThumb) {
        this.sv = 0;
        this.scrollT = this.scroll;
      } else {
        this.scrollT = railScroll(y - g.size / 2, H, this.vh, this.L.height);
      }
      this.kick();
    });
    this.rail.addEventListener('pointermove', (e) => {
      const d = this.railDrag;
      if (!d || !this.L) return;
      const H = this.railTrack.clientHeight;
      const s = railScroll(e.clientY - this.railTrack.getBoundingClientRect().top - d.off, H, this.vh, this.L.height);
      if (d.jump) this.scrollT = s;
      else {
        this.scroll = this.scrollT = s;
        this.sv = 0;
      }
      this.kick();
    });
    const up = () => {
      if (!this.railDrag) return;
      this.railDrag = null;
      this.rail.classList.remove('is-drag');
      if (!thumb.matches(':hover')) this.hideBubble(450);
      this.kick();
    };
    this.rail.addEventListener('pointerup', up);
    this.rail.addEventListener('pointercancel', up);
    this.rail.addEventListener('lostpointercapture', up);
    thumb.addEventListener('pointerenter', () => {
      if (this.phase === 'open') this.showBubble();
    });
    thumb.addEventListener('pointerleave', () => {
      if (!this.railDrag) this.hideBubble(250);
    });
  }

  private bindPointer(): void {
    let d: { id: number; x: number; y: number; s0: number; moved: boolean; v: number; ly: number; lt: number; card: number | null } | null = null;
    const root = this.root;
    root.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.busy || this.peek !== null || !this.L) return;
      const tg = e.target as Element;
      if (tg.closest('.wall-rail, .wall-selbar, button')) return;
      if (this.swallow) {
        this.swallow = false;
        return;
      }
      const c = tg.closest<HTMLElement>('.wall-card');
      d = { id: e.pointerId, x: e.clientX, y: e.clientY, s0: this.scroll, moved: false, v: 0, ly: e.clientY, lt: now(), card: c ? Number(c.dataset.i) : null };
      this.sv = 0;
      this.scrollT = this.scroll;
      this.keyed = false;
      root.classList.remove('is-keyed');
    });
    root.addEventListener('pointermove', (e) => {
      const c = (e.target as Element).closest?.<HTMLElement>('.wall-card');
      this.hover = c ? Number(c.dataset.i) : null;
      if (!d || d.id !== e.pointerId || !this.L) return;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(e.clientX - d.x, dy) > DRAG_PX) {
        d.moved = true;
        this.dragging = true;
        root.classList.add('is-grab');
        try {
          root.setPointerCapture(e.pointerId);
        } catch {
        }
      }
      if (!d.moved) return;
      const max = maxScrollOf(this.L, this.vh);
      this.scroll = this.scrollT = rubberScroll(d.s0 - dy, max, this.vh);
      const tn = now(), ddt = Math.max(1, tn - d.lt);
      d.v = 0.75 * d.v + 0.25 * ((-(e.clientY - d.ly)) / (ddt / 1000));
      d.ly = e.clientY;
      d.lt = tn;
      this.kick();
    });
    const up = (e: PointerEvent) => {
      if (!d || d.id !== e.pointerId) return;
      const dd = d;
      d = null;
      if (dd.moved) {
        this.dragging = false;
        root.classList.remove('is-grab');
        const max = this.L ? maxScrollOf(this.L, this.vh) : 0;
        this.sv = now() - dd.lt > 80 ? 0 : dd.v;
        this.scrollT = clamp(this.scroll + this.sv * 0.2, 0, max);
        this.kick();
        return;
      }
      if (dd.card !== null && e.type === 'pointerup') this.cardClick(dd.card, e);
    };
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', up);
    root.addEventListener('lostpointercapture', up);
    root.addEventListener('pointerleave', () => {
      this.hover = null;
    });
    root.addEventListener('wheel', this.onWheel, { passive: false });
    root.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const c = (e.target as Element).closest?.<HTMLElement>('.wall-card');
      if (c && !this.busy) this.openMenu(Number(c.dataset.i), e);
    });
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (this.phase !== 'open' || this.peek !== null || !this.L) return;
    const tn = now();
    const kind = this.wheel.kind(e as WheelEvent & { wheelDeltaY?: number }, tn);
    if (e.ctrlKey || e.metaKey || kind === 'pinch') {
      this.zoomAcc += e.deltaY * (kind === 'pinch' ? 4 : 1);
      if (Math.abs(this.zoomAcc) > 36 && tn - this.zoomAt > 170) {
        const c = (e.target as Element).closest?.<HTMLElement>('.wall-card');
        this.setLevel(this.zoomAcc > 0 ? 1 : -1, c ? Number(c.dataset.i) : this.centerIndex());
        this.zoomAcc = 0;
        this.zoomAt = tn;
      }
      return;
    }
    const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * this.vh : e.deltaY;
    const max = maxScrollOf(this.L, this.vh);
    this.scrollT = clamp(this.scrollT + dy, 0, max);
    if (kind === 'pad') {
      this.scroll = this.scrollT;
      this.sv = 0;
    }
    this.kick();
  };

  private setLevel(dir: 1 | -1, anchor: number | null): void {
    const width = this.root.clientWidth || this.vw;
    const next = stepLevel(this.settings.level, dir, width);
    this.showMeter();
    if (next === this.settings.level) return;
    this.settings.level = next;
    this.save();
    this.relayout(true, anchor);
    this.showMeter();
    if (this.arrange.isOpen) this.buildArrange();
  }

  private showMeter(): void {
    const f = this.settings.level / (WALL_LEVELS.length - 1);
    this.meterKnob.set('top', `${f * 100}%`);
    this.meterCols.set('top', `${f * 100}%`);
    this.meterCols.text(t('wall.columnsN', { n: this.L?.cols ?? wallColumns(this.vw, this.settings.level) }));
    this.meter.classList.add('is-shown');
    window.clearTimeout(this.meterTimer);
    this.meterTimer = window.setTimeout(() => this.meter.classList.remove('is-shown'), 900);
  }

  private setOrder(o: WallOrder): void {
    if (o === this.settings.order && o !== 'random') return;
    if (o === 'random' && this.settings.order === 'random') this.seed = Math.floor(Math.random() * 1e9);
    this.settings.order = o;
    this.save();
    const anchor = o === 'time' || o === 'timeDesc' ? this.centerIndex() : null;
    this.relayout(true, anchor, 0);
  }

  private setMonthHeads(on: boolean): void {
    if (on === this.settings.monthHeads) return;
    this.settings.monthHeads = on;
    this.save();
    this.relayout(true, this.centerIndex());
  }

  private buildArrange(): void {
    const s = this.settings;
    const item = (o: WallOrder, trail?: Node) => {
      const on = s.order === o;
      const b = el('button', { type: 'button', class: 'menu-item', role: 'menuitemradio', 'aria-checked': String(on) }, [
        el('span', { class: 'menu-lead' }, on ? [svgIcon(ICON_CHECK, 16)] : []),
        el('span', { class: 'menu-label' }, [t(`wall.order.${o}`)]),
        ...(trail ? [el('span', { class: 'menu-trail' }, [trail])] : []),
      ]);
      b.addEventListener('click', () => {
        this.setOrder(o);
        this.buildArrange();
      });
      return b;
    };
    const timeish = s.order === 'time' || s.order === 'timeDesc';
    const toggle = el('span', { class: `toggle${s.monthHeads ? ' is-on' : ''}`, 'aria-hidden': 'true' }, [el('span', { class: 'toggle-knob' })]);
    const month = el('button', {
      type: 'button', class: `menu-item menu-pref${timeish ? '' : ' is-disabled'}`, role: 'menuitemcheckbox',
      'aria-checked': String(s.monthHeads), 'aria-disabled': String(!timeish),
    }, [el('span', { class: 'menu-pref-text' }, [el('span', { class: 'menu-pref-label' }, [t('wall.monthHeads')])]), toggle]);
    month.addEventListener('click', () => {
      if (!timeish) return;
      this.setMonthHeads(!this.settings.monthHeads);
      this.buildArrange();
    });
    const width = this.root.clientWidth || this.vw;
    const minus = el('button', { type: 'button', class: 'icon-btn wall-step', role: 'menuitem', 'data-i18n-aria': 'wall.fewer', 'aria-label': t('wall.fewer') }, [svgIcon(ICON_REMOVE, 16)]);
    const plus = el('button', { type: 'button', class: 'icon-btn wall-step', role: 'menuitem', 'data-i18n-aria': 'wall.more', 'aria-label': t('wall.more') }, [svgIcon(ICON_PLUS, 16)]);
    minus.disabled = stepLevel(s.level, -1, width) === s.level;
    plus.disabled = stepLevel(s.level, 1, width) === s.level;
    minus.addEventListener('click', () => this.setLevel(-1, this.centerIndex()));
    plus.addEventListener('click', () => this.setLevel(1, this.centerIndex()));
    const cols = el('div', { class: 'wall-cols-row', role: 'none' }, [
      el('span', { class: 'menu-label' }, [t('wall.columns')]),
      el('span', { class: 'wall-stepper' }, [minus, el('span', { class: 'wall-step-n' }, [String(this.L?.cols ?? wallColumns(width, s.level))]), plus]),
    ]);
    const focused = this.arrangePanel.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const focusRole = focused?.getAttribute('aria-label') ?? focused?.textContent ?? null;
    this.arrangePanel.replaceChildren(
      el('div', { class: 'menu-caption', 'aria-hidden': 'true' }, [t('wall.arrange')]),
      item('time', document.createTextNode(t('wall.order.timeHint'))),
      item('timeDesc', document.createTextNode(t('wall.order.timeDescHint'))),
      item('series'),
      item('rating'),
      item('random', svgIcon(ICON_SHUFFLE, 14)),
      el('div', { class: 'menu-divider', role: 'separator' }),
      month,
      cols,
    );
    if (focusRole) {
      const again = [...this.arrangePanel.querySelectorAll<HTMLElement>('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === focusRole);
      again?.focus({ preventScroll: true });
    }
  }

  private cardClick(i: number, e: PointerEvent): void {
    const w = this.works[i];
    if (!w) return;
    if (e.ctrlKey || e.metaKey) {
      this.toggleSel(i);
      this.anchor = w.id;
      return;
    }
    if (e.shiftKey && this.anchor) {
      const a = this.works.findIndex((x) => x.id === this.anchor);
      if (a >= 0 && this.L) {
        for (const k of rangeBetween(this.L, a, i)) this.sel.add(this.works[k].id);
        this.syncSel();
        return;
      }
    }
    if (this.sel.size) {
      this.toggleSel(i);
      this.anchor = w.id;
      return;
    }
    this.openPeek(i);
  }

  private toggleSel(i: number): void {
    const id = this.works[i]?.id;
    if (!id) return;
    if (this.sel.has(id)) this.sel.delete(id);
    else this.sel.add(id);
    this.syncSel();
  }

  private clearSel(silent = false): void {
    if (!this.sel.size) return;
    this.sel.clear();
    this.anchor = null;
    if (!silent) this.syncSel();
    else this.root.classList.remove('has-sel');
  }

  private selected(): Work[] {
    return this.works.filter((w) => this.sel.has(w.id));
  }

  private syncSel(): void {
    const n = this.sel.size;
    this.root.classList.toggle('has-sel', n > 0);
    for (const c of this.cards.values()) c.node.classList.toggle('is-sel', this.sel.has(this.works[c.i]?.id ?? ''));
    if (n) {
      this.selCount.replaceChildren(...t('wall.selected', { n }).split(String(n)).flatMap((part, k) => (k ? [el('b', {}, [String(n)]), part] : [part])));
      const rs = this.selected().map((w) => clampRating(w.rating));
      this.selStars.set(rs.every((r) => r === rs[0]) ? rs[0] : 0);
    }
  }

  private rateList(list: Work[], n: number): void {
    if (!list.length) return;
    this.host.rate(list, n);
    const ids = new Set(list.map((w) => w.id));
    const affected = [...this.cards.values()].filter((c) => ids.has(this.works[c.i].id));
    for (const c of affected) c.node.classList.remove('is-bump');
    if (affected.length) void this.inner.offsetWidth;
    for (const c of affected) {
      c.node.classList.add('is-bump');
      window.clearTimeout(Number(c.node.dataset.bump ?? 0));
      c.node.dataset.bump = String(window.setTimeout(() => c.node.classList.remove('is-bump'), 1400));
    }
    this.syncSel();
    this.setRated();
    this.kick();
  }

  private target(): number | null {
    if (this.peek !== null) return this.peek;
    if (this.keyed && this.focus !== null) return this.focus;
    return this.hover ?? this.focus;
  }

  private openMenu(i: number, e: MouseEvent): void {
    const p = menuPoint(e, this.root);
    const w = this.works[i];
    if (!w) return;
    if (this.sel.size > 1 && this.sel.has(w.id)) {
      const list = this.selected();
      this.host.showMenu([
        { caption: t('wall.selected', { n: list.length }) },
        { label: t('wall.addToBoard'), icon: ICON_BOARD, run: () => this.host.batch.board(list, p.x, p.y) },
        { label: t('wall.moveSeries'), icon: ICON_MOVE_TO, run: () => this.host.batch.series(list, p.x, p.y) },
        { label: t('wall.export'), icon: ICON_DOWNLOAD, run: () => this.host.batch.exportWorks(list) },
        'divider',
        { label: t('wall.remove'), icon: ICON_TRASH, danger: true, run: () => this.host.batch.remove(list) },
      ], p.x, p.y, t('wall.selected', { n: list.length }));
      return;
    }
    const extra: CtxItem[] = [];
    if (this.peek === null) extra.push({ label: t('wall.peek'), icon: ICON_HINT_MAGNIFY, trail: t('wall.keySpace'), run: () => this.openPeek(i) });
    extra.push({ label: t('wall.openInTimeline'), icon: ICON_IMAGE, trail: t('wall.keyEnter'), run: () => this.exit(i, this.peek === i) }, 'divider');
    this.host.menu(i, p.x, p.y, extra);
  }

  private peekRect(): Rect {
    const a = this.peekAnim;
    if (!a) return { x: 0, y: 0, w: 0, h: 0 };
    const to = a.to ?? this.peekTarget(this.peek ?? 0);
    const p = this.peekProgress(now());
    return {
      x: lerp(a.from.x, to.x, p), y: lerp(a.from.y, to.y, p),
      w: lerp(a.from.w, to.w, p), h: lerp(a.from.h, to.h, p),
    };
  }

  private peekProgress(tnow: number): number {
    const a = this.peekAnim;
    if (!a) return 1;
    return springFrame(this.sp(spring.magnify), (tnow - a.t0) / 1000).progress;
  }

  private peekTarget(i: number): Rect {
    const w = this.works[i];
    const aspect = w && w.width && w.height ? w.width / w.height : 0.8;
    const side = this.vw >= SIDE_MIN;
    const left = PEEK_SIDE, right = side ? this.vw - INFO_GAP - INFO_W - PEEK_SIDE : this.vw - PEEK_SIDE;
    const top = PEEK_TOP, bottom = this.vh - PEEK_BOTTOM;
    const aw = Math.max(1, right - left), ah = Math.max(1, bottom - top);
    let ww = aw, hh = ww / aspect;
    if (hh > ah) {
      hh = ah;
      ww = hh * aspect;
    }
    return { x: left + (aw - ww) / 2, y: top + (ah - hh) / 2, w: ww, h: hh };
  }

  private openPeek(i: number): void {
    if (this.phase !== 'open' || this.peek !== null || !this.L || !this.works[i]) return;
    const b = this.L.boxes.get(i);
    if (!b) return;
    this.arrange.close(false);
    if (this.closing !== null) this.finishClosePeek();
    this.peek = i;
    this.peekKey = '';
    this.peekAnim = { from: this.slotRect(b), to: null, t0: now(), r0: TILE_R, r1: ART_R };
    this.peekEl.classList.remove('is-fading');
    this.peekEl.classList.add('is-shown');
    this.paintPeek(true);
    this.cards.get(i)?.node.classList.add('is-peeked');
    this.root.classList.add('has-peek');
    this.scrim.classList.add('is-shown');
    this.renderHint();
    this.hint.classList.add('is-shown');
    this.host.peekChanged(i);
    this.kick();
  }

  closePeek(instant = false): void {
    const i = this.peek;
    if (i === null || this.phase !== 'open') return;
    const from = this.peekRect();
    this.peek = null;
    this.root.classList.remove('has-peek');
    this.scrim.classList.remove('is-shown');
    this.hint.classList.remove('is-shown');
    this.host.peekChanged(null);
    const b = this.L?.boxes.get(i);
    this.closing = i;
    if (instant || !b) {
      this.finishClosePeek();
      return;
    }
    while (this.peekEl.children.length > 1) this.peekEl.firstElementChild!.remove();
    this.peekAnim = { from, to: null, t0: now(), r0: ART_R, r1: TILE_R };
    this.kick();
  }

  private closing: number | null = null;

  private finishClosePeek(): void {
    if (this.closing !== null) this.cards.get(this.closing)?.node.classList.remove('is-peeked');
    this.closing = null;
    this.peekAnim = null;
    this.peekEl.classList.remove('is-shown');
    this.peekEl.replaceChildren();
    this.peekKey = '';
  }

  private stepPeek(dir: 1 | -1): void {
    const L = this.L;
    if (!L || this.peek === null) return;
    const next = orderStep(L, this.peek, dir);
    if (next === null) {
      this.peekEl.animate([{ translate: '0 0' }, { translate: `${dir * 10}px 0` }, { translate: '0 0' }], { duration: 260, easing: 'ease-out' });
      return;
    }
    const from = this.peekRect();
    this.cards.get(this.peek)?.node.classList.remove('is-peeked');
    this.peek = next;
    this.cards.get(next)?.node.classList.add('is-peeked');
    this.ensureVisible(next, true);
    this.peekAnim = { from, to: this.peekTarget(next), t0: now(), r0: ART_R, r1: ART_R };
    this.paintPeek(true, dir);
    this.host.peekChanged(next);
    this.kick();
  }

  private paintPeek(fresh: boolean, dir: 1 | -1 | 0 = 0): void {
    const i = this.peek;
    if (i === null) return;
    const w = this.works[i];
    if (!w) return;
    const src = this.host.big(w);
    const key = artKey(w, src);
    if (key === this.peekKey && !fresh) return;
    const same = this.peekKey.startsWith(`${w.id}|`);
    this.peekKey = key;
    const layer = el('div', { class: 'wall-peek-art art-canvas' });
    const original = src !== w.thumb;
    fillArt(layer, w, src, () => {
      if (src && this.peekEl.lastElementChild === layer) this.host.artError(w.id, original, src);
    });
    const old = this.peekEl.lastElementChild as HTMLElement | null;
    this.peekEl.append(layer);
    if (!old) return;
    // 连续翻图时，过期的加载和动画回调不能移除后来的图片。
    const dropPrevious = () => {
      if (this.peekEl.lastElementChild !== layer) return;
      while (layer.previousElementSibling) layer.previousElementSibling.remove();
    };
    if (same && !fresh) {
      const img = layer.querySelector('img');
      if (img && !img.complete) img.addEventListener('load', dropPrevious, { once: true });
      else dropPrevious();
      return;
    }
    const an = layer.animate(
      [{ opacity: 0, transform: `translateX(${dir * 36}px)` }, { opacity: 1, transform: 'none' }],
      { duration: this.reduced ? 1 : 280, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
    an.onfinish = dropPrevious;
  }

  private renderPeek(tnow: number): boolean {
    const a = this.peekAnim;
    if (!a) return false;
    const target = a.to ?? (this.closing !== null && this.peek === null
      ? (() => {
        const b = this.L?.boxes.get(this.closing!);
        return b ? this.slotRect(b) : a.from;
      })()
      : this.peekTarget(this.peek ?? 0));
    const s = this.sp(spring.magnify);
    const tt = (tnow - a.t0) / 1000;
    const { progress: p, done } = springFrame(s, tt);
    const x = lerp(a.from.x, target.x, p), y = lerp(a.from.y, target.y, p);
    const w = Math.max(1, lerp(a.from.w, target.w, p)), h = Math.max(1, lerp(a.from.h, target.h, p));
    const st = this.peekEl.style;
    st.transform = `translate3d(${Math.round(x * 10) / 10}px, ${Math.round(y * 10) / 10}px, 0)`;
    st.width = `${Math.round(w * 10) / 10}px`;
    st.height = `${Math.round(h * 10) / 10}px`;
    st.setProperty('--wall-r', `${lerp(a.r0, a.r1, clamp(p, 0, 1))}px`);
    if (done && this.closing !== null && this.peek === null) {
      this.finishClosePeek();
      return false;
    }
    if (done && a.to && this.phase === 'open') {
      this.peekAnim = { from: a.to, to: null, t0: tnow - 60000, r0: a.r1, r1: a.r1 };
    }
    return !done || this.phase === 'leaving';
  }

  private renderHint(): void {
    const k = (s: string) => el('kbd', {}, [s]);
    this.hint.replaceChildren(
      k('←'), k('→'), el('span', {}, [t('wall.hintStep')]), el('span', { class: 'wall-hint-dot' }, ['·']),
      k('1'), '–', k('5'), el('span', {}, [t('wall.hintRate')]), el('span', { class: 'wall-hint-dot' }, ['·']),
      k(t('wall.keyEnter')), el('span', {}, [t('wall.openInTimeline')]), el('span', { class: 'wall-hint-dot' }, ['·']),
      k(t('wall.keySpace')), el('span', {}, [t('wall.hintClose')]),
    );
  }

  private ensureVisible(i: number, centerIfFar = false): void {
    const L = this.L;
    const b = L?.boxes.get(i);
    if (!L || !b) return;
    const max = maxScrollOf(L, this.vh);
    const pad = this.sel.size ? 112 : 48;
    const top = this.scrollT + 84, bot = this.scrollT + this.vh - pad;
    if (centerIfFar && (b.y + b.h < this.scrollT || b.y > this.scrollT + this.vh)) this.scrollT = clamp(b.y + b.h / 2 - this.vh / 2, 0, max);
    else if (b.y < top) this.scrollT = clamp(b.y - 84, 0, max);
    else if (b.y + b.h > bot) this.scrollT = clamp(b.y + b.h - this.vh + pad, 0, max);
    this.kick();
  }

  private setFocus(i: number): void {
    if (this.focus !== null) this.cards.get(this.focus)?.node.classList.remove('is-focus');
    this.focus = i;
    this.keyed = true;
    this.root.classList.add('is-keyed');
    this.cards.get(i)?.node.classList.add('is-focus');
    this.ensureVisible(i);
  }

  private moveFocus(key: WallArrow): void {
    const L = this.L;
    if (!L) return;
    const from = this.focus ?? this.hover;
    if (from === null || !L.boxes.has(from)) {
      const vis = visibleItems(L, this.scroll + 70, this.vh - 160, 0);
      const first = vis[0] ?? L.order[0];
      if (first !== undefined) this.setFocus(first);
      return;
    }
    const n = wallNeighbor(L, from, key);
    if (n !== null) this.setFocus(n);
  }

  private keyAllowed(e: KeyboardEvent): boolean {
    if (this.phase !== 'open' || e.defaultPrevented) return false;
    const tg = e.target as HTMLElement | null;
    if (tg instanceof HTMLInputElement || tg instanceof HTMLTextAreaElement || tg?.isContentEditable) return false;
    if (tg?.closest?.('.menu-panel, .ctx-menu, .popover, .palette, .about-dialog, .info-editor')) return false;
    return !this.host.blocked();
  }

  private onKey = (e: KeyboardEvent): void => {
    if (!this.keyAllowed(e)) return;
    const k = e.key, lower = k.length === 1 ? k.toLowerCase() : k;
    if (this.busy) {
      if (k === ' ') e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (e.altKey || e.shiftKey) return;
      if (lower === 'a') {
        e.preventDefault();
        for (const w of this.works) this.sel.add(w.id);
        this.syncSel();
      } else if (k === '=' || k === '+' || k === '-') {
        e.preventDefault();
        this.setLevel(k === '-' ? 1 : -1, this.target() ?? this.centerIndex());
      }
      return;
    }
    if (e.altKey) return;
    if (this.peek !== null) {
      if (k === 'ArrowRight' || k === 'ArrowLeft') {
        e.preventDefault();
        this.stepPeek(k === 'ArrowRight' ? 1 : -1);
      } else if (k === ' ') {
        e.preventDefault();
        if (!e.repeat) this.closePeek();
      } else if (k === 'Escape') {
        e.preventDefault();
        this.closePeek();
      } else if (k === 'Enter' || lower === 'w') {
        e.preventDefault();
        this.exit(this.peek, true);
      } else if (/^[0-5]$/.test(k) && !e.repeat) {
        e.preventDefault();
        const w = this.works[this.peek];
        if (w) this.rateList([w], Number(k));
      }
      return;
    }
    if (k === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      const i = this.target() ?? this.centerIndex();
      if (i !== null) {
        this.openPeek(i);
        this.spaceAt = now();
        this.spaceHeld = true;
      }
    } else if (k === 'Escape') {
      e.preventDefault();
      if (this.sel.size) this.clearSel();
      else this.leave();
    } else if (lower === 'w') {
      e.preventDefault();
      this.leave();
    } else if (k === 'Enter') {
      const i = this.target();
      if (i !== null) {
        e.preventDefault();
        this.openPeek(i);
      }
    } else if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      this.moveFocus(k);
    } else if (/^[0-5]$/.test(k) && !e.repeat) {
      const list = this.sel.size ? this.selected() : (() => {
        const i = this.target();
        return i !== null && this.works[i] ? [this.works[i]] : [];
      })();
      if (list.length) {
        e.preventDefault();
        this.rateList(list, Number(k));
      }
    } else if (k === 'PageDown' || k === 'PageUp') {
      e.preventDefault();
      this.page(k === 'PageDown' ? 1 : -1);
    } else if (k === 'Home' || k === 'End') {
      e.preventDefault();
      this.scrollT = k === 'Home' ? 0 : this.L ? maxScrollOf(this.L, this.vh) : 0;
      this.kick();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.key !== ' ' || !this.spaceHeld) return;
    this.spaceHeld = false;
    if (this.peek !== null && now() - this.spaceAt > HOLD_MS) this.closePeek();
  };

  private page(dir: 1 | -1): void {
    if (!this.L) return;
    this.scrollT = clamp(this.scrollT + dir * (this.vh - 200), 0, maxScrollOf(this.L, this.vh));
    this.kick();
  }
}
