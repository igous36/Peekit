// 小工具：建节点 + 带缓存的样式写入。
// 每帧都会调用 set()，但只有值真的变了才写 DOM，静止的元素不会触发样式失效。

import {
  ArrowRightLeft, ArrowUpRight, CalendarDays, CaretsFromAxisDashedVertical, Check, ChevronDown, ChevronLeft, ChevronRight, Columns2,
  Combine, Contrast, Copy, Download, Droplet, Eraser, Files, Folder, HandGrab, Image, Info, Layers, Layers2, LayoutDashboard, LayoutGrid,
  LayoutPanelLeft, Maximize2, Menu, Minus, Moon, MousePointer2, MoveDown, MoveHorizontal, MoveUpRight, Palette, PenLine, Pencil, Pin, Plus, Redo2, Rows2, Scan, Search,
  Settings, Slash, Sparkles, Square, Star, StickyNote, Sun, SwatchBook, Trash, Undo2, Ungroup, X, Zap,
  type IconNode,
} from 'lucide';

type Attrs = Record<string, string | number | boolean | undefined>;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) node.append(c);
  return node;
}

// 图标（2026-12-06）：全部取自 Lucide（lucide.dev，ISC 协议），按需 import，打包时只留用到的。
// Artikit 家族（Artikit / Peekit / Lapsit）统一规格：24 网格、currentColor 描边 1.8、圆头圆角；
// 尺寸由调用处给（菜单 16、工具栏 18、小胶囊 12–14）。手写字标和像素猫 Kit 不是图标，不走这里。
export type Icon = IconNode;
export const ICON_STROKE = 1.8;

export function svgIcon(icon: Icon, size: number, stroke = ICON_STROKE): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(stroke));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const [tag, attrs] of icon) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined) n.setAttribute(k, String(v));
    svg.append(n);
  }
  return svg;
}

export const ICON_PENCIL = PenLine;
export const ICON_PREV = ChevronLeft;
export const ICON_NEXT = ChevronRight;
export const ICON_CHEVRON_DOWN = ChevronDown;
export const ICON_CHECK = Check;
export const ICON_TRASH = Trash;
export const ICON_PLUS = Plus;
export const ICON_INFO = Info;
export const ICON_COPY = Copy;
/** 合并：情绪板的合成集合、菜单里合并预览集 / 情绪板 */
export const ICON_MERGE = Combine;
/** 偏好设置（2026-12-06 用户要求：设置一律用齿轮） */
export const ICON_SETTINGS = Settings;
export const ICON_DOWNLOAD = Download;
export const ICON_FOLDER = Folder;
export const ICON_REMOVE = Minus;
export const ICON_PALETTE = Palette;
/** 星级：没打的是描边，打了的在 CSS 里填满 */
export const ICON_STAR = Star;
/** 画师自检：水平翻转、灰度、模糊（模糊用水滴，和 Photoshop 的模糊工具一个意思） */
export const ICON_FLIP = CaretsFromAxisDashedVertical;
export const ICON_GRAY = Contrast;
export const ICON_BLUR = Droplet;
export const ICON_SEARCH = Search;
export const ICON_CLOSE = X;
export const ICON_LAYERS = Layers2;
export const ICON_STACK = Layers;
export const ICON_BOARD = LayoutDashboard;
export const ICON_IMAGE = Image;
export const ICON_BOLT = Zap;
/** 置顶参考小窗 */
export const ICON_PIN = Pin;
/** 新旧对比 */
export const ICON_COMPARE = Columns2;
export const ICON_SWAP = ArrowRightLeft;
/** 创作年历 */
export const ICON_CALENDAR = CalendarDays;
/** AI 搜图 */
export const ICON_SPARKLE = Sparkles;
export const ICON_MENU = Menu;
export const ICON_EXTERNAL = ArrowUpRight;
/** 窗口按钮 */
export const ICON_MINIMIZE = Minus;
export const ICON_MAXIMIZE = Square;
export const ICON_RESTORE = Copy;
/** 情绪板工具栏和右键菜单 */
export const ICON_CURSOR = MousePointer2;
export const ICON_NOTE = StickyNote;
export const ICON_ARROW = MoveUpRight;
export const ICON_LINE = Slash;
export const ICON_SCRIBBLE = Pencil;
export const ICON_SWATCH = SwatchBook;
export const ICON_ERASER = Eraser;
export const ICON_UNDO = Undo2;
export const ICON_REDO = Redo2;
export const ICON_OPTIMIZE = LayoutGrid;
export const ICON_FIT = Scan;
export const ICON_DETACH = Ungroup;
/** 导出版式 */
export const ICON_LAYOUT_LONG = Rows2;
export const ICON_LAYOUT_COLLAGE = LayoutPanelLeft;
export const ICON_PDF = Files;
/** 底部操作提示：左右拖、向下拖、放大、长按拖进情绪板 */
export const ICON_HINT_BROWSE = MoveHorizontal;
export const ICON_HINT_ZOOM = MoveDown;
export const ICON_HINT_MAGNIFY = Maximize2;
export const ICON_HINT_LIFT = HandGrab;
/** 颜色模式开关轨道上的三个小图标 */
export const ICON_THEME_LIGHT = Sun;
export const ICON_THEME_SYSTEM = Contrast;
export const ICON_THEME_DARK = Moon;

/** 一个元素 + 上次写入的样式值 */
export class Styled<E extends HTMLElement = HTMLElement> {
  private last: Record<string, string> = {};
  private lastText: string | null = null;
  private lastAttr: Record<string, string> = {};

  constructor(public readonly el: E) {}

  /** prop 用 CSS 写法（kebab-case），例如 'box-shadow' */
  set(prop: string, value: string): void {
    if (this.last[prop] === value) return;
    this.last[prop] = value;
    this.el.style.setProperty(prop, value);
  }

  text(value: string): void {
    if (this.lastText === value) return;
    this.lastText = value;
    this.el.textContent = value;
  }

  attr(name: string, value: string): void {
    if (this.lastAttr[name] === value) return;
    this.lastAttr[name] = value;
    this.el.setAttribute(name, value);
  }
}
