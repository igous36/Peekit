// 命令面板（2026-11-20，Ctrl+K / 菜单 → 搜索）：窗口上方居中一个白色面板，上面是输入框，下面是结果。
// 作品、系列、预览集、情绪板和常用操作放在一起搜（打分见 engine/search.ts）。
//
// - 没输入时列出常用操作、预览集和情绪板；输入后按分数排，最多 50 项
// - ↑ ↓ 换选中项，回车执行，Esc / 点外面关掉；焦点一直在输入框里（选中项用 aria-activedescendant 告诉读屏）
// - 中文输入法组字时不搜，组字结束再搜；组字时的回车是选字
// 打开时才建结果行（用户操作时，不在每帧），关掉后焦点回到打开前的位置。
//
// 异步的一组结果（2026-11-29，AI 搜图）：输入停 220ms 后按画面搜，结果带标题、小图，接在关键字结果后面；
// 等的时候先显示标题和“正在搜索…”。没输入时也可以异步加载一组（找相似的作品）。方向键跳过组标题。
import { t, type MessageKey } from '../i18n';
import { prepare, search, type Prepared, type SearchItem, type SearchKind } from '../engine/search';
import { el, svgIcon, ICON_BOARD, ICON_BOLT, ICON_IMAGE, ICON_LAYERS, ICON_SEARCH, type Icon } from './dom';

const KIND_ICON: Record<SearchKind, Icon> = {
  action: ICON_BOLT,
  work: ICON_IMAGE,
  series: ICON_LAYERS,
  set: ICON_LAYERS,
  board: ICON_BOARD,
};

const KIND_LABEL: Record<SearchKind, MessageKey> = {
  action: 'palette.kindAction',
  work: 'palette.kindWork',
  series: 'palette.kindSeries',
  set: 'palette.kindSet',
  board: 'palette.kindBoard',
};

const GROUP_DELAY = 220;

/** 异步回来的一组结果：标题、标题旁的灰字说明、结果行 */
export interface PaletteGroup {
  heading: string;
  note?: string;
  items: SearchItem[];
}

export interface PaletteSource {
  /** 没输入时列出来的（常用操作、预览集、情绪板） */
  initial: SearchItem[];
  /** 能搜到的全部；作品很多时第一次输入才建（见 App.openPalette） */
  all: () => SearchItem[];
  /** 输入框的提示（2026-11-20：挑一幅来对比时换成“选一幅来对比”）；不给就是默认的 */
  placeholder?: string;
  /** 输入后另外异步搜的一组（AI 搜图）：heading 是等待时显示的标题；返回 null 表示这次没有这一组 */
  extra?: { heading: string; run: (query: string) => Promise<PaletteGroup | null> };
  /** 没输入时异步加载的一组（找相似的作品），接在 initial 后面 */
  initialGroup?: { heading: string; load: () => Promise<PaletteGroup | null> };
}

export class Palette {
  readonly root: HTMLElement;
  private panel: HTMLElement;
  private input: HTMLInputElement;
  private list: HTMLElement;
  private empty: HTMLElement;
  private source: PaletteSource | null = null;
  private prepared: Prepared[] | null = null;
  private results: SearchItem[] = [];
  /** 异步那一组：属于哪次输入（'' = 没输入时的那组）、结果（null = 还在等） */
  private group: { query: string; heading: string; data: PaletteGroup | null } | null = null;
  private groupTimer = 0;
  /** 能选的行（不含组标题），和 options 里的项一一对应 */
  private rows: HTMLElement[] = [];
  private options: SearchItem[] = [];
  private active = 0;
  private returnFocus: HTMLElement | null = null;
  private seq = 0;

  constructor() {
    this.input = el('input', {
      class: 'palette-input', type: 'text', autocomplete: 'off', spellcheck: 'false',
      role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-autocomplete': 'list',
      'data-i18n-placeholder': 'palette.placeholder', 'data-i18n-aria': 'palette.placeholder',
    });
    this.list = el('div', { id: 'palette-list', class: 'palette-list', role: 'listbox' });
    this.empty = el('p', { class: 'palette-empty', 'data-i18n': 'palette.none', hidden: true });
    this.panel = el('div', { class: 'palette', role: 'dialog', 'aria-modal': 'true', 'data-i18n-aria': 'palette.menu' }, [
      el('div', { class: 'palette-head' }, [
        el('span', { class: 'palette-glass', 'aria-hidden': 'true' }, [svgIcon(ICON_SEARCH, 18)]),
        this.input,
        el('kbd', { class: 'palette-esc', 'aria-hidden': 'true' }, ['Esc']),
      ]),
      this.list,
      this.empty,
    ]);
    this.root = el('div', { class: 'palette-layer', hidden: true }, [this.panel]);
    // 点面板外面：关掉
    this.root.addEventListener('pointerdown', (e) => {
      if (!this.panel.contains(e.target as Node)) this.close();
    });
    this.input.addEventListener('input', (e) => {
      if ((e as InputEvent).isComposing) return;
      this.update();
    });
    this.input.addEventListener('compositionend', () => this.update());
    this.input.addEventListener('keydown', (e) => this.onKey(e));
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(source: PaletteSource): void {
    if (!this.isOpen) this.returnFocus = document.activeElement as HTMLElement | null;
    this.source = source;
    this.prepared = null;
    this.group = null;
    this.root.hidden = false;
    this.input.value = '';
    const hint = source.placeholder ?? t('palette.placeholder');
    this.input.placeholder = hint;
    this.input.setAttribute('aria-label', hint);
    this.update();
    void this.panel.offsetWidth;
    this.root.classList.add('is-open');
    this.input.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    window.clearTimeout(this.groupTimer);
    // 先让输入框失焦：只是藏起来的话，焦点还挂在它上面，方向键、快捷键都收不到
    this.input.blur();
    this.root.classList.remove('is-open');
    this.root.hidden = true;
    this.source = null;
    this.prepared = null;
    this.group = null;
    this.list.replaceChildren();
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
  }

  private update(): void {
    const src = this.source;
    if (!src) return;
    const q = this.input.value.trim();
    if (q) {
      this.prepared ??= prepare(src.all());
      this.results = search(this.input.value, this.prepared);
    } else {
      this.results = src.initial;
    }
    this.requestGroup(src, q);
    this.active = 0;
    this.renderList(!!q);
  }

  /** 这次输入要不要等一组异步结果：要的话先显示标题，停一下再去取 */
  private requestGroup(src: PaletteSource, q: string): void {
    window.clearTimeout(this.groupTimer);
    const spec = q ? src.extra : src.initialGroup;
    if (!spec) {
      this.group = null;
      return;
    }
    if (this.group?.query === q) return;
    this.group = { query: q, heading: spec.heading, data: null };
    const fetch = async () => {
      let data: PaletteGroup | null = null;
      try {
        data = q ? await src.extra!.run(q) : await src.initialGroup!.load();
      } catch {
        data = null;
      }
      // 等的时候关掉了、换了来源、又输入了别的：不要了
      if (this.source !== src || this.group?.query !== q) return;
      if (!data?.items.length) {
        this.group = null;
      } else {
        this.group.data = data;
      }
      this.renderList(!!q, true);
    };
    if (q) this.groupTimer = window.setTimeout(() => void fetch(), GROUP_DELAY);
    else void fetch();
  }

  private row(it: SearchItem, i: number, id: number): HTMLElement {
    const lead = it.thumb
      ? el('span', { class: 'palette-thumb', 'aria-hidden': 'true' }, [el('img', { src: it.thumb, alt: '', loading: 'lazy', decoding: 'async' })])
      : el('span', { class: 'palette-icon', 'aria-hidden': 'true' }, [svgIcon(KIND_ICON[it.kind], 16)]);
    const row = el('div', {
      id: `palette-opt-${id}-${i}`, class: 'palette-row', role: 'option', 'aria-selected': 'false',
    }, [
      lead,
      el('span', { class: 'palette-text' }, [
        el('span', { class: 'palette-label' }, [it.label]),
        ...(it.sub ? [el('span', { class: 'palette-sub' }, [it.sub])] : []),
      ]),
      it.shortcut
        ? el('kbd', { class: 'palette-kbd' }, [it.shortcut])
        : el('span', { class: 'palette-kind' }, [it.tag ?? t(KIND_LABEL[it.kind])]),
    ]);
    row.addEventListener('pointermove', () => this.setActive(i, false));
    row.addEventListener('click', () => this.runAt(i));
    return row;
  }

  /** keepActive：异步结果回来时重画，选中项不动（用户可能已经按方向键选了别的） */
  private renderList(searching: boolean, keepActive = false): void {
    const id = ++this.seq;
    const options: SearchItem[] = [...this.results];
    const nodes: HTMLElement[] = [];
    const rows: HTMLElement[] = this.results.map((it, i) => this.row(it, i, id));
    nodes.push(...rows);
    const g = this.group;
    if (g) {
      const data = g.data;
      nodes.push(el('div', { class: 'palette-group', role: 'presentation' }, [
        el('span', { class: 'palette-group-title' }, [data?.heading ?? g.heading]),
        el('span', { class: 'palette-group-note' }, [data ? data.note ?? '' : t('ai.searching')]),
      ]));
      for (const it of data?.items ?? []) {
        const r = this.row(it, options.length, id);
        options.push(it);
        rows.push(r);
        nodes.push(r);
      }
    }
    this.options = options;
    this.rows = rows;
    this.list.replaceChildren(...nodes);
    this.empty.hidden = !searching || rows.length > 0 || !!g;
    this.setActive(keepActive ? this.active : 0, !keepActive);
  }

  private setActive(i: number, scroll: boolean): void {
    const rows = this.rows;
    if (!rows.length) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    this.active = (i + rows.length) % rows.length;
    rows.forEach((r, k) => {
      const on = k === this.active;
      r.classList.toggle('is-active', on);
      r.setAttribute('aria-selected', String(on));
    });
    const row = rows[this.active];
    this.input.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }

  private runAt(i: number): void {
    const it = this.options[i];
    if (!it) return;
    // 先关面板（焦点回到打开前的位置），再执行：执行时可能要打开别的浮层、换焦点
    this.close();
    it.run();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      this.setActive(this.active + (e.key === 'ArrowDown' ? 1 : -1), true);
    } else if (e.key === 'Enter') {
      this.runAt(this.active);
    } else if (e.key === 'Escape') {
      this.close();
    } else if (e.key === 'Tab') {
      // 焦点只留在输入框里
    } else {
      // 其余按键照常输入；打字的键别让文档上的单键快捷键（数字打星、H / G / B）收到。
      // F5 这类功能键照常冒泡（文档上要拦掉 WebView 默认的整页刷新）
      if (e.key.length === 1) e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
}
