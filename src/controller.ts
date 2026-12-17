// Motion controller: spring loop, input and navigation

import type { Motion } from './engine/motion';
import { stepMotion, type Axis, type Spring } from './engine/springs';
import {
  AXIS_LOCK_PX, CLICK_GUARD_MS, cameraLevel, dragLevel, dragPosition, levelTargets, lockAxis, magDragSpan, pushSample,
  releaseLevel, releasePosition, stageUnit, type CameraLevel, fsPull, fsPreview, FS_PULL_ENTER,
  type Sample, boardPull, BOARD_PULL_ENTER,
} from './engine/gesture';
import {
  FIT, RUBBER_RESET_MS, ZOOM_PER_PX, feedWheelGate, landWheelGate, maxZoom, newWheelGate, panBy, resetWheelGate,
  rubberZoom, swallowAfterExit, wheelPx, zoomAt, type FsView, type FsWheelGate,
} from './engine/fszoom';
import {
  cameraStep, DETENT_NUDGE, DETENT_RELEASE_MS, feedDetent, isWheelNotch, keyAction, landDetent, newDetent, WheelAccumulator,
  wheelLanding, flipAction,
  type CameraDetent, type CameraTargets, type NavAction,
} from './engine/discrete';
import { clamp } from './engine/math';
import {
  PAD_EXIT_PX, PAD_X_GAIN, PAD_Y_GAIN, PINCH_SCALE, PadGesture, padRelease, WheelSense,
} from './engine/trackpad';
import { spring } from './tokens';
import { prefs, wheelCanToggleFullscreen } from './prefs';

export const LONG_PRESS_MS = 350;
export const DOUBLE_CLICK_WAIT_MS = 320;

export interface UiFlags {
  touched: boolean;
  axis: Axis | null;
}

export interface ControllerHost {
  readonly ui: UiFlags;
  workCount(): number;
  render(): void;
  setFullscreen(on: boolean): void;
  fsBase(): { w: number; h: number; naturalW?: number; dpr: number };
  zoomActivity(): void;
  edgeBump(): void;
  stepExtra?(dt: number): boolean;
  lift?(pointerId: number, x: number, y: number): boolean;
  blockKeys?(): boolean;
  boardsGesture?(): void;
}

interface DragState {
  id: number;
  pad: boolean;
  base: number;
  x0: number;
  y0: number;
  p0: number;
  l0: number;
  from: CameraLevel;
  pull?: number;
  axis: Axis | null;
  el: HTMLElement | null;
  samples: Sample[];
  peeked: boolean;
  exitMag: boolean;
  mag: boolean;
  pan: { px0: number; py0: number; moving: boolean } | null;
  lx: number;
  ly: number;
}

export type Feel = 'soft' | 'standard' | 'snappy';
const FEELS: Record<Feel, Spring> = {
  soft: spring.settleSoft,
  standard: spring.settleStandard,
  snappy: spring.settleSnappy,
};

export class Controller {
  feel: Feel = 'standard';

  private drag: DragState | null = null;
  private scrubbing = false;
  private navMove = false;
  private dragEndAt = 0;
  private raf = 0;
  private last = 0;
  private vw = window.innerWidth;
  private vh = window.innerHeight;
  private reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  private wheel = new WheelAccumulator();
  private sense = new WheelSense();
  private pad = new PadGesture();
  private padMode: 'nav' | 'pan' | 'zoom' = 'nav';
  private padTimer = 0;
  private pressTimer = 0;
  private restoreTimer = 0;

  constructor(private host: ControllerHost, readonly m: Motion) {
    window.addEventListener('resize', () => {
      this.vw = window.innerWidth;
      this.vh = window.innerHeight;
      this.kick();
    });
    this.reducedQuery.addEventListener('change', () => this.kick());
  }

  get reduced(): boolean {
    return this.reducedQuery.matches;
  }

  get running(): boolean {
    return this.raf !== 0;
  }

  get magnified(): boolean {
    return this.m.magT > 0.5;
  }

  get fullscreen(): boolean {
    return this.m.fsT > 0.5;
  }

  get inSeries(): boolean {
    return this.m.zoomT > 0.5 && this.m.magT < 0.5;
  }

  attach(root: HTMLElement, stage: HTMLElement): void {
    stage.addEventListener('pointerdown', this.onDown);
    stage.addEventListener('wheel', this.onWheel, { passive: true });
    stage.addEventListener('keydown', this.onKey);
    stage.addEventListener('click', this.onClick);
    stage.addEventListener('dblclick', this.onDblClick);
    root.addEventListener('pointermove', this.onMove);
    root.addEventListener('pointerup', this.onUp);
    root.addEventListener('pointercancel', this.onUp);
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || isTyping(e.target) || this.host.blockKeys?.()) return;
      if (e.key === 'F11' || (e.key === 'Escape' && this.fullscreen)) {
        e.preventDefault();
        this.apply(keyAction(e.key)!);
      }
    });
  }

  kick(): void {
    if (!this.raf) this.raf = requestAnimationFrame(this.step);
  }

  private step = (now: number): void => {
    this.raf = 0;
    const dt = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    const reduced = this.reduced;
    const busy = this.host.stepExtra?.(dt) ?? false;
    const r = stepMotion(this.m, dt, {
      axis: this.drag ? this.drag.axis : this.scrubbing ? 'x' : null,
      dragging: this.drag !== null || this.scrubbing,
      feel: reduced ? spring.reducedMotion : FEELS[this.feel],
      navMove: this.navMove,
      avoidGlass: !reduced && !this.magnified,
      magSpring: reduced ? spring.reducedMotion : spring.magnify,
    });
    this.navMove = r.navMove;
    this.host.render();
    if (r.settled && !busy) {
      this.last = 0;
      return;
    }
    this.raf = requestAnimationFrame(this.step);
  };

  private touch(): void {
    this.host.ui.touched = true;
  }

  private targets(): CameraTargets {
    return { zoomT: this.m.zoomT, magT: this.m.magT, fsT: this.m.fsT };
  }

  setCamera(t: CameraTargets): void {
    const wasFull = this.fullscreen;
    window.clearTimeout(this.restoreTimer);
    this.m.zoomT = t.zoomT;
    this.m.magT = t.magT;
    this.m.fsT = t.fsT;
    if (wasFull !== t.fsT > 0.5) {
      this.resetFsView();
      this.host.setFullscreen(t.fsT > 0.5);
    }
    this.touch();
    this.kick();
  }

  private gate: FsWheelGate = newWheelGate();
  private fsUnderTimer = 0;
  private wheelSwallowAt = 0;
  private lastWheelAt = 0;
  private detent: CameraDetent = newDetent();
  private nudgeTimer = 0;

  private setFsView(v: FsView): void {
    this.m.fzT = v.z;
    this.m.fpxT = v.px;
    this.m.fpyT = v.py;
  }

  resetFsView(): void {
    const m = this.m;
    m.fz = m.fzT = 1;
    m.fpx = m.fpxT = 0;
    m.fpy = m.fpyT = 0;
    m.fzV = m.fpxV = m.fpyV = 0;
    resetWheelGate(this.gate);
    window.clearTimeout(this.fsUnderTimer);
  }

  get fsZoomed(): boolean {
    return this.fullscreen && this.m.fzT > 1.01;
  }

  private fsWheel(dy: number, sx: number, sy: number, now: number): void {
    const m = this.m;
    const b = this.host.fsBase();
    const view: FsView = { z: m.fzT, px: m.fpxT, py: m.fpyT };
    window.clearTimeout(this.fsUnderTimer);
    this.touch();
    let act = feedWheelGate(this.gate, dy, now, view.z);
    if (act === 'exit' && !wheelCanToggleFullscreen(prefs())) act = 'rubber';
    if (act === 'exit') {
      this.wheelSwallowAt = now;
      this.wheel.reset();
      this.magnify(false);
      return;
    }
    if (act === 'zoom') {
      const zMax = maxZoom(b.w, b.naturalW, b.dpr);
      const next = zoomAt(view, Math.exp(-dy * ZOOM_PER_PX), sx, sy, b.w, b.h, this.vw, this.vh, zMax);
      if (dy > 0 && view.z > 1.0001 && next.z <= 1.0001) landWheelGate(this.gate, now);
      this.setFsView(next);
    } else {
      this.setFsView({ z: rubberZoom(this.gate.under), px: 0, py: 0 });
    }
    this.host.zoomActivity();
    this.fsUnderTimer = window.setTimeout(() => {
      resetWheelGate(this.gate);
      if (this.m.fzT < 1) {
        this.setFsView(FIT);
        this.kick();
      }
    }, RUBBER_RESET_MS);
  }

  magnify(on: boolean): void {
    this.setCamera(on ? { zoomT: 0, magT: 1, fsT: this.m.fsT } : { zoomT: 0, magT: 0, fsT: 0 });
  }

  toggleFullscreen = (): void => {
    this.setCamera(this.fullscreen ? { zoomT: 0, magT: 0, fsT: 0 } : { zoomT: 0, magT: 1, fsT: 1 });
  };

  private onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    window.clearTimeout(this.padTimer);
    this.pad.end();
    this.padCancel();
    const d = this.dragStart(e.pointerId, e.clientX, e.clientY, e.currentTarget as HTMLElement);
    window.clearTimeout(this.pressTimer);
    if (!this.magnified) {
      this.pressTimer = window.setTimeout(() => {
        if (this.drag !== d || d.axis) return;
        if (this.host.lift?.(d.id, d.lx, d.ly)) {
          this.drag = null;
          this.dragEndAt = performance.now();
          this.m.posT = clamp(Math.round(this.m.pos), 0, Math.max(0, this.host.workCount() - 1));
          this.touch();
          this.kick();
          return;
        }
        d.peeked = true;
        this.magnify(true);
      }, LONG_PRESS_MS);
    }
    this.kick();
  };

  private dragStart(id: number, x: number, y: number, el: HTMLElement | null): DragState {
    const m = this.m;
    const base = this.targetIndex();
    const from: CameraLevel = this.magnified ? -1 : m.zoomT > 0.5 ? 1 : 0;
    m.posT = m.pos;
    m.zoomT = m.zoom;
    this.navMove = false;
    const l0 = cameraLevel(m.zoom, m.mag);
    const d: DragState = {
      id,
      pad: el === null,
      base,
      x0: x,
      y0: y,
      p0: m.pos,
      l0,
      from,
      axis: null,
      el,
      samples: [{ t: performance.now(), p: m.pos, z: l0 }],
      peeked: false,
      exitMag: false,
      mag: this.magnified,
      pan: el && this.fsZoomed ? { px0: m.fpxT, py0: m.fpyT, moving: false } : null,
      lx: x,
      ly: y,
    };
    this.drag = d;
    return d;
  }

  private onMove = (e: PointerEvent): void => {
    const m = this.m;
    const u = stageUnit(this.vw, this.vh);
    m.oxT = (e.clientX - this.vw / 2) / u;
    m.oyT = (e.clientY - this.vh / 2) / u;
    if (!m.hp) {
      m.hp = 1;
      m.ox = m.oxT;
      m.oy = m.oyT;
    }
    const d = this.drag;
    if (d && d.id === e.pointerId) {
      d.lx = e.clientX;
      d.ly = e.clientY;
    }
    if (d && d.id === e.pointerId && d.pan) {
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      if (!d.pan.moving) {
        if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return;
        d.pan.moving = true;
        try {
          d.el?.setPointerCapture(e.pointerId);
        } catch {
        }
        this.host.ui.axis = 'x';
      }
      const b = this.host.fsBase();
      const v = panBy({ z: m.fzT, px: d.pan.px0, py: d.pan.py0 }, dx, dy, b.w, b.h, this.vw, this.vh);
      m.fpx = m.fpxT = v.px;
      m.fpy = m.fpyT = v.py;
      m.fpxV = m.fpyV = 0;
      this.kick();
      return;
    }
    if (d && d.id === e.pointerId) {
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      if (!d.axis) {
        if (d.peeked) return;
        const axis = lockAxis(dx, dy);
        if (!axis) {
          this.kick();
          return;
        }
        window.clearTimeout(this.pressTimer);
        try {
          d.el?.setPointerCapture(e.pointerId);
        } catch {
        }
        this.dragLock(d, axis);
      }
      this.dragMove(d, dx, dy);
    }
    this.kick();
  };

  private dragLock(d: DragState, axis: Axis): void {
    d.axis = axis;
    this.host.ui.axis = axis;
    this.touch();
    if (axis === 'y' && this.fullscreen) {
      d.exitMag = true;
      this.magnify(false);
    }
  }

  private dragMove(d: DragState, dx: number, dy: number): void {
    const m = this.m;
    const u = stageUnit(this.vw, this.vh);
    if (d.axis === 'x') {
      const span = d.mag ? magDragSpan(u, this.vw) : undefined;
      m.posT = dragPosition(d.p0, dx, u, m.zoom, this.host.workCount(), span);
    } else if (!d.exitMag) {
      const t = levelTargets(dragLevel(d.l0, dy, this.vh));
      m.zoomT = t.zoomT;
      m.magT = t.magT;
      if (d.from === -1) {
        d.pull = fsPull(d.l0, dy, this.vh);
        m.fsT = fsPreview(d.pull);
      }
    }
    pushSample(d.samples, { t: performance.now(), p: m.posT, z: cameraLevel(m.zoomT, m.magT) });
  }

  private onUp = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    window.clearTimeout(this.pressTimer);
    this.dragEnd(d);
  };

  private dragEnd(d: DragState): void {
    this.drag = null;
    const m = this.m, n = this.host.workCount();
    if (d.pan) {
      if (d.pan.moving) {
        this.dragEndAt = performance.now();
        this.host.ui.axis = null;
      }
      this.kick();
      return;
    }
    if (d.axis === 'x') {
      m.posT = d.pad
        ? padRelease(d.samples, m.posT, n, -d.lx / PAD_X_GAIN, d.base, d.mag)
        : releasePosition(d.samples, m.posT, n, d.mag ? Math.round(d.p0) : undefined);
      this.dragEndAt = performance.now();
    } else if (d.axis === 'y') {
      if (!d.exitMag) {
        if (d.from === -1 && (d.pull ?? 0) >= FS_PULL_ENTER) {
          this.setCamera({ zoomT: 0, magT: 1, fsT: 1 });
        } else if (d.from === 1 && this.host.boardsGesture && boardPull(d.l0, d.ly - d.y0, this.vh) >= BOARD_PULL_ENTER) {
          this.setCamera({ zoomT: 1, magT: 0, fsT: 0 });
          this.host.boardsGesture();
        } else {
          const to = releaseLevel(d.samples, cameraLevel(m.zoomT, m.magT), d.from);
          this.setCamera({ zoomT: to === 1 ? 1 : 0, magT: to === -1 ? 1 : 0, fsT: 0 });
        }
      }
      this.dragEndAt = performance.now();
    } else {
      m.posT = clamp(Math.round(m.pos), 0, n - 1);
      m.zoomT = m.zoomT > 0.5 ? 1 : 0;
      if (d.peeked) this.dragEndAt = performance.now();
    }
    if (d.axis) this.host.ui.axis = null;
    this.kick();
  }

  private onClick = (): void => {
    if (performance.now() - this.dragEndAt < CLICK_GUARD_MS) return;
    if (!this.magnified || this.fullscreen) return;
    window.clearTimeout(this.restoreTimer);
    this.restoreTimer = window.setTimeout(() => this.magnify(false), DOUBLE_CLICK_WAIT_MS);
  };

  private onDblClick = (): void => {
    window.clearTimeout(this.restoreTimer);
    this.toggleFullscreen();
  };

  suppressClick(): void {
    this.dragEndAt = performance.now();
  }

  scrubStart(): void {
    this.scrubbing = true;
    this.navMove = false;
    this.touch();
    this.kick();
  }

  scrubTo(p: number): void {
    this.m.posT = clamp(p, 0, Math.max(0, this.host.workCount() - 1));
    this.kick();
  }

  scrubEnd(): void {
    if (!this.scrubbing) return;
    this.scrubbing = false;
    this.m.posT = this.targetIndex();
    this.dragEndAt = performance.now();
    this.kick();
  }

  private onWheel = (e: WheelEvent): void => {
    const now = performance.now();
    const last = this.lastWheelAt;
    this.lastWheelAt = now;
    const after = swallowAfterExit(this.wheelSwallowAt, last, now);
    this.wheelSwallowAt = after.exitedAt;
    const src = this.sense.kind(e as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number }, now);
    if (after.swallow) {
      if (src !== 'mouse') this.padHold();
      return;
    }
    if (src !== 'mouse') {
      this.padWheel(e, src === 'pinch', now);
      this.kick();
      return;
    }
    if (this.fullscreen && e.deltaY !== 0 && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
      this.fsWheel(wheelPx(e.deltaY, e.deltaMode, this.vh), e.clientX, e.clientY, now);
      this.kick();
      return;
    }
    const notch = e.deltaX === 0 && isWheelNotch(e.deltaMode, (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY);
    const p = prefs();
    const vertical = e.deltaY !== 0 && Math.abs(e.deltaY) >= Math.abs(e.deltaX);
    if (!p.wheelFlip && vertical && feedDetent(this.detent, e.deltaY, now, notch)) {
      this.wheel.reset();
      this.nudgeDetent(Math.sign(e.deltaY));
      this.kick();
      return;
    }
    const a = this.wheel.feed(e.deltaX, e.deltaY, now, notch);
    if (a && p.wheelFlip) {
      this.apply(flipAction(a));
    } else if (a && a.kind === 'in' && this.magnified && !wheelCanToggleFullscreen(p)) {
    } else if (a && a.kind === 'out' && this.inSeries && this.host.boardsGesture) {
      this.wheelSwallowAt = now;
      this.wheel.reset();
      this.host.boardsGesture();
    } else if (a) {
      const from = this.targets();
      this.apply(a);
      if (a.kind === 'in' || a.kind === 'out') {
        const land = wheelLanding(from, this.targets(), a.kind);
        if (land === 'detent') {
          landDetent(this.detent, a.kind === 'out' ? 1 : -1, now);
        } else if (land === 'swallow') {
          this.wheelSwallowAt = now;
          this.wheel.reset();
        }
      }
    }
    this.kick();
  };

  private padHold(): void {
    window.clearTimeout(this.padTimer);
    this.padTimer = window.setTimeout(this.padEnd, this.pad.gap);
  }

  private padWheel(e: WheelEvent, pinch: boolean, now: number): void {
    const m = this.m;
    const dx = pinch ? 0 : wheelPx(e.deltaX, e.deltaMode, this.vw);
    const dy = wheelPx(e.deltaY, e.deltaMode, this.vh) * (pinch ? PINCH_SCALE : 1);
    const g = this.pad;
    if (!pinch && dx === 0 && dy === 0) {
      if (g.lift(e.timeStamp)) this.padRelease();
      this.padHold();
      return;
    }
    if (g.feed(dx, dy, e.timeStamp, pinch)) {
      this.padRelease();
      this.padMode = pinch && this.fullscreen ? 'zoom' : !pinch && this.fsZoomed ? 'pan' : 'nav';
    }
    this.padHold();
    this.touch();
    if (this.drag && !this.drag.pad) return;
    if (this.padMode === 'zoom') {
      if (this.fullscreen) this.fsWheel(dy, e.clientX, e.clientY, now);
      return;
    }
    if (this.padMode === 'pan') {
      if (!this.fsZoomed) return;
      const b = this.host.fsBase();
      const v = panBy({ z: m.fzT, px: m.fpxT, py: m.fpyT }, -dx, -dy, b.w, b.h, this.vw, this.vh);
      m.fpx = m.fpxT = v.px;
      m.fpy = m.fpyT = v.py;
      m.fpxV = m.fpyV = 0;
      return;
    }
    const flipY = prefs().wheelFlip && !this.fullscreen;
    if (!pinch && (this.drag || g.axis === 'x' || !flipY)) {
      this.padDrag(g);
      return;
    }
    const a = g.level();
    if (!a) return;
    const p = prefs();
    if (p.wheelFlip && !pinch && !this.fullscreen) {
      this.apply(flipAction({ kind: a }));
    } else if (a === 'in' && this.magnified && !wheelCanToggleFullscreen(p)) {
    } else if (a === 'out' && this.fullscreen && !wheelCanToggleFullscreen(p)) {
    } else {
      this.apply({ kind: a });
    }
  }

  private padDrag(g: PadGesture): void {
    if (g.lifted || !g.axis) return;
    let d = this.drag;
    if (!d) {
      if (g.axis === 'y' && this.fullscreen && Math.abs(g.ay) < PAD_EXIT_PX) return;
      d = this.dragStart(-1, 0, 0, null);
      this.dragLock(d, g.axis);
    }
    d.lx = -g.ax * PAD_X_GAIN;
    d.ly = -g.ay * PAD_Y_GAIN;
    this.dragMove(d, d.lx, d.ly);
  }

  private padRelease(): void {
    const d = this.drag;
    if (!d?.pad) return;
    pushSample(d.samples, { t: performance.now(), p: this.m.posT, z: cameraLevel(this.m.zoomT, this.m.magT) });
    this.dragEnd(d);
  }

  private padCancel(): void {
    const d = this.drag;
    if (!d?.pad) return;
    this.drag = null;
    this.host.ui.axis = null;
    this.m.posT = d.base;
    if (d.axis === 'y' && !d.exitMag) {
      this.setCamera({ zoomT: d.from === 1 ? 1 : 0, magT: d.from === -1 ? 1 : 0, fsT: 0 });
    }
  }

  private padEnd = (): void => {
    this.padRelease();
    this.pad.end();
  };

  private nudgeDetent(dir: number): void {
    const m = this.m;
    if (m.magT > 0.5 && m.fsT < 0.5) {
      if (dir < 0) m.fsT = DETENT_NUDGE;
    } else if (dir > 0) {
      m.zoomT = DETENT_NUDGE;
    } else {
      m.magT = DETENT_NUDGE;
    }
    this.touch();
    window.clearTimeout(this.nudgeTimer);
    this.nudgeTimer = window.setTimeout(() => {
      if (m.zoomT === DETENT_NUDGE) m.zoomT = 0;
      if (m.magT === DETENT_NUDGE) m.magT = 0;
      if (m.fsT === DETENT_NUDGE) m.fsT = 0;
      this.kick();
    }, DETENT_RELEASE_MS);
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const a = keyAction(e.key);
    if (!a) return;
    e.preventDefault();
    this.apply(a);
  };

  private apply(a: NavAction): void {
    const m = this.m, n = this.host.workCount();
    if (a.kind === 'step') {
      const from = Math.round(m.posT);
      m.posT = clamp(from + a.delta, 0, n - 1);
      if (n > 0 && m.posT === from) this.host.edgeBump();
      this.navMove = true;
      this.touch();
      this.kick();
    } else if (a.kind === 'fullscreen') {
      this.toggleFullscreen();
    } else if (a.kind === 'out' && this.inSeries && this.host.boardsGesture) {
      this.host.boardsGesture();
    } else {
      this.setCamera(cameraStep(this.targets(), a.kind));
    }
  }

  snapTo(i: number): void {
    const m = this.m;
    const wasFull = this.fullscreen;
    m.pos = m.posT = clamp(i, 0, Math.max(0, this.host.workCount() - 1));
    m.zoom = m.zoomT = 0;
    m.mag = m.magT = 0;
    m.fs = m.fsT = 0;
    m.posV = m.zoomV = m.magV = m.fsV = 0;
    if (wasFull) {
      this.resetFsView();
      this.host.setFullscreen(false);
    }
    this.touch();
    this.kick();
  }

  go = (i: number, fromThumb = false): boolean => {
    if (performance.now() - this.dragEndAt < CLICK_GUARD_MS) return false;
    this.m.posT = clamp(i, 0, Math.max(0, this.host.workCount() - 1));
    this.navMove = true;
    if (fromThumb) this.m.zoomT = 0;
    this.touch();
    this.kick();
    return true;
  };

  prev = (): void => {
    const i = Math.round(this.m.posT);
    if (i <= 0) this.host.edgeBump();
    this.go(Math.max(0, i - 1));
  };

  next = (): void => {
    const i = Math.round(this.m.posT), n = this.host.workCount();
    if (i >= n - 1) this.host.edgeBump();
    this.go(Math.min(n - 1, i + 1));
  };

  targetIndex(): number {
    return clamp(Math.round(this.m.posT), 0, this.host.workCount() - 1);
  }
}

function isTyping(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
}
