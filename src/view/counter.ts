// Counter ring in the top left

import { r3 } from '../engine/math';
import { glowFor } from '../engine/palette';
import { t } from '../i18n';
import { el, Styled } from './dom';

export type CounterMode = 'ring' | 'text';

const KEY = 'peekit:counter';
const R = 6.2;
const CIRC = 2 * Math.PI * R;
export const EDGE_OVER = 0.04;
const EDGE_REARM = 0.01;
const BUMP_MS = 520;
const SVG_NS = 'http://www.w3.org/2000/svg';
export const ORBIT_DEG = 30;
export const ORBIT_MAX_STEP = 24;

export function orbitStep(last: number, now: number): number {
  if (!Number.isFinite(last)) return 0;
  return Math.max(-ORBIT_MAX_STEP, Math.min(ORBIT_MAX_STEP, (now - last) * ORBIT_DEG));
}

export function counterProgress(pos: number, n: number): number {
  if (n <= 0) return 0;
  if (n === 1) return 1;
  return Math.min(1, Math.max(0, pos / (n - 1)));
}

export function edgeOvershoot(pos: number, n: number): number {
  if (n <= 0) return 0;
  return pos < 0 ? -pos : pos > n - 1 ? pos - (n - 1) : 0;
}

const pad = (v: number) => String(v).padStart(2, '0');

function readMode(): CounterMode {
  try {
    return localStorage.getItem(KEY) === 'text' ? 'text' : 'ring';
  } catch {
    return 'ring';
  }
}

function circle(cls: string): SVGCircleElement {
  const c = document.createElementNS(SVG_NS, 'circle');
  c.setAttribute('class', cls);
  c.setAttribute('cx', '9');
  c.setAttribute('cy', '9');
  c.setAttribute('r', String(R));
  return c;
}

export class Counter {
  readonly root: HTMLButtonElement;
  private mode: CounterMode = 'ring';
  private btn: Styled<HTMLButtonElement>;
  private label: Styled;
  private bar: Styled;
  private orbit: Styled;
  private colors: readonly string[] = [];
  private flipping = false;
  private angle = 0;
  private lastPos = NaN;
  private armed = true;
  private bumpTimer = 0;

  constructor() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 18 18');
    svg.setAttribute('aria-hidden', 'true');
    const bar = circle('ri-bar');
    bar.setAttribute('stroke-dasharray', r3(CIRC).toString());
    svg.append(circle('ri-track'), bar);
    const orbit = el('span', { class: 'ri-orbit' }, [el('span', { class: 'ri-bloom' }), el('span', { class: 'ri-flow' })]);
    const ring = el('span', { class: 'counter-ring', 'aria-hidden': 'true' }, [orbit, el('span', { class: 'ri-disc' }, [svg])]);
    this.orbit = new Styled(orbit);
    const label = el('span', { class: 'counter-text' });
    this.root = el('button', { type: 'button', class: 'counter' }, [ring, label]);
    this.btn = new Styled(this.root);
    this.label = new Styled(label);
    this.bar = new Styled(bar as unknown as HTMLElement);
    this.root.addEventListener('click', () => this.setMode(this.mode === 'ring' ? 'text' : 'ring', true));
    this.setMode(readMode(), false);
  }

  private setMode(m: CounterMode, save: boolean): void {
    this.mode = m;
    this.root.classList.toggle('is-ring', m === 'ring');
    this.root.classList.toggle('is-text', m === 'text');
    this.root.dataset.i18nTitle = m === 'ring' ? 'counter.toText' : 'counter.toRing';
    this.root.title = t(m === 'ring' ? 'counter.toText' : 'counter.toRing');
    if (save) {
      try {
        localStorage.setItem(KEY, m);
      } catch {
      }
    }
  }

  render(pos: number, cur: number, n: number, flipping = false): void {
    if (flipping !== this.flipping) {
      this.flipping = flipping;
      this.root.classList.toggle('is-fast', flipping);
      this.applyGlow();
    }
    this.btn.set('visibility', n > 0 ? 'visible' : 'hidden');
    this.label.text(`${pad(Math.min(cur + 1, n))} / ${pad(n)}`);
    this.btn.attr('aria-label', t('counter.label', { i: Math.min(cur + 1, n), n }));
    const p = counterProgress(pos, n);
    this.bar.set('stroke-dashoffset', `${r3(CIRC * (1 - p))}`);
    this.bar.set('opacity', p > 0.004 ? '1' : '0');
    const step = orbitStep(this.lastPos, pos);
    this.lastPos = pos;
    if (step) {
      this.angle = (this.angle + step) % 360;
      this.orbit.set('transform', `rotate(${r3(this.angle)}deg)`);
    }
    const over = edgeOvershoot(pos, n);
    if (over > EDGE_OVER && this.armed) {
      this.armed = false;
      this.bump();
    } else if (over < EDGE_REARM) {
      this.armed = true;
    }
  }

  setPalette(colors: readonly string[]): void {
    if (!colors.length) return;
    this.colors = colors;
    for (let i = 0; i < 3; i++) this.btn.set(`--ri-c${i + 1}`, colors[i % colors.length]);
    this.applyGlow();
  }

  private applyGlow(): void {
    this.btn.set('--ri-glow', glowFor(this.colors, this.flipping).toFixed(3));
  }

  bump(): void {
    const r = this.root;
    r.classList.remove('is-bump');
    void r.offsetWidth;
    r.classList.add('is-bump');
    window.clearTimeout(this.bumpTimer);
    this.bumpTimer = window.setTimeout(() => r.classList.remove('is-bump'), BUMP_MS);
  }
}
