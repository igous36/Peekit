// 情绪板标注层（2026-11-20）：文字便签、箭头和直线、色卡、手绘涂鸦。数据和几何在 engine/marks.ts。
//
// 标注层是画布（board-world）里的一个子元素，在所有照片上面，跟着画布一起平移缩放（坐标就是画布坐标）。
// 便签、色卡是 div，可以选中、拖动、改大小；直线、箭头、手绘是“画笔层”里的笔触。
//
// 2026-11-28 改成真画笔：
// - 直线、箭头、手绘画上去就固定，不能选中、拖动（点上去点到的是下面的照片 / 画布）；画完不切回选择，可以连着画
// - 橡皮也是一笔：擦掉它之前画的笔触里它划过的地方（SVG 遮罩，见 buildPaint），之后再画的不受影响；便签、色卡不擦
// - 画笔（直线、箭头、手绘共用）和橡皮的粗细各四档（PEN_SIZES / ERASER_SIZES），画的时候按当时的缩放换成画布单位
// - 撤销 / 重做（Ctrl+Z / Ctrl+Y、Ctrl+Shift+Z，工具条上也有）：每次改完在 commit() 里记一份标注快照
//   （engine/history.ts），撤销、重做就是换回前后那一份。换情绪板时清空
//
// 交互（选择工具时，只对便签、色卡）：
// - 点一下选中（一圈蓝色描边），拖动挪位置；双击便签改文字（Esc / 点外面结束）；拖便签右下角改大小
// - 点色卡上的色块复制色值
// - Delete 删除选中的（可以撤销）；右键：编辑文字 / 删除
// 用别的工具时，由 BoardView 把画布上的按下转给这里（down），移动、松手这里自己听。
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
/** 新便签在屏幕上的大小、字号（px），按当时的缩放换成画布单位 */
const NOTE_W = 220, NOTE_H = 150, NOTE_FONT = 15;
/** 拖动这么多屏幕 px 才算画了一条直线 / 箭头 */
const MIN_LINE_PX = 8;

export interface MarkHost {
  /** 当前缩放 */
  zoom(): number;
  /** 屏幕坐标 → 画布坐标 */
  toWorld(sx: number, sy: number): { x: number; y: number };
  /** 改了标注：保存、重画 */
  changed(): void;
  toast(msg: string, action?: { label: string; run: () => void }): void;
  contextMenu(items: CtxItem[], x: number, y: number, label: string): void;
  /** 选中了一个标注：照片的选中取消 */
  clearPhotoSelection(): void;
  /** 放好一张便签后回到选择工具 */
  toolDone(): void;
  /** 撤销 / 重做的历史变了（工具条上的按钮马上更新，不等下一帧） */
  historyChanged(): void;
}

/** 便签、色卡的节点 */
interface MarkNode {
  mark: NoteMark | SwatchMark;
  el: HTMLElement;
  text?: HTMLTextAreaElement;
}

/** 画笔层里一笔的 SVG 元素（画的过程中只改它们的 d） */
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

/** 一笔的路径（直线 / 手绘 / 橡皮）和箭头头 */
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

/**
 * 画笔层（2026-11-28）：按画的先后把笔触画进 svg。每遇到一笔橡皮，就把目前为止画的整组包进一个 g，
 * 套上遮罩（白底，橡皮划过的地方是黑的 = 擦掉），后面再画的笔触接在外面，不受这一笔橡皮影响。
 * 遮罩的范围是它之前所有笔触的外框（eraseRegion）。返回每一笔的元素（画的过程中只改 d，不用重建）
 */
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
      // 之前没有笔触：这一笔什么也擦不到（元素不挂上去，画的时候照样能改 d）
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
    // 颜色写在 style 上：墨色是 CSS 变量（跟着深浅色变），属性里的 stroke 不认 var()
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
  /** 便签、色卡 */
  private nodes = new Map<string, MarkNode>();
  /** 画笔层里每一笔的元素 */
  private paint = new Map<string, PaintEls>();
  tool: MarkTool = 'select';
  /** 新标注用的颜色（MARK_COLORS 的下标）；选中了便签时改的是它的颜色 */
  color = 0;
  /** 画笔、橡皮的粗细（PEN_SIZES / ERASER_SIZES 的下标） */
  penSize = 1;
  eraserSize = 1;
  selected: string | null = null;
  private gesture: Gesture | null = null;
  private editing: string | null = null;
  /** 撤销 / 重做：标注的快照 */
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

  /** 换了情绪板（或者关掉：null） */
  setBoard(b: Board | null): void {
    this.board = b;
    this.selected = null;
    this.editing = null;
    this.gesture = null;
    this.history.reset(b?.marks ?? []);
    this.rebuild();
    this.host.historyChanged();
  }

  /** 正在画 / 拖标注（BoardView 用来判断按键、光标） */
  get busy(): boolean {
    return !!this.gesture || !!this.editing;
  }

  // ───────────── 撤销 / 重做（2026-11-28） ─────────────

  /** 改完一次：记进历史，保存 */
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

  /** 撤销上一次改动；正在画 / 拖时不动。返回是否撤销了 */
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

  // ───────────── 建节点 ─────────────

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
      // 点色块是复制，不拖
      if ((e.target as HTMLElement).closest('.board-chip') && this.selected === m.id) {
        e.stopPropagation();
        return;
      }
      this.onMarkDown(e, n);
    });
    node.addEventListener('contextmenu', (e) => this.onMarkMenu(e, n));
    return n;
  }

  /** 把数据写进便签、色卡的节点（位置、大小、颜色） */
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
      // 色卡里的字号、内边距都按卡片宽度定
      s.setProperty('--sw', `${r3(m.w)}px`);
    }
  }

  /** 画的过程中：只改这一笔的路径 */
  private updateStroke(m: PaintMark): void {
    const e = this.paint.get(m.id);
    if (!e) return;
    const sd = strokeD(m);
    e.path.setAttribute('d', sd.d);
    if (e.head) e.head.setAttribute('d', sd.head ?? '');
  }

  // ───────────── 选中（便签、色卡） ─────────────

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

  /** 选中的便签的颜色（工具条上的色点用） */
  selectedColor(): number | null {
    const m = this.selected ? this.nodes.get(this.selected)?.mark : undefined;
    return m?.kind === 'note' ? m.color : null;
  }

  /** 工具条上点了色点：选中了便签就改它，否则作为之后新画的颜色 */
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

  /** 便签、色卡的先后按数据顺序 */
  private reorder(): void {
    for (const m of this.marks) {
      const n = this.nodes.get(m.id);
      if (n) this.el.append(n.el);
    }
  }

  // ───────────── 便签文字 ─────────────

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

  // ───────────── 新建（BoardView 转过来的按下） ─────────────

  /** 用非选择工具在画布上按下：开始画；返回是否接手了这次按下 */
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
      // 等这次按下结束再进编辑，不然松手时焦点会被画布抢走
      window.setTimeout(() => this.editNote(n), 0);
      return true;
    }
    this.select(null);
    if (this.tool === 'pen' || this.tool === 'eraser') {
      // 手绘、橡皮：按下就留一个点（点一下也算一笔）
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

  // ───────────── 拖动便签、色卡 ─────────────

  private onMarkDown(e: PointerEvent, n: MarkNode): void {
    if (this.tool !== 'select' || e.button !== 0) return;
    if (this.editing === n.mark.id) return; // 正在打字：让文本框自己处理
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
      // 橡皮前面没有笔触（什么也擦不到）：不留
      const i = this.marks.indexOf(g.mark);
      if (g.mark.kind === 'erase' && !eraseRegion(this.marks, i)) this.discard(g.mark.id);
      else this.commit();
    } else if (g.kind === 'move') {
      if (g.moved) this.commit();
    } else {
      this.commit();
    }
  };

  /** 画了一半不算数（太短 / 擦不到东西）：拿掉 */
  private discard(id: string): void {
    const i = this.marks.findIndex((m) => m.id === id);
    if (i >= 0) this.marks.splice(i, 1);
    this.rebuildPaint();
  }

  // ───────────── 右键（便签、色卡） ─────────────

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

  // ───────────── 色卡 ─────────────

  /** 在一张照片右边放一张色卡（colors：从它身上取的主色） */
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

/** 置顶小窗、导出预览里的只读标注（2026-11-20）：同样的样子，没有交互 */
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
