// DOM helpers with cached style writes

import {
  ArrowDownWideNarrow, ArrowRightLeft, ArrowUpRight, CalendarDays, CaretsFromAxisDashedVertical, Check, ChevronDown, ChevronLeft, ChevronRight, Columns2,
  Combine, Contrast, Eye, FlipVertical2, FolderPlus, ImagePlus, LocateFixed, Lock, LogOut, MousePointerClick, PictureInPicture2, Ratio, RefreshCw, RotateCw, ScanSearch, Copy, Download, Droplet, Eraser, Files, Folder, FolderInput, HandGrab, Image, Info, Layers, Layers2, LayoutDashboard, LayoutGrid,
  LayoutPanelLeft, Maximize2, Menu, Minus, Moon, MousePointer2, MoveDown, MoveHorizontal, MoveUpRight, Palette, PenLine, Pencil, Pin, Plus, Redo2, Rows2, Scan, Search,
  Settings, Shuffle, Slash, Sparkles, Square, Star, StickyNote, Sun, SwatchBook, Trash, Undo2, Ungroup, User, X, Zap,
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
export const ICON_MERGE = Combine;
export const ICON_SETTINGS = Settings;
export const ICON_DOWNLOAD = Download;
export const ICON_FOLDER = Folder;
export const ICON_REMOVE = Minus;
export const ICON_PALETTE = Palette;
export const ICON_STAR = Star;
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
export const ICON_PIN = Pin;
export const ICON_FLIP_V = FlipVertical2;
export const ICON_ROTATE = RotateCw;
export const ICON_LOCK = Lock;
export const ICON_CLICK_THROUGH = MousePointerClick;
export const ICON_LOCATE = LocateFixed;
export const ICON_PIP = PictureInPicture2;
export const ICON_RATIO = Ratio;
export const ICON_ACTUAL = ScanSearch;
export const ICON_COMPARE = Columns2;
export const ICON_SWAP = ArrowRightLeft;
export const ICON_CALENDAR = CalendarDays;
export const ICON_SPARKLE = Sparkles;
export const ICON_MENU = Menu;
export const ICON_EXTERNAL = ArrowUpRight;
export const ICON_MINIMIZE = Minus;
export const ICON_MAXIMIZE = Square;
export const ICON_RESTORE = Copy;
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
export const ICON_LAYOUT_LONG = Rows2;
export const ICON_LAYOUT_COLLAGE = LayoutPanelLeft;
export const ICON_PDF = Files;
export const ICON_HINT_BROWSE = MoveHorizontal;
export const ICON_HINT_ZOOM = MoveDown;
export const ICON_HINT_MAGNIFY = Maximize2;
export const ICON_HINT_LIFT = HandGrab;
export const ICON_THEME_LIGHT = Sun;
export const ICON_THEME_SYSTEM = Contrast;
export const ICON_THEME_DARK = Moon;
export const ICON_SORT = ArrowDownWideNarrow;
export const ICON_SHUFFLE = Shuffle;
export const ICON_MOVE_TO = FolderInput;
export const ICON_IMPORT_FILES = ImagePlus;
export const ICON_IMPORT_FOLDER = FolderPlus;
export const ICON_VIEW = Eye;
export const ICON_REFRESH = RefreshCw;
export const ICON_WALL = LayoutGrid;
export const ICON_QUIT = LogOut;
export const ICON_USER = User;

export class Styled<E extends HTMLElement = HTMLElement> {
  private last: Record<string, string> = {};
  private lastText: string | null = null;
  private lastAttr: Record<string, string> = {};

  constructor(public readonly el: E) {}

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
