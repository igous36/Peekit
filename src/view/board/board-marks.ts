// Mood board marks layer

import { t } from '../../i18n';
import { el, ICON_TRASH, ICON_PENCIL } from '../dom';
import type { CtxItem } from '../context-menu';
import type { Board } from '../../data/boards';
import {
  ERASER_SIZES, MARK_COLORS, PEN_SIZES, arrowHead, eraseRegion, inkPath, markInkCss, moveMark, newMarkId, thinPoints,
  type BoardMark, type EraseMark, type InkMark, type LineMark, type MarkTool, type NoteMark, type PaintMark, type SwatchMark,
} from '../../engine/marks';
import { SnapshotHistory } from '../../engine/history';
import { r3 } from '../../engine/math';

const NS = 'http://www.w3.org/2000/svg';
const NOTE_W = 220, NOTE_H = 150, NOTE_FONT = 15;
const MIN_LINE_PX = 8;

export interface MarkHost {
  zoom(): number;
  toWorld(sx: number, sy: number): { x: number; y: number };
  changed(): void;
  toast(msg: string, action?: { label: string; run: () => void }): void;
  contextMenu(items: CtxItem[], x: number, y: number, label: string): void;
  clearPhotoSelection(): void;
  toolDone(): void;
  historyChanged(): void;
}

interface MarkNode {
  mark: NoteMark | SwatchMark;
  el: HTMLElement;
  text?: HTMLTextAreaElement;
}

interface PaintEls {
  path: SVGPathElement;
  head?: SVGPathElement;
}

type Gesture =
  | { kind: 'create-line'; id: number; mark: LineMark }
  | { kind: 'create-stroke'; id: number; mark: InkMark | EraseMark; raw: number[] }
  | { kind: 'move'; id: number; x0: number; y0: number; node: MarkNode; last: { x: number; y: number }; moved: boolean }
  | { kind: 'resize'; id: number; node: MarkNode; x0: number; y0: number; w0: number; h0: number };

let maskSeq = 0;

function strokeD(m: PaintMark): { d: string; head?: string } {
  if (m.kind === 'line') {
    const d = `M${r3(m.x1)} ${r3(m.y1)}L${r3(m.x2)} ${r3(m.y2)}`;
    if (!m.arrow) return { d };
    const [ax, ay, tx, ty, bx, by] = arrowHead(m);
    return { d, head: `M${r3(ax)} ${r3(ay)}L${r3(tx)} ${r3(ty)}L${r3(bx)} ${r3(by)}` };
  }
  return { d: inkPath(m.pts) };
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export function buildPaint(svg: SVGSVGElement, marks: readonly BoardMark[]): Map<string, PaintEls> {
  svg.replaceChildren();
  const defs = svgEl('defs', {});
  svg.append(defs);
  const out = new Map<string, PaintEls>();
  let group = svgEl('g', {});
  marks.forEach((m, i) => {
    if (m.kind === 'note' || m.kind === 'swatch') return;
    const sd = strokeD(m);
    if (m.kind === 'erase') {
      const region = eraseRegion(marks, i);
      const path = svgEl('path', {
        d: sd.d, fill: 'none', stroke: '#000', 'stroke-width': r3(m.width), 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      });
      out.set(m.id, { path });
      if (!region) return;
      const id = `peekit-erase-${++maskSeq}`;
      const box = { x: r3(region.x - 1), y: r3(region.y - 1), width: r3(region.w + 2), height: r3(region.h + 2) };
      const mask = svgEl('mask', { id, maskUnits: 'userSpaceOnUse', ...box });
      mask.append(svgEl('rect', { ...box, fill: '#fff' }), path);
      defs.append(mask);
      const wrap = svgEl('g', { mask: `url(#${id})` });
      wrap.append(group);
      group = svgEl('g', {});
      group.append(wrap);
      return;
    }
    const color = markInkCss(m.color);
    const attrs = { class: 'board-ink-path', 'stroke-width': r3(m.width) };
    const path = svgEl('path', { ...attrs, d: sd.d });
    path.style.stroke = color;
    group.append(path);
    let head: SVGPathElement | undefined;
    if (m.kind === 'line') {
      head = svgEl('path', { ...attrs, d: sd.head ?? '' });
      head.style.stroke = color;
      group.append(head);
    }
    out.set(m.id, { path, head });
  });
  svg.append(group);
  return out;
}

export class MarkLayer {
  readonly el: HTMLElement;
  private svg: SVGSVGElement;
  private board: Board | null = null;
  private nodes = new Map<string, MarkNode>();
  private paint = new Map<string, PaintEls>();
  tool: MarkTool = 'select';
  color = 0;
  penSize = 1;
  eraserSize = 1;
  selected: string | null = null;
  private gesture: Gesture | null = null;
  private editing: string | null = null;
  private history = new SnapshotHistory<BoardMark[]>([]);

  constructor(private host: MarkHost) {
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('class', 'board-ink');
    this.svg.setAttribute('width', '1');
    this.svg.setAttribute('height', '1');
    this.el = el('div', { class: 'board-marks' }, [this.svg as unknown as HTMLElement]);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
  }

  private get marks(): BoardMark[] {
    const b = this.board;
    if (!b) return [];
    b.marks ??= [];
    return b.marks;
  }

  setBoard(b: Board | null): void {
    this.board = b;
    this.selected = null;
    this.editing = null;
    this.gesture = null;
    this.history.reset(b?.marks ?? []);
    this.rebuild();
    this.host.historyChanged();
  }

  get busy(): boolean {
    return !!this.gesture || !!this.editing;
  }

  private commit(): void {
    this.history.commit(this.marks);
    this.host.changed();
    this.host.historyChanged();
  }

  get canUndo(): boolean {
    return this.history.canUndo;
  }

  get canRedo(): boolean {
    return this.history.canRedo;
  }

  undo(): boolean {
    return this.restore(() => this.history.undo());
  }

  redo(): boolean {
    return this.restore(() => this.history.redo());
  }

  private restore(step: () => BoardMark[] | null): boolean {
    if (!this.board || this.gesture) return false;
    if (this.editing) this.nodes.get(this.editing)?.text?.blur();
    const state = step();
    if (!state) return false;
    this.board.marks = state;
    this.selected = null;
    this.rebuild();
    this.host.changed();
    this.host.historyChanged();
    return true;
  }

  private rebuild(): void {
    for (const n of this.nodes.values()) n.el.remove();
    this.nodes.clear();
    for (const m of this.marks) if (m.kind === 'note' || m.kind === 'swatch') this.addNode(m);
    this.rebuildPaint();
    this.paintSelection();
  }

  private rebuildPaint(): void {
    this.paint = buildPaint(this.svg, this.marks);
  }

  private addNode(m: NoteMark | SwatchMark): MarkNode {
    const n: MarkNode = m.kind === 'note' ? this.noteNode(m) : this.swatchNode(m);
    this.nodes.set(m.id, n);
    this.update(n);
    return n;
  }

  private noteNode(m: NoteMark): MarkNode {
    const text = el('textarea', { class: 'board-note-text', readonly: true, spellcheck: 'false', 'aria-label': t('marks.note') });
    text.value = m.text;
    const grip = el('span', { class: 'board-note-grip', 'aria-hidden': 'true' });
    const node = el('div', { class: 'board-note' }, [text, grip]);
    this.el.append(node);
    const n: MarkNode = { mark: m, el: node, text };
    node.addEventListener('pointerdown', (e) => this.onMarkDown(e, n));
    node.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.editNote(n);
    });
    node.addEventListener('contextmenu', (e) => this.onMarkMenu(e, n));
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.tool !== 'select') return;
      e.stopPropagation();
      e.preventDefault();
      this.select(m.id);
      this.gesture = { kind: 'resize', id: e.pointerId, node: n, x0: e.clientX, y0: e.clientY, w0: m.w, h0: m.h };
    });
    text.addEventListener('blur', () => this.endEdit(n));
    text.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        text.blur();
      }
    });
    return n;
  }

  private swatchNode(m: SwatchMark): MarkNode {
    const chips = m.colors.map((hex) => {
      const chip = el('button', { type: 'button', class: 'board-chip', title: t('marks.copyHex', { hex }), 'aria-label': t('marks.copyHex', { hex }) }, [
        el('span', { class: 'board-chip-fill' }),
        el('span', { class: 'board-chip-hex' }, [hex]),
      ]);
      (chip.firstElementChild as HTMLElement).style.background = hex;
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(hex).then(() => this.host.toast(t('marks.copied', { hex })), () => {});
      });
      return chip;
    });
    const node = el('div', { class: 'board-swatch' }, chips);
    this.el.append(node);
    const n: MarkNode = { mark: m, el: node };
    node.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.board-chip') && this.selected === m.id) {
        e.stopPropagation();
        return;
      }
      this.onMarkDown(e, n);
    });
    node.addEventListener('contextmenu', (e) => this.onMarkMenu(e, n));
    return n;
  }

  private update(n: MarkNode): void {
    const m = n.mark;
    const s = n.el.style;
    s.left = `${r3(m.x)}px`;
    s.top = `${r3(m.y)}px`;
    s.width = `${r3(m.w)}px`;
    s.height = `${r3(m.h)}px`;
    if (m.kind === 'note') {
      s.background = MARK_COLORS[m.color].note;
      if (n.text) n.text.style.fontSize = `${r3(m.size)}px`;
    } else {
      s.setProperty('--sw', `${r3(m.w)}px`);
    }
  }

  private updateStroke(m: PaintMark): void {
    const e = this.paint.get(m.id);
    if (!e) return;
    const sd = strokeD(m);
    e.path.setAttribute('d', sd.d);
    if (e.head) e.head.setAttribute('d', sd.head ?? '');
  }

  select(id: string | null): void {
    if (this.editing && this.editing !== id) {
      const e = this.nodes.get(this.editing);
      e?.text?.blur();
    }
    this.selected = id && this.nodes.has(id) ? id : null;
    if (this.selected) this.host.clearPhotoSelection();
    this.paintSelection();
  }

  private paintSelection(): void {
    for (const [id, n] of this.nodes) n.el.classList.toggle('is-selected', id === this.selected);
  }

  selectedColor(): number | null {
    const m = this.selected ? this.nodes.get(this.selected)?.mark : undefined;
    return m?.kind === 'note' ? m.color : null;
  }

  setColor(c: number): void {
    this.color = c;
    const n = this.selected ? this.nodes.get(this.selected) : undefined;
    if (n && n.mark.kind === 'note') {
      n.mark.color = c;
      this.update(n);
      this.commit();
    }
  }

  deleteSelected(): void {
    const id = this.selected;
    if (!id) return;
    const i = this.marks.findIndex((m) => m.id === id);
    if (i < 0) return;
    const [m] = this.marks.splice(i, 1);
    this.nodes.get(id)?.el.remove();
    this.nodes.delete(id);
    this.selected = null;
    this.paintSelection();
    this.commit();
    this.host.toast(t('marks.deleted'), {
      label: t('toast.undo'),
      run: () => {
        if (!this.board || (m.kind !== 'note' && m.kind !== 'swatch')) return;
        this.marks.splice(Math.min(i, this.marks.length), 0, m);
        this.addNode(m);
        this.reorder();
        this.select(m.id);
        this.commit();
      },
    });
  }

  private reorder(): void {
    for (const m of this.marks) {
      const n = this.nodes.get(m.id);
      if (n) this.el.append(n.el);
    }
  }

  private editNote(n: MarkNode): void {
    if (!n.text) return;
    this.select(n.mark.id);
    this.editing = n.mark.id;
    n.el.classList.add('is-editing');
    n.text.readOnly = false;
    n.text.focus({ preventScroll: true });
    n.text.select();
  }

  private endEdit(n: MarkNode): void {
    if (this.editing !== n.mark.id || !n.text) return;
    this.editing = null;
    n.el.classList.remove('is-editing');
    n.text.readOnly = true;
    const m = n.mark as NoteMark;
    if (m.text !== n.text.value) {
      m.text = n.text.value;
      this.commit();
    }
  }

  down(e: PointerEvent): boolean {
    if (!this.board || this.tool === 'select' || e.button !== 0) return false;
    const z = this.host.zoom();
    const p = this.host.toWorld(e.clientX, e.clientY);
    if (this.tool === 'note') {
      const m: NoteMark = {
        id: newMarkId(), kind: 'note', x: p.x, y: p.y, w: NOTE_W / z, h: NOTE_H / z, text: '', color: this.color, size: NOTE_FONT / z,
      };
      this.marks.push(m);
      const n = this.addNode(m);
      this.commit();
      this.host.toolDone();
      window.setTimeout(() => this.editNote(n), 0);
      return true;
    }
    this.select(null);
    if (this.tool === 'pen' || this.tool === 'eraser') {
      const pts = [p.x, p.y, p.x, p.y];
      const m: InkMark | EraseMark = this.tool === 'eraser'
        ? { id: newMarkId(), kind: 'erase', pts, width: ERASER_SIZES[this.eraserSize] / z }
        : { id: newMarkId(), kind: 'ink', pts, color: this.color, width: PEN_SIZES[this.penSize] / z };
      this.marks.push(m);
      this.rebuildPaint();
      this.gesture = { kind: 'create-stroke', id: e.pointerId, mark: m, raw: [p.x, p.y] };
      return true;
    }
    const m: LineMark = {
      id: newMarkId(), kind: 'line', x1: p.x, y1: p.y, x2: p.x, y2: p.y, arrow: this.tool === 'arrow', color: this.color,
      width: PEN_SIZES[this.penSize] / z,
    };
    this.marks.push(m);
    this.rebuildPaint();
    this.gesture = { kind: 'create-line', id: e.pointerId, mark: m };
    return true;
  }

  private onMarkDown(e: PointerEvent, n: MarkNode): void {
    if (this.tool !== 'select' || e.button !== 0) return;
    if (this.editing === n.mark.id) return;
    e.stopPropagation();
    e.preventDefault();
    this.select(n.mark.id);
    const p = this.host.toWorld(e.clientX, e.clientY);
    this.gesture = { kind: 'move', id: e.pointerId, x0: e.clientX, y0: e.clientY, node: n, last: p, moved: false };
  }

  private onMove = (e: PointerEvent): void => {
    const g = this.gesture;
    if (!g || e.pointerId !== g.id) return;
    const p = this.host.toWorld(e.clientX, e.clientY);
    if (g.kind === 'create-line') {
      g.mark.x2 = p.x;
      g.mark.y2 = p.y;
      this.updateStroke(g.mark);
    } else if (g.kind === 'create-stroke') {
      g.raw.push(p.x, p.y);
      const thin = thinPoints(g.raw, 1.5 / this.host.zoom());
      g.mark.pts = thin.length >= 4 ? thin : [...thin, ...thin];
      this.updateStroke(g.mark);
    } else if (g.kind === 'move') {
      if (!g.moved && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 3) return;
      g.moved = true;
      moveMark(g.node.mark, p.x - g.last.x, p.y - g.last.y);
      g.last = p;
      this.update(g.node);
    } else if (g.kind === 'resize') {
      const m = g.node.mark as NoteMark;
      const z = this.host.zoom();
      m.w = Math.max(80 / z, g.w0 + (e.clientX - g.x0) / z);
      m.h = Math.max(48 / z, g.h0 + (e.clientY - g.y0) / z);
      this.update(g.node);
    }
  };

  private onUp = (e: PointerEvent): void => {
    const g = this.gesture;
    if (!g || e.pointerId !== g.id) return;
    this.gesture = null;
    if (g.kind === 'create-line') {
      const m = g.mark;
      if (Math.hypot(m.x2 - m.x1, m.y2 - m.y1) * this.host.zoom() < MIN_LINE_PX) this.discard(m.id);
      else this.commit();
    } else if (g.kind === 'create-stroke') {
      const i = this.marks.indexOf(g.mark);
      if (g.mark.kind === 'erase' && !eraseRegion(this.marks, i)) this.discard(g.mark.id);
      else this.commit();
    } else if (g.kind === 'move') {
      if (g.moved) this.commit();
    } else {
      this.commit();
    }
  };

  private discard(id: string): void {
    const i = this.marks.findIndex((m) => m.id === id);
    if (i >= 0) this.marks.splice(i, 1);
    this.rebuildPaint();
  }

  private onMarkMenu(e: MouseEvent, n: MarkNode): void {
    if (this.tool !== 'select') return;
    e.preventDefault();
    e.stopPropagation();
    this.select(n.mark.id);
    const m = n.mark;
    const items: CtxItem[] = [{ caption: t(`marks.kind.${m.kind}`) }];
    if (m.kind === 'note') items.push({ label: t('marks.editText'), icon: ICON_PENCIL, run: () => this.editNote(n) });
    items.push('divider', { label: t('marks.delete'), icon: ICON_TRASH, danger: true, run: () => this.deleteSelected() });
    this.host.contextMenu(items, e.clientX, e.clientY, t(`marks.kind.${m.kind}`));
  }

  addSwatch(colors: string[], near: { x: number; y: number; w: number; h: number }): void {
    if (!this.board || !colors.length) return;
    const z = this.host.zoom();
    const w = Math.max(near.w * 0.7, 260 / z);
    const h = w * 0.42;
    const m: SwatchMark = { id: newMarkId(), kind: 'swatch', x: near.x + near.w + 24 / z, y: near.y, w, h, colors };
    this.marks.push(m);
    this.addNode(m);
    this.select(m.id);
    this.commit();
  }
}

export function paintMarksStatic(world: HTMLElement, marks: readonly BoardMark[]): void {
  const layer = el('div', { class: 'board-marks is-static' });
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'board-ink');
  svg.setAttribute('width', '1');
  svg.setAttribute('height', '1');
  buildPaint(svg, marks);
  layer.append(svg as unknown as HTMLElement);
  for (const m of marks) {
    if (m.kind === 'note') {
      const text = el('div', { class: 'board-note-text' }, [m.text]);
      text.style.fontSize = `${r3(m.size)}px`;
      const node = el('div', { class: 'board-note' }, [text]);
      Object.assign(node.style, { left: `${m.x}px`, top: `${m.y}px`, width: `${m.w}px`, height: `${m.h}px`, background: MARK_COLORS[m.color].note });
      layer.append(node);
    } else if (m.kind === 'swatch') {
      const node = el('div', { class: 'board-swatch' }, m.colors.map((hex) => {
        const fill = el('span', { class: 'board-chip-fill' });
        fill.style.background = hex;
        return el('span', { class: 'board-chip' }, [fill, el('span', { class: 'board-chip-hex' }, [hex])]);
      }));
      Object.assign(node.style, { left: `${m.x}px`, top: `${m.y}px`, width: `${m.w}px`, height: `${m.h}px` });
      node.style.setProperty('--sw', `${m.w}px`);
      layer.append(node);
    }
  }
  world.append(layer);
}
