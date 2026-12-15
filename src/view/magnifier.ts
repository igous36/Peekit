// Magnify and fullscreen layer

import type { Work } from '../data/types';
import { r3, clamp } from '../engine/math';
import { magFrameRadius, magnifierRect, magnifierTransform, magnifyTargets, type Rect } from '../engine/magnify';
import { magDragSpan, stageUnit } from '../engine/gesture';
import { CORNER_K, cornerScale, radius } from '../tokens';
import { el, Styled } from './dom';
import { artKey, fillArt } from './art';

const CORNER = typeof CSS !== 'undefined' && CSS.supports?.('corner-shape', `superellipse(${CORNER_K})`) ? cornerScale(CORNER_K) : 1;
const CARD_RADIUS = parseFloat(radius['radius-art']) * CORNER;
const FRAME_RADIUS = 16 * CORNER;

export interface MagnifierFrame {
  work: Work | null;
  src: string | undefined;
  mag: number;
  fs: number;
  card: Rect;
  frac: number;
  vw: number;
  vh: number;
  animating: boolean;
  view?: { z: number; px: number; py: number };
}

export class Magnifier {
  readonly root: HTMLElement;
  private frame: Styled;
  private shadow: Styled;
  private backdrop: Styled;
  private canvas: HTMLElement;
  private key = '';
  private box = '';
  private shown = false;
  private fullscreenLook: boolean | null = null;

  constructor(private onArtError: (workId: string) => void) {
    this.canvas = el('span', { class: 'art-canvas' });
    const frame = el('div', { class: 'mag-frame' }, [this.canvas]);
    this.frame = new Styled(frame);
    const backdrop = el('div', { class: 'mag-backdrop' });
    this.backdrop = new Styled(backdrop);
    const shadow = el('div', { class: 'mag-shadow' });
    this.shadow = new Styled(shadow);
    this.root = el('div', { class: 'magnifier', 'aria-hidden': 'true' }, [backdrop, shadow, frame]);
  }

  render(f: MagnifierFrame): void {
    const dark = f.work ? clamp(f.fs, 0, 1) : 0;
    this.backdrop.set('visibility', dark > 0.001 ? 'visible' : 'hidden');
    this.backdrop.set('opacity', String(r3(dark)));

    const visible = !!f.work && f.mag > 0.001;
    if (visible !== this.shown) {
      this.shown = visible;
      this.frame.set('visibility', visible ? 'visible' : 'hidden');
    }
    this.shadow.set('visibility', visible && f.fs < 0.999 ? 'visible' : 'hidden');
    if (!visible || !f.work) return;
    const w = f.work;
    const aspect = w.width && w.height ? w.width / w.height : undefined;

    const k = artKey(w, f.src);
    if (k !== this.key) {
      this.key = k;
      fillArt(this.canvas, w, f.src, () => this.onArtError(w.id));
    }

    const full = magnifyTargets(aspect, f.vw, f.vh).full;
    const box = `${r3(full.w)}|${r3(full.h)}|${f.vw}|${f.vh}`;
    if (box !== this.box) {
      this.box = box;
      const st = this.frame.el.style;
      st.width = `${full.w}px`;
      st.height = `${full.h}px`;
      st.left = `${full.cx - full.w / 2}px`;
      st.top = `${full.cy - full.h / 2}px`;
    }

    const fullLook = f.fs > 0.5;
    if (fullLook !== this.fullscreenLook) {
      this.fullscreenLook = fullLook;
      this.frame.el.classList.toggle('is-fullscreen', fullLook);
    }

    const rect = magnifierRect(f.card, aspect, f.vw, f.vh, f.mag, f.fs, f.view);
    const tr = magnifierTransform(rect, full);
    const slide = clamp(f.mag, 0, 1);
    const span = magDragSpan(stageUnit(f.vw, f.vh), f.vw);
    const tx = tr.tx - f.frac * span * slide;
    const opacity = 1 - (1 - clamp(1 - Math.abs(f.frac) * 1.7, 0, 1)) * slide;
    this.frame.set('transform', `translate3d(${r3(tx)}px, ${r3(tr.ty)}px, 0) scale(${r3(tr.s)})`);
    this.frame.set('opacity', String(r3(opacity)));
    const willChange = f.animating || Math.abs(f.frac) > 0.001 ? 'transform, opacity' : 'auto';
    this.frame.set('will-change', willChange);
    const s1 = magnifierRect(f.card, aspect, f.vw, f.vh, 1, 0).w / full.w;
    this.frame.set('border-radius', `${r3(magFrameRadius(f.mag, f.fs, tr.s, CARD_RADIUS, FRAME_RADIUS * s1))}px`);

    const s0 = magnifierRect(f.card, aspect, f.vw, f.vh, 0, 0).w / full.w;
    if (s0 > 0) {
      const w0 = full.w * s0, h0 = full.h * s0;
      this.shadow.set('width', `${r3(w0)}px`);
      this.shadow.set('height', `${r3(h0)}px`);
      this.shadow.set('left', `${r3(full.cx - w0 / 2)}px`);
      this.shadow.set('top', `${r3(full.cy - h0 / 2)}px`);
      this.shadow.set('transform', `translate3d(${r3(tx)}px, ${r3(tr.ty)}px, 0) scale(${r3(tr.s / s0)})`);
      this.shadow.set('opacity', String(r3(opacity * (1 - clamp(f.fs, 0, 1)))));
      this.shadow.set('will-change', willChange);
    }
  }
}
