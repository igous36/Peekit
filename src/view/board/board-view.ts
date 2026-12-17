// Mood board canvas view

import { t, type MessageKey } from '../../i18n';
import {
  el, svgIcon, Styled, ICON_CHECK, ICON_COPY, ICON_DOWNLOAD, ICON_FOLDER, ICON_LOCATE, ICON_MERGE, ICON_PENCIL, ICON_PIN, ICON_PLUS, ICON_PREV, ICON_SPARKLE, ICON_TRASH,
  ICON_ARROW, ICON_CURSOR, ICON_DETACH, ICON_ERASER, ICON_FIT, ICON_LINE, ICON_NOTE, ICON_OPTIMIZE, ICON_REDO, ICON_SCRIBBLE, ICON_SWATCH,
  ICON_UNDO, type Icon,
} from '../dom';
import type { CtxItem } from '../context-menu';
import { menuPoint } from '../context-menu';
import { scalar, stepScalar, type Scalar, type Spring } from '../../engine/springs';
import { clamp, r3 } from '../../engine/math';
import { PINCH_SCALE, WheelSense } from '../../engine/trackpad';
import { magnifyTargets } from '../../engine/magnify';
import {
  BADGE_HIDE_MS, FIT, RUBBER_RESET_MS, ZOOM_PER_PX, feedWheelGate, landWheelGate, maxZoom, newWheelGate, panBy, resetWheelGate,
  rubberZoom, wheelPx, zoomAt, zoomPercent, type FsView, type FsWheelGate,
} from '../../engine/fszoom';
import {
  BOARD_GAP, GROUP_GAP, PHOTO_MAX_RESIZE, PHOTO_MIN_SIDE, SNAP_PX, UNSNAP_PX, bounds, fitCam, focusCam, gather, nearestBox,
  neighborIn, overlap, readingOrder, repack, separate, shelfPack, snapPosition, toWorld, zoomAround,
  type Box, type Cam, type Guide, type Snap,
} from '../../engine/board-layout';
import {
  addGroup, addPhotos, groupColor, membersOf, mergeGroups, pruneGroups, removeItems, splitGroups, touchingGroups,
  type Board, type BoardItem, type PhotoSource,
} from '../../data/boards';
import { spring } from '../../tokens';
import { prefs, wheelCanToggleFullscreen } from '../../prefs';
import { markSvg, MOOD_BOARDS, WORDMARK_HEIGHT, writeMark } from '../wordmark';
import { MarkLayer } from './board-marks';
import { ERASER_SIZES, MARK_COLORS, contentBounds, markInkCss, type MarkTool } from '../../engine/marks';

export interface BoardViewHost {
  kick(): void;
  toast(msg: string, action?: { label: string; run: () => void }): void;
  contextMenu(items: CtxItem[], x: number, y: number, label: string): void;
  back(): void;
  save(): void;
  thumb(it: BoardItem, mini: boolean): string | undefined;
  hiRes(it: BoardItem, done: (url: string) => void): void;
  setFullscreen(on: boolean): void;
  pickImages(): Promise<PhotoSource[]>;
  copyImage(it: BoardItem): void;
  reveal(it: BoardItem): void;
  rename(x: number, y: number): void;
  paintSample(it: BoardItem, canvas: HTMLElement): void;
  openReference?(): void;
  pinItem?(it: BoardItem): void;
  locateItem?(it: BoardItem): void;
  checks?(): { label: string; icon: Icon; on: boolean; key: string; run: () => void }[];
  exportBoard?(): void;
  swatchesFor(it: BoardItem): Promise<string[]>;
  aiReady?(): boolean;
  findSimilar?(it: BoardItem): void;
  desktop: boolean;
}

interface Node {
  it: BoardItem;
  el: HTMLElement;
  st: Styled;
  canvas: HTMLElement;
  img: HTMLImageElement | null;
  src: string;
  x: Scalar;
  y: Scalar;
  w: Scalar;
  lift: Scalar;
  appear: Scalar;
  appearAt: number;
  moveAt: number;
  pending: Box | null;
  sp: Spring;
  lw: number;
  lh: number;
  tilt: Scalar;
  color: string;
  dirty: boolean;
  wasMoving: boolean;
  shown: boolean;
  lod: 'mini' | 'full';
  liftOn: boolean;
}

type Drag =
  | { kind: 'pan'; id: number; x0: number; y0: number; cam0: Cam }
  | { kind: 'marquee'; id: number; x0: number; y0: number; x1: number; y1: number; base: Set<string> }
  | { kind: 'press'; id: number; x0: number; y0: number; node: Node; shift: boolean; timer: number }
  | {
    kind: 'move'; id: number; x0: number; y0: number; nodes: Node[]; starts: { x: number; y: number }[];
    snap: Snap | null; whole: boolean; lastX: number; lastT: number; vx: number;
  }
  | { kind: 'resize'; id: number; x0: number; y0: number; node: Node; handle: string; box0: Box }
  | { kind: 'focus'; id: number; x0: number; y0: number; cam0: Cam; samples: { t: number; x: number; y: number }[]; moved: boolean };

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const HOLD_MS = 380;
const DRAG_PX = 4;
const EDGE_OUT = 7;
const EDGE_IN = 6;
const DOT = 24;
const CAM_EPS = 0.02;
const BZ_LIVE_MAX = 800;
const MINI_IN = 320;
const MINI_OUT = 380;
const MINI_MIN_ITEMS = 150;
const STAGGER_MAX = 60;
const HEAVY_SHOWN = 600;
const CROSSFADE_MIN = 600;

export class BoardView {
  readonly root: HTMLElement;
  private dots: Styled;
  private dotsMajor: Styled;
  private world: Styled;
  private guides: SVGSVGElement;
  private guideLines: SVGLineElement[] = [];
  private marquee: Styled;
  private bar: HTMLElement;
  private mark: SVGSVGElement;
  private titleBtn: HTMLButtonElement;
  private titleText: Styled;
  private countText: Styled;
  private zoomBtn: HTMLButtonElement;
  private zoomText: Styled;
  private empty: HTMLElement;
  private full: HTMLElement;
  private fullBg: Styled;
  private fullImg: HTMLImageElement;
  private fullSt: Styled;
  private fullCanvas: HTMLElement;

  board: Board | null = null;
  private nodes = new Map<string, Node>();
  private order: Node[] = [];
  private cam = { x: scalar(0), y: scalar(0), z: scalar(1) };
  private op = scalar(0);
  private time = 0;
  private drag: Drag | null = null;
  private selected = new Set<string>();
  private focus: { id: string; prev: Cam } | null = null;
  private fullState: { id: string; t: Scalar; rect0: { cx: number; cy: number; w: number; h: number } } | null = null;
  private fz = scalar(1);
  private fpx = scalar(0);
  private fpy = scalar(0);
  private fsGate: FsWheelGate = newWheelGate();
  private fsUnderTimer = 0;
  private fsPan: { id: number; x0: number; y0: number; px0: number; py0: number } | null = null;
  private fullBadge!: HTMLElement;
  private badgeTimer = 0;
  private hiResUrl: { id: string; url: string } | null = null;
  private hiResTimer = 0;
  private targetGroup: string | null = null;
  private space = false;
  private vw = window.innerWidth;
  private vh = window.innerHeight;
  private wheelPanTimer = 0;
  private sense = new WheelSense();
  private zoomShownAt = 0;
  private live: Node[] = [];
  private rasterZ = 1;
  private rasterPhase = 0;
  private far = false;
  private wantFar = false;
  private lodPending = false;
  private bzSet = 1;
  private lastCam = { tx: NaN, ty: NaN, z: NaN };
  private camChangedAt = 0;
  private cullAt = 0;
  private zTop = 0;
  private shownSel = new Set<string>();
  private dim: Styled;
  private groupColors = new Map<string, string>();
  private heavy = false;
  private fade = scalar(1);
  private fadeApply: (() => void) | null = null;
  private marks: MarkLayer;
  private toolBtns = new Map<MarkTool, HTMLButtonElement>();
  private colorDots: HTMLButtonElement[] = [];
  private sizeBtns: HTMLButtonElement[] = [];
  private sizeGroup!: HTMLElement;
  private sizesOpen = false;
  private toolThumb!: HTMLElement;
  private ring!: HTMLElement;
  private fadeEls: HTMLElement[] = [];
  private fadeOp = '';
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private shownColor = -1;

  constructor(private host: BoardViewHost) {
    const dots = el('div', { class: 'board-dots' });
    const major = el('div', { class: 'board-dots board-dots--major' });
    this.dots = new Styled(dots);
    this.dotsMajor = new Styled(major);
    const world = el('div', { class: 'board-world' });
    this.world = new Styled(world);
    const dim = el('div', { class: 'board-dim', 'aria-hidden': 'true' });
    world.append(dim);
    this.dim = new Styled(dim);
    const NS = 'http://www.w3.org/2000/svg';
    this.guides = document.createElementNS(NS, 'svg');
    this.guides.setAttribute('class', 'board-guides');
    for (let i = 0; i < 5; i++) {
      const l = document.createElementNS(NS, 'line');
      this.guides.append(l);
      this.guideLines.push(l);
    }
    const marquee = el('div', { class: 'board-marquee', hidden: true });
    this.marquee = new Styled(marquee);
    const edges = ['t', 'b', 'l', 'r'].map((s) => el('div', { class: `board-edge board-edge--${s}`, 'aria-hidden': 'true' }));

    const back = el('button', { type: 'button', class: 'board-back', 'data-i18n-title': 'board.back', 'data-i18n-aria': 'board.back' }, [
      svgIcon(ICON_PREV, 16), el('span', { 'data-i18n': 'board.backShort' }),
    ]);
    back.addEventListener('click', () => this.host.back());
    const name = el('span', { class: 'board-title-name' });
    const count = el('span', { class: 'board-title-count' });
    this.titleText = new Styled(name);
    this.countText = new Styled(count);
    this.titleBtn = el('button', { type: 'button', class: 'board-title', 'data-i18n-title': 'board.renameHint' }, [name, count]);
    this.titleBtn.addEventListener('click', () => {
      const r = this.titleBtn.getBoundingClientRect();
      this.host.rename(r.left, r.bottom + 8);
    });
    this.mark = markSvg(MOOD_BOARDS, WORDMARK_HEIGHT, 'board-mark');
    this.bar = el('div', { class: 'board-bar' }, [
      this.mark, back, el('span', { class: 'board-bar-sep', 'aria-hidden': 'true' }), this.titleBtn,
    ]);
    const zt = el('span');
    this.zoomText = new Styled(zt);
    this.zoomBtn = el('button', { type: 'button', class: 'board-zoom', 'data-i18n-title': 'board.fit' }, [svgIcon(ICON_FIT, 14), zt]);
    this.zoomBtn.addEventListener('click', () => this.fitAll());
    this.empty = el('div', { class: 'board-empty', hidden: true }, [
      el('p', { class: 'board-empty-title', 'data-i18n': 'board.emptyTitle' }),
      el('p', { class: 'board-empty-hint', 'data-i18n': 'board.emptyHint' }),
    ]);
    this.fullBg = new Styled(el('div', { class: 'board-full-bg' }));
    this.fullCanvas = el('div', { class: 'board-full-canvas' });
    this.fullImg = el('img', { class: 'board-full-img', alt: '', draggable: 'false', decoding: 'async' });
    this.fullCanvas.append(this.fullImg);
    this.fullSt = new Styled(this.fullCanvas);
    this.fullBadge = el('div', { class: 'zoom-badge board-full-badge', 'aria-hidden': 'true' });
    this.full = el('div', { class: 'board-full', hidden: true }, [this.fullBg.el, this.fullCanvas, this.fullBadge]);
    this.full.addEventListener('dblclick', () => this.closeFull());
    this.full.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.fullWheel(e);
    }, { passive: false });
    this.full.addEventListener('pointerdown', this.onFullDown);
    this.full.addEventListener('pointermove', this.onFullMove);
    this.full.addEventListener('pointerup', this.onFullUp);
    this.full.addEventListener('pointercancel', this.onFullUp);

    this.marks = new MarkLayer({
      zoom: () => this.cam.z.v,
      toWorld: (sx, sy) => toWorld(this.camNow(), sx, sy, this.vw, this.vh),
      changed: () => {
        if (this.board) this.board.updatedAt = Date.now();
        this.host.save();
        this.host.kick();
      },
      toast: (msg, action) => this.host.toast(msg, action),
      contextMenu: (items, x, y, label) => this.host.contextMenu(items, x, y, label),
      clearPhotoSelection: () => this.select([]),
      toolDone: () => this.setTool('select'),
      historyChanged: () => this.paintHistory(),
    });
    world.append(this.marks.el);
    const tools = this.buildTools();

    const content = el('div', { class: 'board-content' }, [dots, major, world, this.guides, marquee, this.empty]);
    const canvas = el('div', { class: 'board-canvas', tabindex: 0, 'data-i18n-aria': 'board.aria' }, [content, ...edges]);
    this.ring = el('div', { class: 'board-brush-ring', 'aria-hidden': 'true', hidden: true });
    this.fadeEls = [content, ...edges, this.bar, this.zoomBtn, tools, this.ring];
    this.root = el('section', { class: 'board', hidden: true }, [
      canvas,
      el('div', { class: 'board-drag', 'data-tauri-drag-region': '' }),
      this.bar,
      this.zoomBtn,
      tools,
      this.ring,
      this.full,
    ]);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onHover);
    canvas.addEventListener('pointermove', this.moveRing);
    canvas.addEventListener('pointerleave', () => (this.ring.hidden = true));
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('dblclick', this.onDblClick);
    canvas.addEventListener('contextmenu', this.onContext);
    canvas.addEventListener('auxclick', (e) => e.preventDefault());
    document.addEventListener('keydown', this.onKey, true);
    document.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.space = false;
    });
    window.addEventListener('resize', () => {
      this.vw = window.innerWidth;
      this.vh = window.innerHeight;
      if (this.focus) this.focusOn(this.nodes.get(this.focus.id) ?? null);
      this.host.kick();
    });
  }

  private get canvasEl(): HTMLElement {
    return this.root.firstElementChild as HTMLElement;
  }

  private buildTools(): HTMLElement {
    const tools: [MarkTool, Icon, string][] = [
      ['select', ICON_CURSOR, 'V'], ['note', ICON_NOTE, 'N'], ['arrow', ICON_ARROW, 'A'], ['line', ICON_LINE, 'L'], ['pen', ICON_SCRIBBLE, 'P'],
      ['eraser', ICON_ERASER, 'E'],
    ];
    const btns = tools.map(([k, icon, key]) => {
      const label = t('check.withKey', { name: t(`marks.tool.${k}`), key });
      const b = el('button', { type: 'button', class: 'board-tool', 'aria-pressed': String(k === 'select'), 'aria-label': label, title: label }, [svgIcon(icon, 18)]);
      b.addEventListener('click', () => this.setTool(k));
      this.toolBtns.set(k, b);
      return b;
    });
    this.colorDots = MARK_COLORS.map((c, i) => {
      const label = t(`marks.color.${c.key}`);
      const b = el('button', { type: 'button', class: 'board-tool-color', 'aria-pressed': String(i === 0), 'aria-label': label, title: label }, [el('span')]);
      (b.firstElementChild as HTMLElement).style.background = markInkCss(i);
      b.addEventListener('click', () => {
        this.marks.setColor(i);
        this.paintToolColors();
      });
      return b;
    });
    const sizeKeys = ['marks.size.0', 'marks.size.1', 'marks.size.2', 'marks.size.3'] as const;
    this.sizeBtns = sizeKeys.map((key, i) => {
      const label = t(key);
      const b = el('button', { type: 'button', role: 'radio', class: 'board-size', 'aria-label': label, title: label }, [el('span')]);
      (b.firstElementChild as HTMLElement).style.setProperty('--d', `${[4, 7, 11, 16][i]}px`);
      b.addEventListener('click', () => this.setSize(i));
      return b;
    });
    this.sizeGroup = el('div', { class: 'board-sizes', role: 'radiogroup', 'aria-label': t('marks.size'), title: t('marks.sizeHint') }, [
      el('div', { class: 'board-sizes-inner' }, this.sizeBtns),
    ]);
    this.sizeGroup.inert = true;
    this.loadSizes();
    const histBtn = (icon: Icon, name: MessageKey, key: string, run: () => void) => {
      const label = t('check.withKey', { name: t(name), key });
      const b = el('button', { type: 'button', class: 'board-tool', 'aria-label': label, title: label }, [svgIcon(icon, 18)]);
      b.disabled = true;
      b.addEventListener('click', run);
      return b;
    };
    this.undoBtn = histBtn(ICON_UNDO, 'marks.undo', 'Ctrl+Z', () => this.marks.undo());
    this.redoBtn = histBtn(ICON_REDO, 'marks.redo', 'Ctrl+Y', () => this.marks.redo());
    const sep = () => el('span', { class: 'board-tools-sep', 'aria-hidden': 'true' });
    this.toolThumb = el('span', { class: 'board-tools-thumb', 'aria-hidden': 'true' });
    const bar = el('div', { class: 'board-tools', role: 'toolbar', 'data-i18n-aria': 'marks.toolbar' }, [
      this.toolThumb, ...btns, this.sizeGroup, sep(), this.undoBtn, this.redoBtn, sep(), ...this.colorDots,
    ]);
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    return bar;
  }

  private setTool(k: MarkTool): void {
    this.marks.tool = k;
    for (const [key, b] of this.toolBtns) b.setAttribute('aria-pressed', String(key === k));
    this.toolThumb.style.setProperty('--i', String([...this.toolBtns.keys()].indexOf(k)));
    this.root.dataset.tool = k;
    if (k !== 'select') this.marks.select(null);
    if (k !== 'eraser') this.ring.hidden = true;
    this.paintSizes();
  }

  private static readonly SIZE_KEY = 'peekit:brush';

  private loadSizes(): void {
    try {
      const raw = JSON.parse(localStorage.getItem(BoardView.SIZE_KEY) ?? 'null') as { pen?: unknown; eraser?: unknown } | null;
      const ok = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 3 && Number.isInteger(v);
      if (raw && ok(raw.pen)) this.marks.penSize = raw.pen as number;
      if (raw && ok(raw.eraser)) this.marks.eraserSize = raw.eraser as number;
    } catch {
    }
  }

  private setSize(i: number): void {
    const k = Math.max(0, Math.min(3, i));
    if (this.marks.tool === 'eraser') this.marks.eraserSize = k;
    else this.marks.penSize = k;
    try {
      localStorage.setItem(BoardView.SIZE_KEY, JSON.stringify({ pen: this.marks.penSize, eraser: this.marks.eraserSize }));
    } catch {
    }
    this.paintSizes();
    this.sizeRing();
  }

  private paintSizes(): void {
    const tool = this.marks.tool;
    const on = tool === 'pen' || tool === 'line' || tool === 'arrow' || tool === 'eraser';
    if (on !== this.sizesOpen) {
      this.sizesOpen = on;
      const w = on ? this.sizeGroup.scrollWidth : 0;
      this.sizeGroup.classList.toggle('is-open', on);
      this.sizeGroup.inert = !on;
      this.sizeGroup.style.width = on && !w ? '' : `${w}px`;
    }
    const cur = tool === 'eraser' ? this.marks.eraserSize : this.marks.penSize;
    this.sizeBtns.forEach((b, i) => b.setAttribute('aria-checked', String(i === cur)));
  }

  private sizeRing(): void {
    const d = ERASER_SIZES[this.marks.eraserSize];
    this.ring.style.width = this.ring.style.height = `${d}px`;
    this.ring.style.marginLeft = this.ring.style.marginTop = `${-d / 2}px`;
  }

  private moveRing = (e: PointerEvent): void => {
    if (this.marks.tool !== 'eraser' || this.fullState || this.focus) {
      this.ring.hidden = true;
      return;
    }
    const r = this.root.getBoundingClientRect();
    if (this.ring.hidden) {
      this.sizeRing();
      this.ring.hidden = false;
    }
    this.ring.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px)`;
  };

  private paintHistory(): void {
    if (!this.undoBtn) return;
    const u = this.marks.canUndo, r = this.marks.canRedo;
    if (this.undoBtn.disabled === !u && this.redoBtn.disabled === !r) return;
    this.undoBtn.disabled = !u;
    this.redoBtn.disabled = !r;
  }

  private paintToolColors(): void {
    const c = this.marks.selectedColor() ?? this.marks.color;
    if (c === this.shownColor) return;
    this.shownColor = c;
    this.colorDots.forEach((b, i) => b.setAttribute('aria-pressed', String(i === c)));
  }

  private async makeSwatch(it: BoardItem): Promise<void> {
    const colors = await this.host.swatchesFor(it).catch(() => [] as string[]);
    if (!colors.length) {
      this.host.toast(t('marks.swatchFailed'));
      return;
    }
    this.marks.addSwatch(colors, it);
  }

  get isOpen(): boolean {
    return this.op.t > 0.5;
  }

  get covering(): boolean {
    return this.op.v > 0.999 && this.op.t === 1;
  }

  get fullscreen(): boolean {
    return !!this.fullState && this.fullState.t.t === 1;
  }

  open(board: Board, focusItem?: string): void {
    this.board = board;
    this.selected.clear();
    this.focus = null;
    this.closeFullNow();
    this.drag = null;
    this.rebuild();
    this.marks.setBoard(board);
    this.setTool('select');
    this.updateTitle();
    const vw = this.vw, vh = this.vh;
    const cam = board.cam ?? fitCam(contentBounds(board.items, board.marks), vw, vh);
    setCam(this.cam, cam);
    this.root.hidden = false;
    this.root.classList.remove('is-focus');
    this.dim.el.classList.remove('is-on');
    this.rasterZ = cam.z;
    this.rasterPhase = 0;
    this.world.set('will-change', 'transform');
    this.setBz(cam.z);
    this.cull();
    this.setFar();
    if (this.op.v < 0.01) {
      this.op.v = 0;
      this.time = 0;
      const vis = this.order.filter((n) => n.shown);
      if (vis.length <= STAGGER_MAX) this.staggerAppear(vis, 40);
      writeMark(this.mark, MOOD_BOARDS);
    }
    this.op.t = 1;
    if (focusItem) {
      const n = this.nodes.get(focusItem);
      if (n) {
        const fc = fitCam(bounds(board.items), vw, vh);
        const inView = Math.abs(n.it.x + n.it.w / 2 - cam.x) * cam.z < vw / 2 && Math.abs(n.it.y + n.it.h / 2 - cam.y) * cam.z < vh / 2;
        if (!inView) setCamTarget(this.cam, fc);
        this.selected.add(focusItem);
      }
    }
    this.canvasEl.focus({ preventScroll: true });
    this.host.kick();
  }

  close(): void {
    if (!this.board) return;
    this.rememberCam();
    this.closeFull();
    this.focus = null;
    this.root.classList.remove('is-focus');
    this.dim.el.classList.remove('is-on');
    this.op.t = 0;
    this.host.save();
    this.host.kick();
  }

  detach(): void {
    this.board = null;
    this.marks.setBoard(null);
    for (const n of this.order) n.el.remove();
    this.nodes.clear();
    this.order = [];
    this.op.v = this.op.t = 0;
    this.root.hidden = true;
  }

  private rememberCam(): void {
    if (!this.board) return;
    const c = this.focus?.prev ?? { x: this.cam.x.t, y: this.cam.y.t, z: this.cam.z.t };
    this.board.cam = { x: Math.round(c.x * 10) / 10, y: Math.round(c.y * 10) / 10, z: Math.round(c.z * 1000) / 1000 };
  }

  updateTitle(): void {
    const b = this.board;
    if (!b) return;
    this.titleText.text(b.name);
    this.countText.text(t('board.count', { n: b.items.length }));
    this.empty.hidden = b.items.length > 0;
  }

  private rebuild(): void {
    const b = this.board;
    for (const n of this.order) n.el.remove();
    this.nodes.clear();
    this.order = [];
    if (!b) return;
    this.shownSel = new Set();
    for (const it of b.items) this.addNode(it);
    this.restack();
    this.syncColors();
  }

  private addNode(it: BoardItem): Node {
    const node = el('div', { class: 'board-item', 'data-id': it.id });
    const n: Node = {
      it, el: node, st: new Styled(node), canvas: node, img: null, src: '',
      x: scalar(it.x), y: scalar(it.y), w: scalar(it.w), lift: scalar(0), appear: scalar(1), appearAt: 0, moveAt: 0,
      pending: null, sp: spring.boardItem, lw: 0, lh: 0, tilt: scalar(0), color: '',
      dirty: true, wasMoving: false, shown: true, lod: 'full', liftOn: false,
    };
    this.world.el.append(node);
    this.nodes.set(it.id, n);
    this.order.push(n);
    return n;
  }

  private paint(n: Node): void {
    const it = n.it;
    const hi = this.hiResUrl && this.hiResUrl.id === it.id ? this.hiResUrl.url : undefined;
    const url = hi ?? this.host.thumb(it, n.lod === 'mini');
    if (!url) {
      if (n.src) return;
      if (it.shapes) {
        n.src = 'shapes';
        n.img = null;
        this.host.paintSample(it, n.canvas);
      } else {
        n.canvas.style.background = it.color ?? 'var(--color-chip)';
      }
      return;
    }
    if (url === n.src) return;
    n.src = url;
    n.canvas.style.background = it.color ?? 'var(--color-chip)';
    if (n.img && n.img.getAttribute('src')) {
      const img = n.img;
      const pre = new Image();
      pre.decoding = 'async';
      pre.src = url;
      let done = false;
      const swap = () => {
        if (done) return;
        done = true;
        if (n.src === url && n.img === img) img.src = url;
      };
      pre.decode().then(swap, swap);
      window.setTimeout(swap, 800);
      return;
    }
    if (!n.img) {
      n.img = el('img', { alt: '', draggable: 'false', decoding: 'async' });
      n.canvas.replaceChildren(n.img);
    }
    n.img.src = url;
  }

  refreshImages(): void {
    for (const n of this.order) if (n.shown) this.paint(n);
    if (this.fullState) this.paintFull();
  }

  private cull(final = false): void {
    if (!this.board) return;
    this.cullAt = performance.now();
    const vw = this.vw, vh = this.vh;
    const cams = [this.camNow(), this.camTarget()];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cams) {
      const hw = vw / c.z, hh = vh / c.z;
      x0 = Math.min(x0, c.x - hw);
      x1 = Math.max(x1, c.x + hw);
      y0 = Math.min(y0, c.y - hh);
      y1 = Math.max(y1, c.y + hh);
    }
    const need = this.cam.z.t * (window.devicePixelRatio || 1);
    const useMini = this.order.length > MINI_MIN_ITEMS;
    const fid = this.fullState?.id;
    let shownCount = 0;
    for (const n of this.order) {
      const it = n.it;
      const x = Math.min(n.x.v, it.x), y = Math.min(n.y.v, it.y);
      const w = Math.max(n.w.v, it.w), h = w * (it.h / it.w);
      const inside = n.liftOn || it.id === fid || !(x > x1 || x + w + Math.abs(n.x.v - it.x) < x0 || y > y1 || y + h + Math.abs(n.y.v - it.y) < y0);
      if (inside !== n.shown) {
        n.shown = inside;
        n.dirty = true;
      }
      if (!inside) continue;
      shownCount++;
      let lod: 'mini' | 'full' = n.lod;
      if (!useMini) lod = 'full';
      else if (final || !n.src) {
        const px = Math.max(it.w, it.h) * need;
        if (px < MINI_IN) lod = 'mini';
        else if (px > MINI_OUT) lod = 'full';
        else if (!n.src) lod = 'mini';
      }
      if (lod !== n.lod || !n.src) {
        n.lod = lod;
        this.paint(n);
      }
    }
    const heavy = shownCount > HEAVY_SHOWN;
    this.wantFar = heavy;
    if (heavy !== this.heavy) {
      this.heavy = heavy;
      this.root.classList.toggle('is-heavy', heavy);
    }
  }

  private setFar(): void {
    if (this.wantFar === this.far) return;
    this.far = this.wantFar;
    this.world.el.classList.toggle('is-far', this.far);
  }

  private setBz(z: number): void {
    this.bzSet = z;
    this.world.set('--bz', String(Math.round(z * 10000) / 10000));
  }

  private needsReraster(z: number): boolean {
    return z > this.rasterZ * 1.08 || z < this.rasterZ / 1.8 || this.wantFar !== this.far;
  }

  private updateRaster(zo: number, now: number): void {
    if (this.rasterPhase === 1) {
      this.world.set('will-change', 'transform');
      this.rasterPhase = 0;
      return;
    }
    if (now - this.camChangedAt < 160 || !this.needsReraster(zo)) return;
    this.rasterZ = zo;
    this.setBz(zo);
    this.cull();
    this.setFar();
    this.world.set('will-change', 'auto');
    this.rasterPhase = 1;
    this.host.kick();
  }

  private restack(): void {
    const b = this.board;
    if (!b) return;
    const idx = new Map(b.items.map((it, i) => [it.id, i]));
    this.order.sort((p, q) => (idx.get(p.it.id) ?? 0) - (idx.get(q.it.id) ?? 0));
    this.order.forEach((n, i) => n.st.set('z-index', String(i + 1)));
    this.zTop = this.order.length + 1;
  }

  private toFront(nodes: Node[]): void {
    const b = this.board;
    if (!b) return;
    const ids = new Set(nodes.map((n) => n.it.id));
    b.items = [...b.items.filter((it) => !ids.has(it.id)), ...b.items.filter((it) => ids.has(it.id))];
    const set = new Set(nodes);
    this.order = [...this.order.filter((n) => !set.has(n)), ...nodes];
    for (const n of nodes) n.st.set('z-index', String(++this.zTop));
  }

  private staggerAppear(nodes: Node[], base: number): void {
    if (reducedMotion.matches) return;
    const c = this.camNow();
    for (const n of nodes) {
      const sx = (n.it.x + n.it.w / 2 - c.x) * c.z, sy = (n.it.y + n.it.h / 2 - c.y) * c.z;
      n.appear.v = 0;
      n.appear.vel = 0;
      n.appear.t = 0;
      n.appearAt = this.time + base + Math.min(320, Math.hypot(sx, sy) * 0.28);
    }
  }

  private camNow(): Cam {
    return { x: this.cam.x.v, y: this.cam.y.v, z: this.cam.z.v };
  }

  private camTarget(): Cam {
    return { x: this.cam.x.t, y: this.cam.y.t, z: this.cam.z.t };
  }

  fitAll(): void {
    const b = this.board;
    if (!b) return;
    this.exitFocus(false);
    setCamTarget(this.cam, fitCam(contentBounds(b.items, b.marks), this.vw, this.vh));
    this.showZoom();
    this.host.kick();
  }

  private showZoom(): void {
    this.zoomShownAt = performance.now();
  }

  private focusOn(n: Node | null): void {
    if (!n) return;
    const prev = this.focus?.prev ?? this.camTarget();
    this.focus = { id: n.it.id, prev };
    this.root.classList.add('is-focus');
    const bb = bounds(this.board?.items ?? []);
    const pad = Math.max(this.vw, this.vh) * 4 / Math.max(0.05, this.cam.z.t);
    this.dim.set('transform', `translate(${r3(bb.x - pad)}px, ${r3(bb.y - pad)}px)`);
    this.dim.set('width', `${r3(bb.w + pad * 2)}px`);
    this.dim.set('height', `${r3(bb.h + pad * 2)}px`);
    this.dim.set('z-index', String(++this.zTop));
    n.st.set('z-index', String(++this.zTop));
    this.dim.el.classList.add('is-on');
    setCamTarget(this.cam, focusCam(n.it, this.vw, this.vh));
    this.requestHiRes(n.it);
    this.host.kick();
  }

  private exitFocus(restore = true): void {
    if (!this.focus) return;
    const prev = this.focus.prev;
    this.focus = null;
    this.root.classList.remove('is-focus');
    this.dim.el.classList.remove('is-on');
    if (restore) setCamTarget(this.cam, prev);
    this.requestHiRes(null);
    this.host.kick();
  }

  private requestHiRes(it: BoardItem | null): void {
    window.clearTimeout(this.hiResTimer);
    if (!it) return;
    if (this.hiResUrl?.id === it.id) return;
    this.hiResTimer = window.setTimeout(() => {
      this.host.hiRes(it, (url) => {
        const want = this.focus?.id ?? this.fullState?.id;
        if (want !== it.id) return;
        this.hiResUrl = { id: it.id, url };
        this.refreshImages();
        this.host.kick();
      });
    }, 300);
  }

  private screenRect(it: BoardItem): { cx: number; cy: number; w: number; h: number } {
    const c = this.camNow();
    return {
      cx: (it.x + it.w / 2 - c.x) * c.z + this.vw / 2,
      cy: (it.y + it.h / 2 - c.y) * c.z + this.vh / 2,
      w: it.w * c.z,
      h: it.h * c.z,
    };
  }

  openFull(n: Node): void {
    this.resetFullView();
    const rect0 = this.screenRect(n.it);
    this.fullState = { id: n.it.id, t: scalar(0), rect0 };
    this.fullState.t.t = 1;
    this.full.hidden = false;
    this.paintFull();
    this.layoutFull();
    this.requestHiRes(n.it);
    this.host.setFullscreen(true);
    this.host.kick();
  }

  private paintFull(): void {
    const f = this.fullState;
    if (!f) return;
    const n = this.nodes.get(f.id);
    if (!n) return;
    const hi = this.hiResUrl && this.hiResUrl.id === f.id ? this.hiResUrl.url : undefined;
    const url = hi ?? this.host.thumb(n.it, false) ?? '';
    if (!url && n.it.shapes) {
      this.host.paintSample(n.it, this.fullCanvas);
      return;
    }
    if (this.fullImg.parentNode !== this.fullCanvas) this.fullCanvas.replaceChildren(this.fullImg);
    if (this.fullImg.getAttribute('src') !== url) {
      if (url) this.fullImg.src = url;
      else this.fullImg.removeAttribute('src');
    }
    this.fullCanvas.style.background = n.it.color ?? 'var(--color-chip)';
  }

  private layoutFull(): void {
    const f = this.fullState;
    const n = f && this.nodes.get(f.id);
    if (!n) return;
    const r = magnifyTargets(n.it.w / n.it.h, Math.max(this.vw, screen.width), Math.max(this.vh, screen.height)).full;
    this.fullCanvas.style.width = `${r3(r.w)}px`;
    this.fullCanvas.style.height = `${r3(r.h)}px`;
  }

  closeFull(): void {
    const f = this.fullState;
    if (!f || f.t.t === 0) return;
    f.t.t = 0;
    this.setFullView(FIT);
    this.fsPan = null;
    this.full.classList.remove('is-zoomed', 'is-panning');
    const n = this.nodes.get(f.id);
    if (n) f.rect0 = this.screenRect(n.it);
    this.host.setFullscreen(false);
    this.host.kick();
  }

  private closeFullNow(): void {
    if (!this.fullState) return;
    if (this.fullState.t.t === 1) this.host.setFullscreen(false);
    this.fullState = null;
    this.full.hidden = true;
  }

  private fullStep(dx: number, dy: number): void {
    const f = this.fullState;
    if (!f) return;
    const list = this.order.map((n) => n.it);
    const i = list.findIndex((it) => it.id === f.id);
    const j = neighborIn(list, i, dx, dy);
    if (j < 0) return;
    f.id = list[j].id;
    this.resetFullView();
    this.paintFull();
    this.layoutFull();
    this.requestHiRes(list[j]);
    this.fullCanvas.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    this.host.kick();
  }

  private fullBase(): { w: number; h: number; naturalW?: number } {
    const n = this.fullState && this.nodes.get(this.fullState.id);
    if (!n) return { w: this.vw, h: this.vh };
    const r = magnifyTargets(n.it.w / n.it.h, this.vw, this.vh).full;
    return { w: r.w, h: r.h, naturalW: n.it.pw };
  }

  private setFullView(v: FsView): void {
    this.fz.t = v.z;
    this.fpx.t = v.px;
    this.fpy.t = v.py;
    this.full.classList.toggle('is-zoomed', v.z > 1.01);
    this.host.kick();
  }

  private resetFullView(): void {
    for (const sc of [this.fz, this.fpx, this.fpy]) sc.vel = 0;
    this.fz.v = this.fz.t = 1;
    this.fpx.v = this.fpx.t = 0;
    this.fpy.v = this.fpy.t = 0;
    resetWheelGate(this.fsGate);
    window.clearTimeout(this.fsUnderTimer);
    this.fsPan = null;
    this.full.classList.remove('is-zoomed', 'is-panning');
  }

  private fullWheel(e: WheelEvent): void {
    const f = this.fullState;
    if (!f || f.t.t !== 1) return;
    const now = performance.now();
    const b = this.fullBase();
    const src = this.sense.kind(e as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number }, now);
    const dy = wheelPx(e.deltaY, e.deltaMode, this.vh) * (src === 'pinch' ? PINCH_SCALE : 1);
    if (src === 'pad' && this.fz.t > 1.01) {
      const v = panBy({ z: this.fz.t, px: this.fpx.t, py: this.fpy.t }, -e.deltaX, -e.deltaY, b.w, b.h, this.vw, this.vh);
      this.fpx.v = this.fpx.t = v.px;
      this.fpy.v = this.fpy.t = v.py;
      this.fpx.vel = this.fpy.vel = 0;
      this.host.kick();
      return;
    }
    if (src === 'pad' && dy <= 0) return;
    const view: FsView = { z: this.fz.t, px: this.fpx.t, py: this.fpy.t };
    window.clearTimeout(this.fsUnderTimer);
    let act = feedWheelGate(this.fsGate, dy, now, view.z);
    if (act === 'exit' && !wheelCanToggleFullscreen(prefs())) act = 'rubber';
    if (act === 'exit') {
      this.closeFull();
      return;
    }
    if (act === 'zoom') {
      const zMax = maxZoom(b.w, b.naturalW, window.devicePixelRatio || 1);
      const next = zoomAt(view, Math.exp(-dy * ZOOM_PER_PX), e.clientX, e.clientY, b.w, b.h, this.vw, this.vh, zMax);
      if (dy > 0 && view.z > 1.0001 && next.z <= 1.0001) landWheelGate(this.fsGate, now);
      this.setFullView(next);
    } else {
      this.setFullView({ z: rubberZoom(this.fsGate.under), px: 0, py: 0 });
    }
    this.showFullBadge();
    this.fsUnderTimer = window.setTimeout(() => {
      resetWheelGate(this.fsGate);
      if (this.fz.t < 1) this.setFullView(FIT);
    }, RUBBER_RESET_MS);
  }

  private showFullBadge(): void {
    const b = this.fullBase();
    this.fullBadge.textContent = `${zoomPercent(Math.max(1, this.fz.t), b.w, b.naturalW, window.devicePixelRatio || 1)}%`;
    this.fullBadge.classList.add('is-visible');
    window.clearTimeout(this.badgeTimer);
    this.badgeTimer = window.setTimeout(() => this.fullBadge.classList.remove('is-visible'), BADGE_HIDE_MS);
  }

  private onFullDown = (e: PointerEvent): void => {
    if (e.button !== 0 || !this.fullState || this.fz.t <= 1.01) return;
    e.preventDefault();
    this.fsPan = { id: e.pointerId, x0: e.clientX, y0: e.clientY, px0: this.fpx.t, py0: this.fpy.t };
    try {
      this.full.setPointerCapture(e.pointerId);
    } catch {
    }
    this.full.classList.add('is-panning');
  };

  private onFullMove = (e: PointerEvent): void => {
    const p = this.fsPan;
    if (!p || e.pointerId !== p.id) return;
    const b = this.fullBase();
    const v = panBy({ z: this.fz.t, px: p.px0, py: p.py0 }, e.clientX - p.x0, e.clientY - p.y0, b.w, b.h, this.vw, this.vh);
    this.fpx.v = this.fpx.t = v.px;
    this.fpy.v = this.fpy.t = v.py;
    this.fpx.vel = this.fpy.vel = 0;
    this.host.kick();
  };

  private onFullUp = (e: PointerEvent): void => {
    if (!this.fsPan || e.pointerId !== this.fsPan.id) return;
    this.fsPan = null;
    this.full.classList.remove('is-panning');
  };

  addPhotos(photos: readonly PhotoSource[]): number {
    const b = this.board;
    if (!b) return 0;
    const c = this.camTarget();
    const added = addPhotos(b, photos, { x: c.x, y: c.y });
    const nodes = added.map((it) => this.addNode(it));
    this.restack();
    this.syncColors();
    this.cull();
    if (nodes.length <= STAGGER_MAX) this.staggerAppear(nodes, 0);
    const bb = bounds(added);
    const z = c.z;
    if (Math.abs(bb.x - c.x) * z > this.vw / 2 || Math.abs(bb.x + bb.w - c.x) * z > this.vw / 2 ||
      Math.abs(bb.y - c.y) * z > this.vh / 2 || Math.abs(bb.y + bb.h - c.y) * z > this.vh / 2) {
      setCamTarget(this.cam, fitCam(bounds(b.items), this.vw, this.vh));
    }
    this.changed();
    return added.length;
  }

  private changed(): void {
    this.board!.updatedAt = Date.now();
    this.updateTitle();
    this.syncColors();
    this.cull();
    this.host.save();
    this.host.kick();
  }

  removeSelection(ids: Iterable<string>): void {
    const b = this.board;
    if (!b) return;
    const set = new Set(ids);
    if (!set.size) return;
    const snap = { items: b.items.map((it) => ({ ...it })), groups: b.groups.map((g) => ({ ...g })) };
    const gone = removeItems(b, set);
    if (!gone.length) return;
    for (const it of gone) {
      const n = this.nodes.get(it.id);
      if (!n) continue;
      n.el.remove();
      this.nodes.delete(it.id);
    }
    this.order = this.order.filter((n) => !set.has(n.it.id));
    for (const id of set) this.selected.delete(id);
    if (this.focus && set.has(this.focus.id)) this.exitFocus();
    this.changed();
    const board = b;
    this.host.toast(t('board.removed', { n: gone.length }), {
      label: t('toast.undo'),
      run: () => {
        if (this.board !== board) return;
        board.items = snap.items;
        board.groups = snap.groups;
        this.rebuild();
        this.changed();
      },
    });
  }

  optimize(ids: readonly string[]): void {
    const b = this.board;
    if (!b || ids.length < 1) return;
    const set = new Set(ids);
    const items = b.items.filter((it) => set.has(it.id));
    if (!items.length) return;
    const boxes = repack(items, items.map((it) => it.pw / it.ph || it.w / it.h));
    const tally = new Map<string, number>();
    for (const it of items) tally.set(it.group, (tally.get(it.group) ?? 0) + 1);
    const gid = [...tally.entries()].sort((p, q) => q[1] - p[1])[0][0];
    const oldGroups = new Set(items.map((it) => it.group));
    items.forEach((it, i) => {
      Object.assign(it, { x: boxes[i].x, y: boxes[i].y, w: boxes[i].w, h: boxes[i].h });
      it.group = gid;
    });
    pruneGroups(b);
    splitGroups(b, oldGroups);
    this.pushOthersAway(set);
    this.animateTo(readingOrder(items).map((i) => items[i]), b.items.filter((it) => !set.has(it.id)));
    this.changed();
  }

  mergeSelection(ids: readonly string[]): void {
    const b = this.board;
    if (!b) return;
    const set = new Set(ids);
    const items = b.items.filter((it) => set.has(it.id));
    if (items.length < 2) return;
    const oldGroups = new Set(items.map((it) => it.group));
    const avoid = [...oldGroups].map((id) => b.groups.find((g) => g.id === id)?.color ?? -1);
    const pos = gather(items);
    const g = addGroup(b, undefined, avoid);
    items.forEach((it, i) => {
      it.x = pos[i].x;
      it.y = pos[i].y;
      it.group = g.id;
    });
    splitGroups(b, oldGroups);
    pruneGroups(b);
    this.pushOthersAway(set);
    this.animateTo(readingOrder(items).map((i) => items[i]), b.items.filter((it) => !set.has(it.id)));
    this.changed();
  }

  optimizeAll(): void {
    const b = this.board;
    if (!b || !b.items.length) return;
    const before = bounds(b.items);
    const groups = b.groups.map((g) => membersOf(b, g.id)).filter((m) => m.length);
    const packed = groups.map((m) => {
      const boxes = repack(m, m.map((it) => it.pw / it.ph || it.w / it.h));
      return { m, boxes, bb: bounds(boxes) };
    });
    const order = readingOrder(packed.map((p) => p.bb));
    const pos = shelfPack(order.map((i) => packed[i].bb), GROUP_GAP, clamp(this.vw / this.vh, 1, 2));
    const cx = before.x + before.w / 2, cy = before.y + before.h / 2;
    order.forEach((gi, k) => {
      const p = packed[gi];
      const dx = pos[k].x + cx - p.bb.x, dy = pos[k].y + cy - p.bb.y;
      p.m.forEach((it, i) => Object.assign(it, { x: p.boxes[i].x + dx, y: p.boxes[i].y + dy, w: p.boxes[i].w, h: p.boxes[i].h }));
    });
    this.animateTo(order.flatMap((gi) => readingOrder(packed[gi].m).map((i) => packed[gi].m[i])), []);
    setCamTarget(this.cam, fitCam(bounds(b.items), this.vw, this.vh));
    this.exitFocus(false);
    this.changed();
  }

  private pushOthersAway(fixedIds: ReadonlySet<string>): void {
    const b = this.board!;
    const blocks: { items: BoardItem[]; fixed: boolean }[] = [{ items: b.items.filter((it) => fixedIds.has(it.id)), fixed: true }];
    const byGroup = new Map<string, BoardItem[]>();
    for (const it of b.items) {
      if (fixedIds.has(it.id)) continue;
      const list = byGroup.get(it.group);
      if (list) list.push(it);
      else byGroup.set(it.group, [it]);
    }
    for (const items of byGroup.values()) blocks.push({ items, fixed: false });
    const boxes = blocks.map((bl) => bounds(bl.items));
    const off = separate(boxes, blocks.map((bl) => bl.fixed), GROUP_GAP / 2);
    blocks.forEach((bl, i) => {
      if (bl.fixed || (!off[i].dx && !off[i].dy)) return;
      for (const it of bl.items) {
        it.x += off[i].dx;
        it.y += off[i].dy;
      }
    });
  }

  private animateTo(first: readonly BoardItem[], others: readonly BoardItem[]): void {
    const moving = first.length + others.filter((it) => {
      const n = this.nodes.get(it.id);
      return n && (n.x.t !== it.x || n.y.t !== it.y || n.w.t !== it.w);
    }).length;
    if (moving > CROSSFADE_MIN && !reducedMotion.matches) {
      this.crossfade([...first, ...others]);
      return;
    }
    first.forEach((it, i) => {
      const n = this.nodes.get(it.id);
      if (n) this.retarget(n, Math.min(i * 12, 360));
    });
    for (const it of others) {
      const n = this.nodes.get(it.id);
      if (n && (n.x.t !== it.x || n.y.t !== it.y || n.w.t !== it.w)) this.retarget(n, 0);
    }
  }

  private crossfade(items: readonly BoardItem[]): void {
    const jump = () => {
      for (const it of items) {
        const n = this.nodes.get(it.id);
        if (!n) continue;
        n.pending = null;
        n.x.v = n.x.t = it.x;
        n.y.v = n.y.t = it.y;
        n.w.v = n.w.t = it.w;
        n.x.vel = n.y.vel = n.w.vel = 0;
        n.dirty = true;
      }
      this.cull();
    };
    const prev = this.fadeApply;
    this.fadeApply = prev ? () => { prev(); jump(); } : jump;
    this.fade.t = 0;
    this.host.kick();
  }

  private retarget(n: Node, delay: number): void {
    const rm = reducedMotion.matches;
    n.sp = rm ? spring.reducedMotion : spring.boardItem;
    n.moveAt = this.time + (rm ? 0 : delay);
    n.pending = { x: n.it.x, y: n.it.y, w: n.it.w, h: n.it.h };
  }

  private syncColors(): void {
    const b = this.board;
    if (!b) return;
    const colors = this.groupColors;
    colors.clear();
    for (const g of b.groups) colors.set(g.id, groupColor(b, g.id));
    for (const n of this.order) {
      const c = colors.get(n.it.group) ?? groupColor(b, n.it.group);
      if (c !== n.color) {
        n.color = c;
        n.el.style.setProperty('--gc', c);
      }
    }
  }

  private boxesExcept(skip: ReadonlySet<Node>): { boxes: Box[]; nodes: Node[] } {
    const boxes: Box[] = [], nodes: Node[] = [];
    for (const n of this.order) {
      if (skip.has(n)) continue;
      boxes.push(n.it);
      nodes.push(n);
    }
    return { boxes, nodes };
  }

  private nodeAt(sx: number, sy: number): Node | null {
    const c = this.camNow();
    const p = toWorld(c, sx, sy, this.vw, this.vh);
    for (let i = this.order.length - 1; i >= 0; i--) {
      const n = this.order[i];
      const x = n.x.v, y = n.y.v, w = n.w.v, h = w * (n.it.h / n.it.w);
      if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) return n;
    }
    return null;
  }

  private handleAt(sx: number, sy: number): { node: Node; handle: string } | null {
    if (this.focus || this.fullState) return null;
    const c = this.camNow();
    const p = toWorld(c, sx, sy, this.vw, this.vh);
    const out = EDGE_OUT / c.z, inn = EDGE_IN / c.z, corner = (EDGE_IN + 8) / c.z;
    for (let i = this.order.length - 1; i >= 0; i--) {
      const n = this.order[i];
      const b = n.it;
      if (p.x < b.x - out || p.x > b.x + b.w + out || p.y < b.y - out || p.y > b.y + b.h + out) continue;
      const nearL = p.x < b.x + inn, nearR = p.x > b.x + b.w - inn;
      const nearT = p.y < b.y + inn, nearB = p.y > b.y + b.h - inn;
      const cL = p.x < b.x + corner, cR = p.x > b.x + b.w - corner, cT = p.y < b.y + corner, cB = p.y > b.y + b.h - corner;
      if ((cT && cL) && (nearT || nearL)) return { node: n, handle: 'nw' };
      if ((cT && cR) && (nearT || nearR)) return { node: n, handle: 'ne' };
      if ((cB && cL) && (nearB || nearL)) return { node: n, handle: 'sw' };
      if ((cB && cR) && (nearB || nearR)) return { node: n, handle: 'se' };
      if (nearL) return { node: n, handle: 'w' };
      if (nearR) return { node: n, handle: 'e' };
      if (nearT) return { node: n, handle: 'n' };
      if (nearB) return { node: n, handle: 's' };
      return null;
    }
    return null;
  }

  private onHover = (e: PointerEvent): void => {
    if (this.drag || e.buttons) return;
    let cursor = '';
    if (this.space) cursor = 'grab';
    else if (this.focus) cursor = 'grab';
    else if (this.marks.tool === 'eraser') cursor = 'none';
    else if (this.marks.tool !== 'select') cursor = 'crosshair';
    else {
      const h = this.handleAt(e.clientX, e.clientY);
      if (h) cursor = h.handle === 'n' || h.handle === 's' ? 'ns-resize' : h.handle === 'e' || h.handle === 'w' ? 'ew-resize' : h.handle === 'nw' || h.handle === 'se' ? 'nwse-resize' : 'nesw-resize';
    }
    if (this.canvasEl.style.cursor !== cursor) this.canvasEl.style.cursor = cursor;
  };

  private onDown = (e: PointerEvent): void => {
    if (!this.board || this.drag) return;
    this.canvasEl.focus({ preventScroll: true });
    const x = e.clientX, y = e.clientY;
    if (e.button === 1 || (e.button === 0 && this.space)) {
      e.preventDefault();
      this.drag = { kind: 'pan', id: e.pointerId, x0: x, y0: y, cam0: this.camNow() };
      this.capture(e.pointerId);
      this.canvasEl.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;
    if (!this.focus && this.marks.down(e)) {
      e.preventDefault();
      return;
    }
    if (this.focus) {
      this.drag = { kind: 'focus', id: e.pointerId, x0: x, y0: y, cam0: this.camNow(), samples: [{ t: performance.now(), x, y }], moved: false };
      this.capture(e.pointerId);
      return;
    }
    const h = this.handleAt(x, y);
    if (h) {
      const b = h.node.it;
      this.drag = { kind: 'resize', id: e.pointerId, x0: x, y0: y, node: h.node, handle: h.handle, box0: { x: b.x, y: b.y, w: b.w, h: b.h } };
      this.toFront([h.node]);
      this.select([h.node.it.id]);
      this.capture(e.pointerId);
      return;
    }
    const n = this.nodeAt(x, y);
    this.marks.select(null);
    if (n) {
      const d: Drag = { kind: 'press', id: e.pointerId, x0: x, y0: y, node: n, shift: e.shiftKey || e.ctrlKey || e.metaKey, timer: 0 };
      d.timer = window.setTimeout(() => {
        if (this.drag !== d) return;
        const members = this.order.filter((m) => m.it.group === n.it.group);
        this.startMove(d, members, true);
      }, HOLD_MS);
      this.drag = d;
      this.capture(e.pointerId);
      return;
    }
    const base = e.shiftKey || e.ctrlKey || e.metaKey ? new Set(this.selected) : new Set<string>();
    this.drag = { kind: 'marquee', id: e.pointerId, x0: x, y0: y, x1: x, y1: y, base };
    this.capture(e.pointerId);
  };

  private capture(id: number): void {
    try {
      this.canvasEl.setPointerCapture(id);
    } catch {
    }
  }

  private startMove(d: Extract<Drag, { kind: 'press' }>, nodes: Node[], whole: boolean): void {
    window.clearTimeout(d.timer);
    this.toFront(nodes);
    for (const n of nodes) {
      n.lift.t = 1;
      n.sp = spring.follow;
      n.moveAt = 0;
      n.pending = null;
    }
    if (!this.selected.has(d.node.it.id) || whole) this.select(nodes.map((n) => n.it.id));
    this.drag = {
      kind: 'move', id: d.id, x0: d.x0, y0: d.y0, nodes, starts: nodes.map((n) => ({ x: n.it.x, y: n.it.y })),
      snap: null, whole, lastX: d.x0, lastT: performance.now(), vx: 0,
    };
    this.canvasEl.style.cursor = 'grabbing';
    this.host.kick();
  }

  private onMove = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    const x = e.clientX, y = e.clientY;
    const z = this.cam.z.v;
    if (d.kind === 'pan') {
      const cx = d.cam0.x - (x - d.x0) / z, cy = d.cam0.y - (y - d.y0) / z;
      jumpCam(this.cam, { x: cx, y: cy, z: this.cam.z.t });
    } else if (d.kind === 'focus') {
      if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < DRAG_PX) return;
      d.moved = true;
      this.canvasEl.style.cursor = 'grabbing';
      jumpCam(this.cam, { x: d.cam0.x - (x - d.x0) / z, y: d.cam0.y - (y - d.y0) / z, z: this.cam.z.t });
      d.samples.push({ t: performance.now(), x, y });
      if (d.samples.length > 6) d.samples.shift();
    } else if (d.kind === 'marquee') {
      d.x1 = x;
      d.y1 = y;
      this.updateMarquee(d);
    } else if (d.kind === 'press') {
      if (Math.hypot(x - d.x0, y - d.y0) < DRAG_PX) return;
      const multi = this.selected.has(d.node.it.id) && this.selected.size > 1;
      const nodes = multi ? this.order.filter((n) => this.selected.has(n.it.id)) : [d.node];
      this.startMove(d, nodes, multi);
      this.onMove(e);
      return;
    } else if (d.kind === 'move') {
      const now = performance.now();
      const dt = Math.max(1, now - d.lastT) / 1000;
      d.vx = d.vx * 0.7 + ((x - d.lastX) / dt) * 0.3;
      d.lastX = x;
      d.lastT = now;
      const dx = (x - d.x0) / z, dy = (y - d.y0) / z;
      if (d.nodes.length === 1 && !d.whole) {
        const n = d.nodes[0];
        const px = d.starts[0].x + dx, py = d.starts[0].y + dy;
        const { boxes, nodes } = this.boxesExcept(new Set(d.nodes));
        let snap = d.snap;
        if (snap && Math.hypot(snap.x - px, snap.y - py) > UNSNAP_PX / z) snap = null;
        const fresh = snapPosition(n.it.w, n.it.h, px, py, boxes, SNAP_PX / z);
        if (fresh && (!snap || fresh.d < snap.d - 2 / z)) snap = fresh;
        else if (snap) {
          snap = { ...snap, d: Math.hypot(snap.x - px, snap.y - py) };
        }
        d.snap = snap;
        n.sp = (snap ? spring.boardMagnet : spring.follow);
        n.x.t = snap ? snap.x : px;
        n.y.t = snap ? snap.y : py;
        this.setTargetGroup(snap ? nodes[snap.target].it.group : null);
        this.drawGuides(snap ? snap.guides : []);
        n.tilt.t = clamp(d.vx * 0.004, -5, 5);
      } else {
        d.nodes.forEach((n, i) => {
          n.x.t = d.starts[i].x + dx;
          n.y.t = d.starts[i].y + dy;
          n.tilt.t = clamp(d.vx * 0.002, -2.5, 2.5);
        });
      }
    } else if (d.kind === 'resize') {
      this.resizeTo(d, (x - d.x0) / z, (y - d.y0) / z);
    }
    this.host.kick();
  };

  private onUp = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    this.canvasEl.style.cursor = '';
    if (d.kind === 'press') {
      window.clearTimeout(d.timer);
      const id = d.node.it.id;
      if (d.shift) {
        if (this.selected.has(id)) this.selected.delete(id);
        else this.selected.add(id);
        this.syncSelection();
      } else this.select([id]);
    } else if (d.kind === 'marquee') {
      this.marquee.el.hidden = true;
      if (Math.hypot(d.x1 - d.x0, d.y1 - d.y0) < DRAG_PX && !d.base.size) this.select([]);
    } else if (d.kind === 'focus') {
      if (!d.moved) {
        const n = this.nodeAt(e.clientX, e.clientY);
        if (n && n.it.id !== this.focus?.id) this.focusOn(n);
        else if (!n) this.exitFocus();
      } else {
        const s = d.samples;
        const a = s[0], b = s[s.length - 1];
        const dt = Math.max(16, b.t - a.t) / 1000;
        const z = this.cam.z.v;
        const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
        const px = this.cam.x.v - (vx * 0.18) / z, py = this.cam.y.v - (vy * 0.18) / z;
        const list = this.order.map((n) => n.it);
        const i = nearestBox(list, px, py);
        this.focusOn(i >= 0 ? this.order[i] : null);
      }
    } else if (d.kind === 'move') {
      this.drop(d);
    } else if (d.kind === 'resize') {
      this.finishResize(d.node);
    }
    this.host.kick();
  };

  private drop(d: Extract<Drag, { kind: 'move' }>): void {
    const b = this.board!;
    this.drawGuides([]);
    this.setTargetGroup(null);
    for (const n of d.nodes) {
      n.lift.t = 0;
      n.tilt.t = 0;
      n.sp = spring.boardItem;
    }
    if (d.nodes.length === 1 && !d.whole) {
      const n = d.nodes[0];
      const it = n.it;
      const { boxes, nodes } = this.boxesExcept(new Set(d.nodes));
      let snap = d.snap;
      const box: Box = { x: n.x.t, y: n.y.t, w: it.w, h: it.h };
      if (!snap && boxes.some((o) => overlap(box, o))) snap = snapPosition(it.w, it.h, box.x, box.y, boxes, Infinity);
      const old = it.group;
      if (snap) {
        it.x = snap.x;
        it.y = snap.y;
        const target = nodes[snap.target].it.group;
        it.group = target;
        mergeGroups(b, target, touchingGroups(b, it));
      } else {
        it.x = box.x;
        it.y = box.y;
        if (membersOf(b, old).length > 1) it.group = addGroup(b, undefined, [b.groups.find((g) => g.id === old)?.color ?? -1]).id;
      }
      splitGroups(b, [old]);
      n.x.t = it.x;
      n.y.t = it.y;
      n.sp = snap ? spring.boardMagnet : spring.boardItem;
    } else {
      const moved = new Set(d.nodes.map((n) => n.it.id));
      d.nodes.forEach((n) => {
        n.it.x = n.x.t;
        n.it.y = n.y.t;
      });
      const oldGroups = d.nodes.map((n) => n.it.group);
      this.pushOthersAway(moved);
      splitGroups(b, oldGroups);
      this.animateTo([], b.items.filter((it) => !moved.has(it.id)));
    }
    this.changed();
  }

  private resizeTo(d: Extract<Drag, { kind: 'resize' }>, dx: number, dy: number): void {
    const b0 = d.box0, a = b0.w / b0.h, h = d.handle;
    const right = b0.x + b0.w, bottom = b0.y + b0.h;
    let s: number;
    if (h === 'e') s = (b0.w + dx) / b0.w;
    else if (h === 'w') s = (b0.w - dx) / b0.w;
    else if (h === 's') s = (b0.h + dy) / b0.h;
    else if (h === 'n') s = (b0.h - dy) / b0.h;
    else {
      const sx = (h.includes('e') ? b0.w + dx : b0.w - dx) / b0.w;
      const sy = (h.includes('s') ? b0.h + dy : b0.h - dy) / b0.h;
      s = Math.max(sx, sy);
    }
    const minS = PHOTO_MIN_SIDE / Math.min(b0.w, b0.h), maxS = PHOTO_MAX_RESIZE / Math.max(b0.w, b0.h);
    s = clamp(s, minS, maxS);
    let w = b0.w * s;
    const z = this.cam.z.v;
    const { boxes } = this.boxesExcept(new Set([d.node]));
    const lineFor = (ww: number) => {
      const hh = ww / a;
      return {
        x: h.includes('w') ? right - ww : h.includes('e') ? b0.x + ww : null,
        y: h.includes('n') ? bottom - hh : h.includes('s') ? b0.y + hh : null,
      };
    };
    const edges = lineFor(w);
    let best: { w: number; d: number; g: Guide } | null = null;
    const thr = SNAP_PX / z;
    for (const o of boxes) {
      if (edges.x !== null) {
        for (const v of [o.x, o.x + o.w, o.x - BOARD_GAP, o.x + o.w + BOARD_GAP]) {
          const dd = Math.abs(v - edges.x);
          if (dd > thr || (best && dd >= best.d)) continue;
          const ww = h.includes('w') ? right - v : v - b0.x;
          if (ww <= 0) continue;
          best = { w: ww, d: dd, g: { x1: v, y1: Math.min(o.y, b0.y), x2: v, y2: Math.max(o.y + o.h, b0.y + ww / a) } };
        }
      }
      if (edges.y !== null) {
        for (const v of [o.y, o.y + o.h, o.y - BOARD_GAP, o.y + o.h + BOARD_GAP]) {
          const dd = Math.abs(v - edges.y);
          if (dd > thr || (best && dd >= best.d)) continue;
          const hh = h.includes('n') ? bottom - v : v - b0.y;
          if (hh <= 0) continue;
          best = { w: hh * a, d: dd, g: { x1: Math.min(o.x, b0.x), y1: v, x2: Math.max(o.x + o.w, b0.x + hh * a), y2: v } };
        }
      }
    }
    if (best && best.w / b0.w >= minS && best.w / b0.w <= maxS) w = best.w;
    this.drawGuides(best ? [best.g] : []);
    const hh = w / a;
    const it = d.node.it;
    it.w = w;
    it.h = hh;
    it.x = h.includes('w') ? right - w : h === 'n' || h === 's' ? b0.x : b0.x;
    it.y = h.includes('n') ? bottom - hh : b0.y;
    const n = d.node;
    n.sp = spring.follow;
    n.x.t = it.x;
    n.y.t = it.y;
    n.w.t = it.w;
    n.pending = null;
  }

  private finishResize(n: Node): void {
    const b = this.board!;
    this.drawGuides([]);
    n.sp = spring.boardItem;
    const members = b.items.filter((it) => it.group === n.it.group);
    const off = separate(members, members.map((it) => it === n.it), BOARD_GAP);
    members.forEach((it, i) => {
      it.x += off[i].dx;
      it.y += off[i].dy;
    });
    this.pushOthersAway(new Set(members.map((it) => it.id)));
    this.animateTo([], b.items.filter((it) => it !== n.it));
    this.changed();
  }

  private updateMarquee(d: Extract<Drag, { kind: 'marquee' }>): void {
    const x0 = Math.min(d.x0, d.x1), y0 = Math.min(d.y0, d.y1);
    const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
    const m = this.marquee;
    m.el.hidden = w < DRAG_PX && h < DRAG_PX;
    m.set('transform', `translate(${r3(x0)}px, ${r3(y0)}px)`);
    m.set('width', `${r3(w)}px`);
    m.set('height', `${r3(h)}px`);
    const c = this.camNow();
    const a = toWorld(c, x0, y0, this.vw, this.vh), b = toWorld(c, x0 + w, y0 + h, this.vw, this.vh);
    const box: Box = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
    const sel = new Set(d.base);
    for (const n of this.order) if (overlap(box, n.it)) sel.add(n.it.id);
    this.selected = sel;
    this.syncSelection();
  }

  private select(ids: readonly string[]): void {
    this.selected = new Set(ids);
    this.syncSelection();
  }

  private syncSelection(): void {
    for (const id of this.shownSel) if (!this.selected.has(id)) this.nodes.get(id)?.el.classList.remove('is-selected');
    for (const id of this.selected) if (!this.shownSel.has(id)) this.nodes.get(id)?.el.classList.add('is-selected');
    this.shownSel = new Set(this.selected);
  }

  private setTargetGroup(g: string | null): void {
    if (g === this.targetGroup) return;
    this.targetGroup = g;
    for (const n of this.order) n.el.classList.toggle('is-target', g !== null && n.it.group === g);
  }

  private guideWorld: Guide[] = [];

  private drawGuides(gs: Guide[]): void {
    this.guideWorld = gs;
    this.renderGuides();
  }

  private renderGuides(): void {
    const c = this.camNow();
    this.guideLines.forEach((l, i) => {
      const g = this.guideWorld[i];
      if (!g) {
        l.setAttribute('visibility', 'hidden');
        return;
      }
      const pad = 10;
      const vertical = g.x1 === g.x2;
      const x1 = (g.x1 - c.x) * c.z + this.vw / 2 - (vertical ? 0 : pad);
      const x2 = (g.x2 - c.x) * c.z + this.vw / 2 + (vertical ? 0 : pad);
      const y1 = (g.y1 - c.y) * c.z + this.vh / 2 - (vertical ? pad : 0);
      const y2 = (g.y2 - c.y) * c.z + this.vh / 2 + (vertical ? pad : 0);
      l.setAttribute('x1', String(r3(x1)));
      l.setAttribute('y1', String(r3(y1)));
      l.setAttribute('x2', String(r3(x2)));
      l.setAttribute('y2', String(r3(y2)));
      l.setAttribute('visibility', 'visible');
    });
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.board || this.drag?.kind === 'move' || this.drag?.kind === 'resize') return;
    const x = e.clientX, y = e.clientY;
    const notch = this.sense.kind(e as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number }, performance.now()) === 'mouse';
    if (e.ctrlKey && !notch) {
      this.exitFocusSoft();
      const c = this.camTarget();
      setCamTarget(this.cam, zoomAround(c, c.z * Math.exp(-e.deltaY * 0.012), x, y, this.vw, this.vh));
      this.showZoom();
      this.host.kick();
      return;
    }
    if (notch || e.ctrlKey) {
      const dir = Math.sign(e.deltaY);
      if (!dir) return;
      const steps = clamp(Math.round(Math.abs((e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 120) / 120), 1, 4);
      if (this.focus) {
        if (dir > 0) this.exitFocus();
        else if (wheelCanToggleFullscreen(prefs())) {
          const n = this.nodes.get(this.focus.id);
          if (n) this.openFull(n);
        }
        return;
      }
      const n = this.nodeAt(x, y);
      if (dir < 0 && n && this.cam.z.t < focusCam(n.it, this.vw, this.vh).z * 0.97) {
        this.focusOn(n);
        return;
      }
      const c = this.camTarget();
      setCamTarget(this.cam, zoomAround(c, c.z * Math.pow(dir < 0 ? 1.25 : 0.8, steps), x, y, this.vw, this.vh));
      this.showZoom();
      this.host.kick();
      return;
    }
    const z = this.cam.z.v;
    jumpCam(this.cam, { x: this.cam.x.v + e.deltaX / z, y: this.cam.y.v + e.deltaY / z, z: this.cam.z.t });
    if (this.focus) {
      window.clearTimeout(this.wheelPanTimer);
      this.wheelPanTimer = window.setTimeout(() => {
        const list = this.order.map((n2) => n2.it);
        const i = nearestBox(list, this.cam.x.v, this.cam.y.v);
        this.focusOn(i >= 0 ? this.order[i] : null);
      }, 160);
    }
    this.host.kick();
  };

  private exitFocusSoft(): void {
    if (this.focus) this.exitFocus(false);
  }

  private onDblClick = (e: MouseEvent): void => {
    const n = this.nodeAt(e.clientX, e.clientY);
    if (n) this.openFull(n);
    else this.fitAll();
  };

  private onContext = (e: MouseEvent): void => {
    e.preventDefault();
    const b = this.board;
    if (!b) return;
    const { x, y } = menuPoint(e, this.canvasEl);
    const n = this.nodeAt(e.clientX || x, e.clientY || y);
    const items: CtxItem[] = [];
    const sel = [...this.selected].filter((id) => this.nodes.has(id));
    if (n && !this.selected.has(n.it.id)) this.select([n.it.id]);
    const multiGroup = new Set(sel.map((id) => this.nodes.get(id)!.it.group)).size > 1;
    const mergeItem: CtxItem = { label: t('board.mergeSel', { n: sel.length }), icon: ICON_MERGE, run: () => this.mergeSelection(sel) };
    const exitItems: CtxItem[] = ['divider', { label: t('board.exit'), icon: ICON_PREV, trail: 'Esc', run: () => this.host.back() }];
    if (n && sel.length > 1 && this.selected.has(n.it.id)) {
      items.push(
        { caption: t('board.selected', { n: sel.length }) },
        { label: t('board.optimizeSel', { n: sel.length }), icon: ICON_OPTIMIZE, run: () => this.optimize(sel) },
      );
      if (multiGroup) items.push(mergeItem);
      items.push(
        'divider',
        { label: t('board.removeSel', { n: sel.length }), icon: ICON_TRASH, danger: true, run: () => this.removeSelection(sel) },
        ...exitItems,
      );
      this.host.contextMenu(items, x, y, t('board.selected', { n: sel.length }));
      return;
    }
    if (n) {
      const it = n.it;
      const members = membersOf(b, it.group);
      items.push({ caption: it.title });
      if (members.length > 1) {
        items.push(
          { label: t('board.optimizeGroup', { n: members.length }), icon: ICON_OPTIMIZE, run: () => this.optimize(members.map((m) => m.id)) },
          { label: t('board.detach'), icon: ICON_DETACH, run: () => this.detachItem(n) },
        );
      }
      items.push({ label: t('board.focus'), icon: ICON_FIT, run: () => this.focusOn(n) });
      if (this.host.locateItem) items.push({ label: t('ref.locate'), icon: ICON_LOCATE, run: () => this.host.locateItem?.(it) });
      if (this.host.pinItem && it.path) items.push({ label: t('ref.open'), icon: ICON_PIN, run: () => this.host.pinItem?.(it) });
      items.push({ label: t('marks.makeSwatch'), icon: ICON_SWATCH, run: () => void this.makeSwatch(it) });
      if (it.path && this.host.aiReady?.()) items.push({ label: t('ai.similar'), icon: ICON_SPARKLE, run: () => this.host.findSimilar?.(it) });
      if (it.path && this.host.desktop) {
        items.push(
          'divider',
          { label: t('ctx.copyImage'), icon: ICON_COPY, run: () => this.host.copyImage(it) },
          { label: t('ctx.reveal'), icon: ICON_FOLDER, run: () => this.host.reveal(it) },
        );
      }
      items.push('divider', { label: t('board.remove'), icon: ICON_TRASH, danger: true, run: () => this.removeSelection([it.id]) }, ...exitItems);
      this.host.contextMenu(items, x, y, t('ctx.label', { name: it.title }));
      return;
    }
    items.push({ caption: b.name });
    if (sel.length > 1) {
      items.push({ label: t('board.optimizeSel', { n: sel.length }), icon: ICON_OPTIMIZE, run: () => this.optimize(sel) });
      if (multiGroup) items.push(mergeItem);
    }
    items.push(
      { label: t('board.optimizeAll'), icon: ICON_OPTIMIZE, disabled: b.items.length < 2, run: () => this.optimizeAll() },
      { label: t('board.fit'), icon: ICON_FIT, disabled: !b.items.length, run: () => this.fitAll() },
    );
    const checks = this.host.checks?.() ?? [];
    if (checks.length) {
      items.push('divider', ...checks.map((c): CtxItem => ({ label: c.label, icon: c.on ? ICON_CHECK : c.icon, trail: c.key, run: c.run })));
    }
    if (this.host.desktop) items.push('divider', { label: t('board.addImages'), icon: ICON_PLUS, run: () => void this.pickAndAdd() });
    if (this.host.openReference) {
      items.push('divider', { label: t('ref.openBoard'), icon: ICON_PIN, disabled: !b.items.length, run: () => this.host.openReference?.() });
    }
    if (this.host.exportBoard) {
      items.push({ label: t('export.boardMenu'), icon: ICON_DOWNLOAD, disabled: !b.items.length, run: () => this.host.exportBoard?.() });
    }
    items.push('divider', { label: t('board.rename'), icon: ICON_PENCIL, run: () => this.host.rename(x, y) }, ...exitItems);
    this.host.contextMenu(items, x, y, t('ctx.label', { name: b.name }));
  };

  private async pickAndAdd(): Promise<void> {
    const photos = await this.host.pickImages();
    if (!photos.length) return;
    const n = this.addPhotos(photos);
    this.host.toast(n ? t('board.addedN', { n }) : t('board.already'));
  }

  private detachItem(n: Node): void {
    const b = this.board!;
    const it = n.it;
    const old = it.group;
    const rest = membersOf(b, old).filter((m) => m !== it);
    const bb = bounds(rest);
    const others = b.items.filter((m) => m !== it);
    let x = bb.x + bb.w + GROUP_GAP / 2, y = it.y;
    for (let k = 0; k < 40 && others.some((o) => overlap({ x, y, w: it.w, h: it.h }, o, GROUP_GAP / 3)); k++) y += it.h / 2;
    it.x = x;
    it.y = y;
    it.group = addGroup(b, undefined, [b.groups.find((g) => g.id === old)?.color ?? -1]).id;
    splitGroups(b, [old]);
    this.animateTo([it], []);
    this.changed();
  }

  private onKey = (e: KeyboardEvent): void => {
    if (!this.isOpen || !this.board || e.defaultPrevented) return;
    const tg = e.target as HTMLElement | null;
    if (tg && (tg instanceof HTMLInputElement || tg instanceof HTMLTextAreaElement || tg.closest('.menu-panel, .popover'))) return;
    if (e.code === 'Space') {
      this.space = true;
      if (tg === this.canvasEl || tg === document.body) e.preventDefault();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const toolKey: Record<string, MarkTool> = { v: 'select', n: 'note', a: 'arrow', l: 'line', p: 'pen', e: 'eraser' };
    if (!mod && !e.altKey && (e.key === '[' || e.key === ']') && this.sizesOpen) {
      e.preventDefault();
      const cur = this.marks.tool === 'eraser' ? this.marks.eraserSize : this.marks.penSize;
      this.setSize(cur + (e.key === ']' ? 1 : -1));
      return;
    }
    const k = e.key.toLowerCase();
    if (mod && !e.altKey && (k === 'z' || k === 'y') && !this.fullState) {
      e.preventDefault();
      e.stopPropagation();
      if (k === 'y' || e.shiftKey) this.marks.redo();
      else this.marks.undo();
      return;
    }
    const tk = !mod && !e.altKey && !this.fullState && !this.focus ? toolKey[e.key.toLowerCase()] : undefined;
    if (tk) {
      e.preventDefault();
      e.stopPropagation();
      this.setTool(tk);
      return;
    }
    if (e.key === 'Escape' && (this.marks.tool !== 'select' || this.marks.selected) && !this.fullState) {
      e.preventDefault();
      e.stopPropagation();
      if (this.marks.tool !== 'select') this.setTool('select');
      else this.marks.select(null);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.marks.selected && !this.fullState) {
      e.preventDefault();
      this.marks.deleteSelected();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this.fullState && this.fullState.t.t === 1) this.closeFull();
      else if (this.focus) this.exitFocus();
      else {
        this.select([]);
        this.host.back();
      }
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected.size && !this.fullState) {
      e.preventDefault();
      this.removeSelection([...this.selected]);
    } else if (mod && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      this.select(this.order.map((n) => n.it.id));
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (this.fullState && this.fullState.t.t === 1) {
        this.fullStep(dx, dy);
      } else if (this.focus) {
        const list = this.order.map((n) => n.it);
        const j = neighborIn(list, list.findIndex((it) => it.id === this.focus!.id), dx, dy);
        if (j >= 0) this.focusOn(this.order[j]);
      } else {
        const c = this.camTarget();
        setCamTarget(this.cam, { x: c.x + (dx * 120) / c.z, y: c.y + (dy * 120) / c.z, z: c.z });
        this.host.kick();
      }
    } else if (e.key === '0' && !mod) {
      this.fitAll();
    } else if ((e.key === '=' || e.key === '+' || e.key === '-') && !this.focus) {
      const c = this.camTarget();
      setCamTarget(this.cam, zoomAround(c, c.z * (e.key === '-' ? 0.8 : 1.25), this.vw / 2, this.vh / 2, this.vw, this.vh));
      this.showZoom();
      this.host.kick();
    } else if (e.key === 'F11' || (e.key === 'Enter' && this.focus)) {
      e.preventDefault();
      if (this.fullState && this.fullState.t.t === 1) this.closeFull();
      else {
        const id = this.focus?.id ?? [...this.selected][0];
        const n = id ? this.nodes.get(id) : undefined;
        if (n) this.openFull(n);
      }
    }
  };

  step(dt: number): boolean {
    if (!this.board && this.op.v === 0) return false;
    this.time += dt * 1000;
    let busy = !stepScalar(this.op, spring.boardOpen, dt);
    const cs = spring.boardCam;
    busy = !stepScalar(this.cam.x, cs, dt, CAM_EPS / this.cam.z.v) || busy;
    busy = !stepScalar(this.cam.y, cs, dt, CAM_EPS / this.cam.z.v) || busy;
    busy = !stepScalar(this.cam.z, cs, dt, 1e-4) || busy;
    const live = this.live;
    live.length = 0;
    for (const n of this.order) {
      let m = false;
      if (n.pending) {
        if (this.time >= n.moveAt) {
          n.x.t = n.pending.x;
          n.y.t = n.pending.y;
          n.w.t = n.pending.w;
          n.pending = null;
        } else m = true;
      }
      if (n.appear.t === 0) {
        if (this.time >= n.appearAt) n.appear.t = 1;
        m = true;
      }
      m = !stepScalar(n.x, n.sp, dt, 0.05) || m;
      m = !stepScalar(n.y, n.sp, dt, 0.05) || m;
      m = !stepScalar(n.w, n.sp, dt, 0.05) || m;
      m = !stepScalar(n.lift, spring.liftScale, dt) || m;
      m = !stepScalar(n.tilt, spring.pickHover, dt, 0.01) || m;
      m = !stepScalar(n.appear, spring.pickTile, dt) || m;
      if (m || n.wasMoving || n.dirty) live.push(n);
      n.wasMoving = m;
      if (m) busy = true;
    }
    if (this.board && (this.rasterPhase === 1 || this.needsReraster(this.cam.z.t) || this.lodPending)) busy = true;
    if (this.fadeApply && this.fade.v < 0.04) {
      const apply = this.fadeApply;
      this.fadeApply = null;
      apply();
      this.fade.t = 1;
    }
    busy = !stepScalar(this.fade, [700, 53], dt) || busy;
    const f = this.fullState;
    if (f) {
      busy = !stepScalar(f.t, spring.magnify, dt) || busy;
      busy = !stepScalar(this.fz, spring.fsZoom, dt, 1e-4) || busy;
      busy = !stepScalar(this.fpx, spring.fsZoom, dt, 0.05) || busy;
      busy = !stepScalar(this.fpy, spring.fsZoom, dt, 0.05) || busy;
      if (f.t.t === 0 && f.t.v === 0) {
        const fn = this.nodes.get(f.id);
        if (fn) {
          fn.dirty = true;
          live.push(fn);
        }
        this.fullState = null;
        this.full.hidden = true;
        this.requestHiRes(this.focus ? this.nodes.get(this.focus.id)?.it ?? null : null);
      }
    }
    if (this.op.t === 0 && this.op.v === 0 && this.board) {
      this.root.hidden = true;
      this.board = null;
      this.marks.setBoard(null);
      for (const n of this.order) n.el.remove();
      this.nodes.clear();
      this.order = [];
    }
    if (performance.now() - this.zoomShownAt < 1400) busy = true;
    return busy;
  }

  private renderNode(n: Node): void {
    const it = n.it;
    n.dirty = false;
    const hidden = !n.shown || (!!this.fullState && this.fullState.id === it.id && this.fullState.t.v > 0.01);
    n.st.set('visibility', hidden ? 'hidden' : '');
    if (!n.shown) return;
    const w = n.w.v, h = w * (it.h / it.w);
    const lw = n.w.t, lh = n.w.t * (it.h / it.w);
    if (Math.abs(lw - n.lw) > 0.5 || Math.abs(lh - n.lh) > 0.5) {
      n.lw = lw;
      n.lh = lh;
      n.st.set('width', `${r3(lw)}px`);
      n.st.set('height', `${r3(lh)}px`);
    }
    const ap = clamp(n.appear.v, 0, 1.2);
    const lift = n.lift.v;
    const s = (w / n.lw) * (1 + 0.03 * lift) * (0.86 + 0.14 * ap);
    const x = n.x.v + w / 2 - n.lw / 2, y = n.y.v + h / 2 - n.lh / 2;
    const rot = reducedMotion.matches ? 0 : n.tilt.v;
    n.st.set('transform', rot ? `translate(${r3(x)}px, ${r3(y)}px) rotate(${r3(rot)}deg) scale(${r3(s)})` : `translate(${r3(x)}px, ${r3(y)}px) scale(${r3(s)})`);
    n.st.set('opacity', ap >= 1 ? '' : String(r3(clamp(ap, 0, 1))));
    const liftOn = lift > 0.01 || n.lift.t > 0;
    if (liftOn !== n.liftOn) {
      n.liftOn = liftOn;
      n.el.classList.toggle('is-lifted', liftOn);
    }
  }

  render(): void {
    if (this.root.hidden) return;
    const vw = this.vw, vh = this.vh;
    const op = clamp(this.op.v, 0, 1);
    const fo = op > 0.999 ? '' : String(r3(op));
    if (fo !== this.fadeOp) {
      this.fadeOp = fo;
      for (const e of this.fadeEls) e.style.opacity = fo;
    }
    const c = this.camNow();
    const z = c.z;
    const zo = z * (0.96 + 0.04 * op);
    const tx = vw / 2 - c.x * zo, ty = vh / 2 - c.y * zo;
    this.world.set('transform', `translate(${r3(tx)}px, ${r3(ty)}px) scale(${r3(zo)})`);
    const now = performance.now();
    const lc = this.lastCam;
    const camMoved = lc.tx !== tx || lc.ty !== ty || lc.z !== zo;
    if (camMoved) {
      this.lodPending = true;
      lc.tx = tx;
      lc.ty = ty;
      lc.z = zo;
      this.camChangedAt = now;
    }
    const bzStep = this.order.length <= BZ_LIVE_MAX ? 0.004 : 0.2;
    if (Math.abs(Math.log(zo / this.bzSet)) > bzStep) this.setBz(zo);
    this.updateRaster(zo, now);
    this.world.set('opacity', this.fade.v >= 0.999 ? '' : String(r3(clamp(this.fade.v, 0, 1))));
    if ((camMoved || this.live.length) && now - this.cullAt > 150) this.cull();
    if (this.lodPending && now - this.camChangedAt >= 160) {
      this.lodPending = false;
      this.cull(true);
    }
    const k = Math.ceil(Math.log(12 / (DOT * zo)) / Math.log(4));
    const fine = DOT * Math.pow(4, k) * zo;
    const fa = clamp((fine - 12) / 10, 0, 1);
    this.dots.set('background-size', `${r3(fine)}px ${r3(fine)}px`);
    this.dots.set('background-position', `${r3(tx - fine / 2)}px ${r3(ty - fine / 2)}px`);
    this.dots.set('opacity', String(r3(fa)));
    const major = fine * 4;
    this.dotsMajor.set('background-size', `${r3(major)}px ${r3(major)}px`);
    this.dotsMajor.set('background-position', `${r3(tx - major / 2)}px ${r3(ty - major / 2)}px`);
    for (const n of this.live) this.renderNode(n);
    for (const n of this.order) if (n.dirty) this.renderNode(n);
    const fn = this.fullState ? this.nodes.get(this.fullState.id) : undefined;
    if (fn) this.renderNode(fn);
    this.renderGuides();
    this.paintToolColors();
    const showZoom = performance.now() - this.zoomShownAt < 1200;
    this.zoomBtn.classList.toggle('is-active', showZoom);
    this.zoomText.text(`${Math.round(z * 100)}%`);
    const f = this.fullState;
    if (f) {
      const n = this.nodes.get(f.id);
      if (n) {
        const ft = clamp(f.t.v, 0, 1.05);
        const from = f.t.t === 1 ? f.rect0 : this.screenRect(n.it);
        if (f.t.t === 0) f.rect0 = from;
        const to = magnifyTargets(n.it.w / n.it.h, vw, vh).full;
        const W = parseFloat(this.fullCanvas.style.width) || to.w;
        const tcx = to.cx + this.fpx.v, tcy = to.cy + this.fpy.v, tw = to.w * this.fz.v;
        const cx = from.cx + (tcx - from.cx) * ft, cy = from.cy + (tcy - from.cy) * ft;
        const cw = from.w + (tw - from.w) * ft;
        const s = cw / W;
        const H = parseFloat(this.fullCanvas.style.height) || to.h;
        this.fullSt.set('transform', `translate(${r3(cx - W / 2)}px, ${r3(cy - H / 2)}px) scale(${r3(s)})`);
        this.fullSt.set('border-radius', `${r3((1 - clamp(ft, 0, 1)) * 6 / Math.max(s, 0.01))}px`);
        this.fullBg.set('opacity', String(r3(clamp(ft, 0, 1))));
      }
    }
  }
}

function setCam(c: { x: Scalar; y: Scalar; z: Scalar }, v: Cam): void {
  c.x.v = c.x.t = v.x;
  c.y.v = c.y.t = v.y;
  c.z.v = c.z.t = v.z;
  c.x.vel = c.y.vel = c.z.vel = 0;
}

function setCamTarget(c: { x: Scalar; y: Scalar; z: Scalar }, v: Cam): void {
  c.x.t = v.x;
  c.y.t = v.y;
  c.z.t = v.z;
}

function jumpCam(c: { x: Scalar; y: Scalar; z: Scalar }, v: Cam): void {
  c.x.v = c.x.t = v.x;
  c.y.v = c.y.t = v.y;
  c.x.vel = c.y.vel = 0;
  c.z.t = v.z;
}
