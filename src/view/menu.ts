// Main menu

import type { AiStatus } from '../data/ai';
import { LANGS, lang, langLocalName, LANG_NATIVE, langTag, setLang, t, type MessageKey } from '../i18n';
import { setThemePref, themePref } from '../theme';
import { prefs, setPref, wheelCanToggleFullscreen, type Prefs } from '../prefs';
import { toggleReduceTransparency, transparencyReduced } from '../transparency';
import {
  el, svgIcon, ICON_CALENDAR, ICON_CHECK, ICON_CHEVRON_DOWN, ICON_CLOSE, ICON_COPY, ICON_PIN, ICON_DOWNLOAD,
  ICON_IMPORT_FILES, ICON_IMPORT_FOLDER, ICON_INFO, ICON_MERGE, ICON_NEXT, ICON_PENCIL, ICON_PLUS, ICON_PREV,
  ICON_QUIT, ICON_REFRESH, ICON_SEARCH, ICON_SETTINGS, ICON_TRASH, ICON_VIEW, ICON_WALL, ICON_MENU, type Icon,
} from './dom';
import { percentOf, type UpdateState } from '../updater';
import { showsUpdateRow, updateRowLabel } from './update-labels';
import { Dropdown } from './dropdown';
import { Flyout } from './flyout';
import { ThemeSwitch } from './theme-switch';
import { menuPoint, type CtxItem } from './context-menu';
import { setContextItems, setRenameRow } from './set-rows';
import type { ConfirmOptions } from './confirm-dialog';
import { StarRow } from './stars';
import { CHECK_KEYS, CHECK_KINDS, type CheckKind } from '../engine/checks';
import { toggleRating } from '../engine/rating';
import { COLOR_FAMILIES, type ColorFilter } from '../engine/swatches';


const VIEW_MS = 220;
const FOLD_SHOW = 3;
const FOLD_MS = 260;
const TIP_DELAY = 250;
const TIP_EDGE = 8;
const reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export type ShortcutSpec = 'Mod+K' | 'Mod+,' | 'Quit';

export function formatShortcut(spec: ShortcutSpec, mac: boolean = IS_MAC): string {
  if (spec === 'Mod+K') return mac ? '⌘K' : 'Ctrl+K';
  if (spec === 'Mod+,') return mac ? '⌘,' : 'Ctrl+,';
  return mac ? '⌘Q' : 'Alt+F4';
}

export interface SetInfo {
  id: string;
  name: string;
  count: number;
  current: boolean;
}

export type ImportKind = 'files' | 'folder';
type MenuView = 'main' | ImportKind | 'prefs' | 'lang';

const viewDepth = (v: MenuView): number => (v === 'main' ? 0 : v === 'lang' ? 2 : 1);

type ListKind = 'sets' | 'boards';

interface ListOps {
  kind: ListKind;
  open: (id: string) => void;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  duplicate: (id: string) => string | null;
  skipCurrent: boolean;
  removeMany: (ids: readonly string[]) => void;
  duplicateMany: (ids: readonly string[]) => void;
  merge: (ids: readonly string[]) => void;
}

export interface MenuHandlers {
  sets: () => SetInfo[];
  importTo: (kind: ImportKind, target: 'new' | string) => void;
  switchSet: (id: string) => void;
  newSet: () => void;
  renameSet: (id: string, name: string) => void;
  deleteSet: (id: string) => void;
  duplicateSet: (id: string) => string | null;
  refresh: () => void;
  contextMenu: (items: CtxItem[], x: number, y: number, label: string) => void;
  about: () => void;
  installUpdate: () => void;
  boards: () => SetInfo[];
  openBoard: (id: string) => void;
  newBoard: () => void;
  renameBoard: (id: string, name: string) => void;
  deleteBoard: (id: string) => void;
  duplicateBoard: (id: string) => string | null;
  ratingFilter: () => number;
  setRatingFilter: (n: number) => void;
  colorFilter: () => ColorFilter | null;
  setColorFilter: (f: ColorFilter | null) => void;
  pickColor: (at?: { x: number; y: number }) => void;
  checks: () => Readonly<Record<CheckKind, boolean>>;
  toggleCheck: (k: CheckKind) => void;
  openPalette: () => void;
  openCalendar: () => void;
  openExport: () => void;
  wallOpen: () => boolean;
  canWall: () => boolean;
  toggleWall: () => void;
  inBoard: () => boolean;
  desktop: boolean;
  quit?: () => void;
  openBoardReference: (id: string) => void;
  deleteSets: (ids: readonly string[]) => void;
  duplicateSets: (ids: readonly string[]) => void;
  mergeSets: (ids: readonly string[]) => void;
  deleteBoards: (ids: readonly string[]) => void;
  duplicateBoards: (ids: readonly string[]) => void;
  mergeBoards: (ids: readonly string[]) => void;
  confirm: (opts: ConfirmOptions, run: () => void) => void;
  ai: () => AiStatus;
  aiInstall: () => void;
  aiCancel: () => void;
  aiRemove: () => void;
}

export class AppMenu {
  readonly root: HTMLElement;
  private panel: HTMLElement;
  private dropdown: Dropdown;
  private view: MenuView = 'main';
  private pendingView: MenuView | null = null;
  private editing: string | null = null;
  private viewFly: Flyout;
  private themeSwitch: ThemeSwitch;
  private filterStars: StarRow;
  private tip: HTMLElement;
  private button: HTMLButtonElement;
  private update: UpdateState = { kind: 'idle' };
  private expanded: Record<ListKind, boolean> = { sets: false, boards: false };
  private sel: { kind: ListKind; ids: Set<string>; anchor: string | null } | null = null;
  private order: Record<ListKind, string[]> = { sets: [], boards: [] };

  constructor(private handlers: MenuHandlers) {
    const button = el(
      'button',
      {
        type: 'button',
        class: 'win-btn menu-btn',
        'aria-controls': 'app-menu',
        'data-i18n-aria': 'menu.open',
        'data-i18n-title': 'menu.open',
      },
      [svgIcon(ICON_MENU, 18)],
    );
    this.button = button;
    this.panel = el('div', { id: 'app-menu', class: 'menu-panel', role: 'menu', 'data-i18n-aria': 'menu.open' });
    this.tip = el('div', { class: 'menu-panel menu-tip', 'aria-hidden': 'true' });
    this.root = el('div', { class: 'app-menu' }, [button, this.panel, this.tip]);
    this.dropdown = new Dropdown(this.root, button, this.panel, () => {
      this.view = this.pendingView ?? 'main';
      this.pendingView = null;
      this.editing = null;
      this.sel = null;
      this.expanded = {
        sets: this.handlers.sets().findIndex((s) => s.current) >= FOLD_SHOW,
        boards: this.handlers.boards().findIndex((s) => s.current) >= FOLD_SHOW,
      };
      this.viewFly.close();
      this.rebuild();
    });
    this.dropdown.onBack = () => this.stepBack();
    this.themeSwitch = new ThemeSwitch((p) => setThemePref(p));
    this.filterStars = new StarRow({
      label: (n) => t('rating.filterAtLeast', { n }),
      onPick: (n) => {
        if (this.handlers.inBoard()) return;
        this.handlers.setRatingFilter(toggleRating(this.handlers.ratingFilter(), n));
        this.filterStars.set(this.handlers.ratingFilter());
      },
      size: 15,
      cls: 'menu-stars',
    });
    this.panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.sel || this.editing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.clearSel();
    }, true);
    this.viewFly = new Flyout(this.root, () => this.viewItems(), () => t('menu.view'));
  }

  get isOpen(): boolean {
    return this.dropdown.isOpen;
  }

  open(focusFirst = true): void {
    this.dropdown.show(focusFirst);
  }

  toggle(focusFirst = true): void {
    if (this.isOpen) this.dropdown.close(true);
    else this.dropdown.show(focusFirst);
  }

  openPrefs(): void {
    if (this.isOpen) {
      if (this.view !== 'prefs') this.go('prefs', (x) => x.dataset.view === 'lang');
      else this.dropdown.focusItem((x) => x.dataset.view === 'lang');
      return;
    }
    this.pendingView = 'prefs';
    this.dropdown.show(true);
  }

  close(): void {
    this.viewFly.close();
    this.dropdown.close(false);
  }

  refresh(): void {
    this.filterStars.set(this.handlers.ratingFilter());
    if (this.isOpen) this.viewFly.refresh();
  }

  private stepBack(): boolean {
    if (this.editing) return false;
    if (this.view === 'lang') {
      this.go('prefs', (x) => x.dataset.view === 'lang');
      return true;
    }
    if (this.view === 'prefs') {
      this.go('main', (x) => x.dataset.view === 'prefs');
      return true;
    }
    if (this.view === 'files' || this.view === 'folder') {
      const from = this.view;
      this.go('main', (x) => x.dataset.view === from);
      return true;
    }
    return false;
  }

  private rebuild(): void {
    this.hideTip();
    const v = this.view;
    const nodes = v === 'main'
      ? this.mainView()
      : v === 'prefs'
        ? this.prefsView()
        : v === 'lang'
          ? this.langView()
          : this.importView(v);
    this.panel.replaceChildren(...nodes);
    const anchor = this.panel.querySelector<HTMLElement>('[data-flyout="view"]');
    if (anchor) {
      this.viewFly.attach(anchor);
      this.viewFly.refresh();
    } else {
      this.viewFly.close();
    }
  }

  private go(view: MenuView, focus?: (el: HTMLElement) => boolean): void {
    const dir: 1 | -1 = viewDepth(view) < viewDepth(this.view) ? -1 : 1;
    this.viewFly.close();
    this.slide(dir, () => {
      this.view = view;
      this.editing = null;
      this.rebuild();
    });
    this.dropdown.focusItem(focus);
  }

  private ghostTimer = 0;

  private slide(dir: 1 | -1, swap: () => void): void {
    const panel = this.panel;
    if (reducedMotion?.matches) {
      swap();
      return;
    }
    window.clearTimeout(this.ghostTimer);
    panel.querySelector('.menu-ghost')?.remove();
    const from = panel.offsetHeight;
    const old = [...panel.childNodes];
    swap();
    const ghost = el('div', { class: 'menu-ghost', 'aria-hidden': 'true' });
    ghost.inert = true;
    ghost.append(...old);
    panel.append(ghost);
    const to = panel.offsetHeight;
    panel.classList.remove('is-sliding-fwd', 'is-sliding-back');
    void panel.offsetWidth;
    panel.classList.add(dir > 0 ? 'is-sliding-fwd' : 'is-sliding-back');
    panel.style.height = `${from}px`;
    void panel.offsetWidth;
    panel.style.height = `${to}px`;
    this.ghostTimer = window.setTimeout(() => {
      ghost.remove();
      panel.classList.remove('is-sliding-fwd', 'is-sliding-back');
      panel.style.height = '';
    }, VIEW_MS + 30);
  }

  private item(
    label: string,
    act: () => void,
    opts: { icon?: Icon; lead?: boolean; trail?: Node; cls?: string; role?: string; disabled?: boolean } = {},
  ) {
    const children: Node[] = [];
    if (opts.lead !== false) {
      children.push(el('span', { class: 'menu-lead' }, opts.icon ? [svgIcon(opts.icon, 16)] : []));
    }
    children.push(el('span', { class: 'menu-label' }, [label]));
    if (opts.trail) children.push(opts.trail);
    const b = el('button', { type: 'button', class: `menu-item ${opts.cls ?? ''}`.trim(), role: opts.role ?? 'menuitem' }, children);
    if (opts.disabled) {
      b.disabled = true;
      b.setAttribute('aria-disabled', 'true');
    }
    b.addEventListener('click', () => {
      if (b.disabled || b.getAttribute('aria-disabled') === 'true') return;
      act();
    });
    return b;
  }

  private caption(key: MessageKey): HTMLElement {
    return el('div', { class: 'menu-caption', 'aria-hidden': 'true' }, [t(key)]);
  }

  private divider(): HTMLElement {
    return el('div', { class: 'menu-divider', role: 'separator' });
  }

  private mainView(): HTMLElement[] {
    const chevron = () => el('span', { class: 'menu-trail' }, [svgIcon(ICON_NEXT, 14)]);
    const out: HTMLElement[] = [];
    const update = this.updateRow();
    if (update) out.push(update, this.divider());
    const search = this.item(t('palette.menu'), () => {
      this.dropdown.close(false);
      this.handlers.openPalette();
    }, { icon: ICON_SEARCH, trail: el('span', { class: 'menu-kbd' }, [formatShortcut('Mod+K')]) });

    const importFiles = this.item(t('menu.importFilesTo'), () => this.go('files'), {
      icon: ICON_IMPORT_FILES,
      trail: chevron(),
      disabled: !this.handlers.desktop,
    });
    importFiles.dataset.view = 'files';

    const importFolder = this.item(t('menu.importFolderTo'), () => this.go('folder'), {
      icon: ICON_IMPORT_FOLDER,
      trail: chevron(),
      disabled: !this.handlers.desktop,
    });
    importFolder.dataset.view = 'folder';

    const exportBtn = this.item(t('export.menu'), () => {
      this.dropdown.close(false);
      this.handlers.openExport();
    }, { icon: ICON_DOWNLOAD });

    const wallOpen = this.handlers.wallOpen();
    const wall = this.item(t(wallOpen ? 'wall.back' : 'wall.open'), () => {
      this.dropdown.close(false);
      this.handlers.toggleWall();
    }, {
      icon: ICON_WALL,
      trail: el('span', { class: 'menu-kbd' }, [wallOpen ? 'Esc' : 'W']),
      disabled: !wallOpen && !this.handlers.canWall(),
    });

    const calendar = this.item(t('calendar.title'), () => {
      this.dropdown.close(false);
      this.handlers.openCalendar();
    }, { icon: ICON_CALENDAR });

    const view = this.item(t('menu.view'), () => {}, { icon: ICON_VIEW, trail: chevron() });
    view.dataset.flyout = 'view';

    out.push(
      search,
      this.divider(),
      importFiles,
      importFolder,
      exportBtn,
      this.divider(),
      wall,
      calendar,
      view,
      this.divider(),
      this.caption('sets.title'),
    );
    const sets = this.handlers.sets();
    const boards = this.handlers.boards();
    out.push(
      this.listSection(sets, this.setOps),
      this.listFoot(sets, 'sets', this.item(t('sets.new').replace(/^\+\s*/, ''), () => {
        this.dropdown.close(true);
        this.handlers.newSet();
      }, { icon: ICON_PLUS, cls: 'menu-item--new' })),
      this.divider(),
      this.caption('board.menu'),
      this.listSection(boards, this.boardOps),
      this.listFoot(boards, 'boards', this.item(t('board.new'), () => {
        this.dropdown.close(true);
        this.handlers.newBoard();
      }, { icon: ICON_PLUS, cls: 'menu-item--new' })),
      this.divider(),
    );

    const prefsBtn = this.item(t('menu.prefs'), () => this.go('prefs', (x) => x.dataset.view === 'lang'), {
      icon: ICON_SETTINGS,
      trail: el('span', { class: 'menu-trail' }, [
        el('span', { class: 'menu-kbd' }, [formatShortcut('Mod+,')]),
        svgIcon(ICON_NEXT, 14),
      ]),
    });
    prefsBtn.dataset.view = 'prefs';

    const aboutBtn = this.item(t('about.menu'), () => {
      this.dropdown.close(false);
      this.handlers.about();
    }, { icon: ICON_INFO });

    out.push(prefsBtn, aboutBtn);

    if (this.handlers.quit) {
      const quit = this.handlers.quit;
      out.push(
        this.divider(),
        this.item(t('menu.quit'), () => {
          this.dropdown.close(false);
          quit();
        }, { icon: ICON_QUIT, trail: el('span', { class: 'menu-kbd' }, [formatShortcut('Quit')]) }),
      );
    }
    return out;
  }

  setUpdate(s: UpdateState): void {
    const had = showsUpdateRow(this.update);
    this.update = s;
    const has = showsUpdateRow(s);
    const key: MessageKey = has ? 'menu.openUpdate' : 'menu.open';
    this.button.classList.toggle('has-update', has);
    this.button.dataset.i18nAria = key;
    this.button.dataset.i18nTitle = key;
    this.button.setAttribute('aria-label', t(key));
    this.button.title = t(key);
    const row = this.panel.querySelector<HTMLElement>('[data-update]');
    if (row && has) this.paintUpdateRow(row);
    else if (had !== has && this.isOpen && this.view === 'main' && !this.editing) this.rebuild();
  }

  private updateRow(): HTMLElement | null {
    if (!showsUpdateRow(this.update)) return null;
    const b = this.item('', () => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      this.dropdown.close(true);
      this.handlers.installUpdate();
    }, {
      icon: ICON_DOWNLOAD,
      cls: 'menu-item--update',
      trail: el('span', { class: 'menu-trail' }, [el('span', { class: 'menu-update-dot', 'aria-hidden': 'true' })]),
    });
    b.dataset.update = '';
    this.paintUpdateRow(b);
    return b;
  }

  private paintUpdateRow(b: HTMLElement): void {
    const s = this.update;
    const busy = s.kind === 'downloading' || s.kind === 'installing';
    const label = b.querySelector('.menu-label');
    if (label) label.textContent = updateRowLabel(s);
    b.classList.toggle('is-busy', busy);
    b.classList.toggle('is-failed', s.kind === 'failed');
    b.setAttribute('aria-disabled', String(busy));
    const p = s.kind === 'downloading' ? percentOf(s.got, s.total) : s.kind === 'installing' ? 100 : null;
    b.style.setProperty('--update-p', p === null ? '0' : String(p / 100));
    if (s.kind === 'failed') b.title = s.msg;
    else b.removeAttribute('title');
  }

  private viewItems(): HTMLElement[] {
    const inBoard = this.handlers.inBoard();
    this.filterStars.set(this.handlers.ratingFilter());
    this.filterStars.setTabbable(!inBoard);
    const filter = el('div', {
      class: `menu-switch-row menu-stars-row${inBoard ? ' is-disabled' : ''}`,
      role: 'none',
      'aria-disabled': inBoard ? 'true' : undefined,
    }, [
      el('span', { class: 'menu-label', 'aria-hidden': 'true' }, [t('rating.filterMenu')]),
      this.filterStars.root,
    ]);
    const state = this.handlers.checks();
    const checks = CHECK_KINDS.map((k) => {
      const b = this.item(t(`check.${k}`), () => {
        this.handlers.toggleCheck(k);
        this.viewFly.refresh();
        this.viewFly.items().find((x) => x.dataset.check === k)?.focus({ preventScroll: true });
      }, {
        icon: state[k] ? ICON_CHECK : undefined,
        trail: el('span', { class: 'menu-kbd' }, [CHECK_KEYS[k]]),
        role: 'menuitemcheckbox',
      });
      b.setAttribute('aria-checked', String(state[k]));
      b.dataset.check = k;
      return b;
    });
    const refresh = this.item(t('view.refresh'), () => {
      this.dropdown.close(true);
      this.handlers.refresh();
    }, {
      icon: ICON_REFRESH,
      trail: el('span', { class: 'menu-kbd' }, ['F5']),
      disabled: inBoard || !this.handlers.desktop,
    });
    return [filter, this.colorRow(inBoard), this.divider(), this.caption('check.bar'), ...checks, this.divider(), refresh];
  }

  private colorRow(disabled: boolean): HTMLElement {
    const cur = this.handlers.colorFilter();
    const swatch = (label: string, on: boolean, fill: string, act: () => void, cls = '') => {
      const b = el('button', {
        type: 'button', class: `color-dot ${cls}`.trim(), role: 'menuitemradio', 'aria-checked': String(on),
        'aria-label': label, title: label, disabled,
      }, [el('span', { class: 'color-dot-fill' })]);
      (b.firstElementChild as HTMLElement).style.background = fill;
      b.addEventListener('click', () => {
        if (!disabled) act();
      });
      return b;
    };
    const dots = COLOR_FAMILIES.map((f) => {
      const on = cur?.kind === 'family' && cur.family === f.key;
      return swatch(t(`colorf.${f.key}`), on, f.hex, () => {
        this.handlers.setColorFilter(on ? null : { kind: 'family', family: f.key });
      });
    });
    const custom = cur?.kind === 'hex' ? cur.hex : null;
    const any = swatch(custom ? `${t('color.pickAny')} ${custom}` : t('color.pickAny'), !!custom,
      custom ?? 'conic-gradient(from 90deg, #E85A4F, #EBC53A, #5BAA55, #3FB2B8, #3E7BD6, #8B5FD0, #E275AE, #E85A4F)',
      () => {
        const r = any.getBoundingClientRect();
        this.dropdown.close(false);
        this.handlers.pickColor({ x: r.right + 10, y: r.top - 8 });
      }, 'color-dot--any');
    dots.push(any);
    return el('div', { class: `menu-colors${disabled ? ' is-disabled' : ''}`, role: 'none', 'aria-disabled': disabled ? 'true' : undefined }, [
      el('span', { class: 'menu-label menu-colors-label', 'aria-hidden': 'true' }, [t('color.filterMenu')]),
      el('div', { class: 'menu-colors-grid', role: 'group', 'aria-label': t('color.filterMenu') }, dots),
    ]);
  }

  private langView(): HTMLElement[] {
    const title = t('view.language');
    const back = this.item(title, () => this.go('prefs', (x) => x.dataset.view === 'lang'), {
      icon: ICON_PREV,
      cls: 'menu-item--back',
    });
    back.setAttribute('aria-label', `${t('menu.back')} - ${title}`);
    const items = LANGS.map((l) => {
      const on = lang() === l;
      const native = LANG_NATIVE[l];
      const local = langLocalName(l);
      const label = el('span', { class: 'menu-label', lang: langTag(l) }, [native]);
      const extra = local && local !== native ? local : '';
      const b = el('button', {
        type: 'button', class: 'menu-item menu-item--lang', role: 'menuitemradio', 'aria-checked': String(on), 'data-lang': l,
        title: extra ? `${native} — ${extra}` : native,
      }, [
        el('span', { class: 'menu-lead' }, on ? [svgIcon(ICON_CHECK, 16)] : []),
        label,
        ...(extra ? [el('span', { class: 'menu-trail' }, [el('span', { class: 'menu-trail-text' }, [extra])])] : []),
      ]);
      b.addEventListener('click', () => {
        if (lang() === l) return;
        setLang(l);
        this.rebuild();
        this.dropdown.focusItem((x) => x.dataset.lang === l);
      });
      return b;
    });
    return [back, this.divider(), ...items];
  }

  private setOps: ListOps = {
    kind: 'sets',
    open: (id) => this.handlers.switchSet(id),
    rename: (id, name) => this.handlers.renameSet(id, name),
    remove: (id) => this.handlers.deleteSet(id),
    duplicate: (id) => this.handlers.duplicateSet(id),
    skipCurrent: true,
    removeMany: (ids) => this.handlers.deleteSets(ids),
    duplicateMany: (ids) => this.handlers.duplicateSets(ids),
    merge: (ids) => this.handlers.mergeSets(ids),
  };

  private boardOps: ListOps = {
    kind: 'boards',
    open: (id) => this.handlers.openBoard(id),
    rename: (id, name) => this.handlers.renameBoard(id, name),
    remove: (id) => this.handlers.deleteBoard(id),
    duplicate: (id) => this.handlers.duplicateBoard(id),
    skipCurrent: false,
    removeMany: (ids) => this.handlers.deleteBoards(ids),
    duplicateMany: (ids) => this.handlers.duplicateBoards(ids),
    merge: (ids) => this.handlers.mergeBoards(ids),
  };

  private listSection(list: SetInfo[], ops: ListOps): HTMLElement {
    const kind = ops.kind;
    const folded = list.length > FOLD_SHOW && !this.expanded[kind];
    const shown = folded ? list.slice(0, FOLD_SHOW) : list;
    this.order[kind] = shown.map((s) => s.id);
    const rows = shown.map((s) => this.listRow(s, ops));
    if (folded) rows.push(this.peekRow(list[FOLD_SHOW], kind));
    return el('div', { class: 'menu-fold-list', role: 'none', 'data-list': kind }, rows);
  }

  private peekRow(s: SetInfo, kind: ListKind): HTMLElement {
    const row = el('div', { class: 'menu-set menu-set--peek', 'aria-hidden': 'true' }, [
      el('span', { class: 'menu-item menu-set-main' }, [
        el('span', { class: 'menu-lead' }, s.current ? [svgIcon(ICON_CHECK, 16)] : []),
        el('span', { class: 'menu-label' }, [s.name]),
        el('span', { class: 'menu-count' }, [String(s.count)]),
      ]),
    ]);
    row.addEventListener('click', () => this.setExpanded(kind, true));
    return row;
  }

  private listFoot(list: SetInfo[], kind: ListKind, add: HTMLElement): HTMLElement {
    if (list.length <= FOLD_SHOW) return add;
    const open = this.expanded[kind];
    const label = open ? t('menu.showLess') : t('menu.showMore', { n: list.length - FOLD_SHOW });
    const toggle = el('button', {
      type: 'button', class: `menu-fold-toggle${open ? ' is-expanded' : ''}`, role: 'menuitem',
      'aria-expanded': String(open), 'aria-label': label, title: label, 'data-fold': kind,
    }, [svgIcon(ICON_CHEVRON_DOWN, 18)]);
    toggle.addEventListener('click', () => this.setExpanded(kind, !open));
    return el('div', { class: 'menu-fold-foot', role: 'none' }, [add, toggle]);
  }

  private foldTimer = 0;

  private setExpanded(kind: ListKind, v: boolean): void {
    if (this.expanded[kind] === v) return;
    const find = () => this.panel.querySelector<HTMLElement>(`.menu-fold-list[data-list="${kind}"]`);
    const from = find()?.getBoundingClientRect().height ?? 0;
    this.expanded[kind] = v;
    window.clearTimeout(this.foldTimer);
    this.rebuild();
    this.dropdown.focusItem((x) => x.dataset.fold === kind);
    const wrap = find();
    if (!wrap || reducedMotion?.matches) return;
    const to = wrap.offsetHeight;
    wrap.style.height = `${from}px`;
    void wrap.offsetWidth;
    wrap.classList.add('is-animating', v ? 'is-opening' : 'is-closing');
    wrap.style.height = `${to}px`;
    this.foldTimer = window.setTimeout(() => {
      wrap.classList.remove('is-animating', 'is-opening', 'is-closing');
      wrap.style.height = '';
    }, FOLD_MS + 20);
  }

  private pickedIds(list: SetInfo[], kind: ListKind): string[] {
    const ids = this.sel?.kind === kind ? this.sel.ids : null;
    return ids ? list.filter((s) => ids.has(s.id)).map((s) => s.id) : [];
  }

  private pick(s: SetInfo, list: SetInfo[], kind: ListKind, range: boolean): void {
    if (!this.sel || this.sel.kind !== kind) this.sel = { kind, ids: new Set(), anchor: null };
    const sel = this.sel;
    const order = this.order[kind];
    const anchor = sel.anchor ?? list.find((x) => x.current)?.id ?? null;
    const a = anchor ? order.indexOf(anchor) : -1, b = order.indexOf(s.id);
    if (range && a >= 0 && b >= 0) {
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) sel.ids.add(order[i]);
    } else if (sel.ids.has(s.id)) {
      sel.ids.delete(s.id);
    } else {
      sel.ids.add(s.id);
    }
    if (!range) sel.anchor = s.id;
    if (!sel.ids.size) this.sel = null;
    this.rebuild();
    this.dropdown.focusItem((x) => x.dataset.set === s.id);
  }

  private clearSel(): void {
    this.sel = null;
    this.rebuild();
    this.dropdown.focusItem();
  }

  private batchMenu(list: SetInfo[], ops: ListOps, e: MouseEvent, target: HTMLElement): void {
    e.preventDefault();
    e.stopPropagation();
    const { x, y } = menuPoint(e, target);
    const n = this.pickedIds(list, ops.kind).length;
    const items: CtxItem[] = [
      { caption: t('menu.selected', { n }) },
      { label: t('menu.merge'), icon: ICON_MERGE, disabled: n < 2, run: () => this.batch('merge', list, ops) },
      { label: t('menu.duplicate'), icon: ICON_COPY, run: () => this.batch('duplicate', list, ops) },
      'divider',
      { label: t('menu.delete'), icon: ICON_TRASH, danger: true, run: () => this.batch('delete', list, ops) },
      'divider',
      { label: t('menu.clearSel'), icon: ICON_CLOSE, run: () => this.clearSel() },
    ];
    this.handlers.contextMenu(items, x, y, t('menu.selected', { n }));
  }

  private batch(action: 'merge' | 'duplicate' | 'delete', list: SetInfo[], ops: ListOps): void {
    const ids = this.pickedIds(list, ops.kind);
    if (!ids.length) return;
    const sets = ops.kind === 'sets';
    const after = () => {
      this.sel = null;
      if (!this.isOpen) return;
      this.rebuild();
      this.dropdown.focusItem();
    };
    if (action === 'duplicate') {
      ops.duplicateMany(ids);
      after();
    } else if (action === 'delete') {
      this.handlers.confirm({ title: t(sets ? 'sets.deleteManyConfirm' : 'board.deleteManyConfirm', { n: ids.length }) }, () => {
        ops.removeMany(ids);
        after();
      });
    } else if (ids.length >= 2) {
      const keep = list.find((s) => s.id === ids[0])?.name ?? '';
      this.handlers.confirm({
        title: t(sets ? 'sets.mergeConfirm' : 'board.mergeConfirm', { n: ids.length, name: keep }),
        confirmLabel: t('menu.merge'),
      }, () => {
        ops.merge(ids);
        after();
      });
    }
  }

  private listMenu(s: SetInfo, ops: ListOps, e: MouseEvent, target: HTMLElement): void {
    e.preventDefault();
    e.stopPropagation();
    const { x, y } = menuPoint(e, target);
    const items = setContextItems(s, {
      rename: () => this.beginRename(s.id),
      duplicate: () => {
        const id = ops.duplicate(s.id);
        this.rebuild();
        this.dropdown.focusItem((x) => x.dataset.set === id);
      },
      remove: () => this.beginDelete(s, ops),
    }, ops === this.boardOps ? t('board.delete') : undefined, ops === this.boardOps ? [{
      label: t('ref.openBoard'), icon: ICON_PIN, disabled: s.count === 0,
      run: () => {
        this.dropdown.close(false);
        this.handlers.openBoardReference(s.id);
      },
    }] : []);
    this.handlers.contextMenu(items, x, y, t('ctx.label', { name: s.name }));
  }

  private beginRename(id: string): void {
    this.editing = id;
    this.rebuild();
    const input = this.panel.querySelector<HTMLInputElement>('.menu-input');
    input?.focus();
    input?.select();
  }

  private beginDelete(s: SetInfo, ops: ListOps): void {
    const title = t(ops === this.boardOps ? 'board.deleteConfirm' : 'sets.deleteConfirm', { name: s.name });
    this.handlers.confirm({ title }, () => {
      ops.remove(s.id);
      if (!this.isOpen) return;
      this.rebuild();
      this.dropdown.focusItem();
    });
  }

  private listRow(s: SetInfo, ops: ListOps): HTMLElement {
    const list = ops.kind === 'sets' ? this.handlers.sets() : this.handlers.boards();
    const picked = this.sel?.kind === ops.kind && this.sel.ids.has(s.id);
    if (this.editing === s.id) {
      return setRenameRow(s, (commit, value) => {
        if (commit) ops.rename(s.id, value);
        this.editing = null;
        this.rebuild();
        this.dropdown.focusItem((x) => x.dataset.set === s.id);
      });
    }
    const main = el('button', {
      type: 'button',
      class: 'menu-item menu-set-main',
      role: 'menuitemradio',
      'aria-checked': String(s.current),
      title: `${s.name}\n${t('menu.multiHint')}`,
      'data-set': s.id,
    }, [
      el('span', { class: 'menu-lead' }, s.current ? [svgIcon(ICON_CHECK, 16)] : []),
      el('span', { class: 'menu-label' }, [s.name]),
      el('span', { class: 'menu-count' }, [String(s.count)]),
    ]);
    main.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        this.pick(s, list, ops.kind, e.shiftKey);
        return;
      }
      this.sel = null;
      this.dropdown.close(true);
      if (!s.current || !ops.skipCurrent) ops.open(s.id);
    });
    const rename = el('button', {
      type: 'button', class: 'menu-icon', tabindex: -1, 'aria-label': t('sets.rename', { name: s.name }),
      title: t('sets.rename', { name: s.name }), 'data-rename': s.id,
    }, [svgIcon(ICON_PENCIL, 15)]);
    rename.addEventListener('click', () => this.beginRename(s.id));
    const del = el('button', {
      type: 'button', class: 'menu-icon menu-icon--danger', tabindex: -1, 'aria-label': t('sets.delete', { name: s.name }),
      title: t('sets.delete', { name: s.name }), 'data-delete': s.id,
    }, [svgIcon(ICON_TRASH, 15)]);
    del.addEventListener('click', () => this.beginDelete(s, ops));
    const row = el('div', { class: `menu-set${picked ? ' is-picked' : ''}`, role: 'none' }, [main, rename, del]);
    if (picked) main.setAttribute('aria-selected', 'true');
    const btns = [main, rename, del];
    row.addEventListener('keydown', (e) => {
      const rtl = document.documentElement.dir === 'rtl';
      const step = e.key === (rtl ? 'ArrowLeft' : 'ArrowRight') ? 1 : e.key === (rtl ? 'ArrowRight' : 'ArrowLeft') ? -1 : 0;
      if (!step) return;
      const idx = btns.indexOf(document.activeElement as HTMLButtonElement);
      const next = idx + step;
      if (idx < 0 || next < 0 || next >= btns.length) return;
      e.preventDefault();
      e.stopPropagation();
      btns[next].focus();
    });
    row.addEventListener('contextmenu', (e) => {
      if (picked && (this.sel?.ids.size ?? 0) >= 2) this.batchMenu(list, ops, e, main);
      else this.listMenu(s, ops, e, main);
    });
    return row;
  }

  private prefsView(): HTMLElement[] {
    const title = t('menu.prefs');
    const back = this.item(title, () => this.go('main', (x) => x.dataset.view === 'prefs'), {
      icon: ICON_PREV,
      cls: 'menu-item--back',
    });
    back.setAttribute('aria-label', `${t('menu.back')} - ${title}`);
    this.themeSwitch.set(themePref());
    this.themeSwitch.relabel();
    const scheme = el('div', { class: 'menu-switch-row', role: 'none' }, [
      el('span', { class: 'menu-label', 'aria-hidden': 'true' }, [t('view.colorScheme')]),
      this.themeSwitch.root,
    ]);
    const language = this.item(t('view.language'), () => this.go('lang', (x) => x.dataset.lang === lang()), {
      lead: false,
      trail: el('span', { class: 'menu-trail' }, [
        el('span', { class: 'menu-trail-text' }, [LANG_NATIVE[lang()]]),
        svgIcon(ICON_NEXT, 14),
      ]),
    });
    language.dataset.view = 'lang';
    const flip = this.prefRow('wheelFlip', t('prefs.wheelFlip'), () => setPref('wheelFlip', !prefs().wheelFlip));
    const fs = this.prefRow('wheelFullscreen', t('prefs.wheelFullscreen'), () =>
      setPref('wheelFullscreen', !prefs().wheelFullscreen),
    );
    const auto = this.prefRow('autoUpdate', t('prefs.autoUpdate'), () => setPref('autoUpdate', !prefs().autoUpdate));
    const glass = this.prefRow('reduceTransparency', t('prefs.reduceTransparency'), () => toggleReduceTransparency());
    const rows = [
      back, this.divider(),
      this.caption('prefs.display'), scheme, language, glass,
      this.divider(), this.caption('prefs.wheel'), flip, fs,
      ...this.aiRows(),
      this.divider(), this.caption('prefs.update'), auto,
    ];
    this.syncPrefs(rows);
    this.refreshAi();
    return rows;
  }

  private aiMain: HTMLButtonElement | null = null;
  private aiRemoveRow: HTMLButtonElement | null = null;

  private aiRows(): HTMLElement[] {
    this.aiMain = null;
    this.aiRemoveRow = null;
    if (!this.handlers.ai().supported) return [];
    const main = el('button', { type: 'button', class: 'menu-item menu-pref menu-ai', role: 'menuitem' }, [
      el('span', { class: 'menu-pref-text' }, [
        el('span', { class: 'menu-pref-label' }),
        el('span', { class: 'menu-ai-sub' }),
        el('span', { class: 'menu-pref-hint' }),
        el('span', { class: 'menu-ai-bar', 'aria-hidden': 'true' }, [el('span', { class: 'menu-ai-fill' })]),
      ]),
      el('span', { class: 'menu-ai-value' }),
    ]);
    main.addEventListener('click', () => {
      const st = this.handlers.ai();
      if (st.phase === 'missing') this.handlers.aiInstall();
      else if (st.phase === 'downloading') this.handlers.aiCancel();
      else {
        this.dropdown.close(true);
        this.handlers.openPalette();
      }
    });
    main.addEventListener('pointerenter', () => this.showTip(main));
    main.addEventListener('pointerleave', () => this.hideTip(main));
    main.addEventListener('focus', () => {
      if (main.matches(':focus-visible')) this.showTip(main, true);
    });
    main.addEventListener('blur', () => this.hideTip(main));
    const remove = this.item(t('ai.remove'), () => {
      const size = mb(this.handlers.ai().total);
      this.handlers.confirm({ title: t('ai.removeConfirm', { size }), confirmLabel: t('ai.removeButton') }, () => this.handlers.aiRemove());
    }, { lead: false, cls: 'menu-ai-remove menu-item--danger' });
    this.aiMain = main;
    this.aiRemoveRow = remove;
    return [this.divider(), this.caption('prefs.ai'), main, remove];
  }

  refreshAi(): void {
    const main = this.aiMain, remove = this.aiRemoveRow;
    if (!main || !remove) return;
    const st = this.handlers.ai();
    const size = mb(st.total);
    const pct = st.total ? Math.floor((st.got / st.total) * 100) : 0;
    let label: string, value: string, hint: string;
    if (st.phase === 'downloading') {
      label = t('ai.downloading');
      value = `${pct}%`;
      hint = t('ai.downloadingHint');
    } else if (st.phase === 'ready') {
      label = t('ai.ready');
      value = st.indexed < st.scope ? t('ai.indexProgress', { done: st.indexed, total: st.scope }) : t('ai.readyValue');
      hint = st.error ? t('ai.failed', { error: st.error }) : t('ai.readyHint');
    } else {
      label = t(st.error ? 'ai.retry' : 'ai.download');
      value = size;
      hint = st.error ? t('ai.failed', { error: st.error }) : t('ai.downloadHint', { size });
    }
    main.querySelector('.menu-pref-label')!.textContent = label;
    const below = st.phase === 'ready';
    main.querySelector('.menu-ai-sub')!.textContent = below ? value : '';
    main.querySelector('.menu-ai-value')!.textContent = below ? '' : value;
    main.querySelector('.menu-pref-hint')!.textContent = hint;
    main.classList.toggle('is-downloading', st.phase === 'downloading');
    (main.querySelector('.menu-ai-fill') as HTMLElement).style.width = `${pct}%`;
    main.setAttribute('aria-label', `${label}, ${value}`);
    remove.hidden = st.phase !== 'ready';
    if (this.tipFor === main) this.showTip(main, true);
  }

  private prefRow(key: keyof Prefs, label: string, toggle: () => void): HTMLButtonElement {
    const b = el('button', { type: 'button', class: 'menu-item menu-pref', role: 'menuitemcheckbox', 'data-pref': key }, [
      el('span', { class: 'menu-pref-text' }, [
        el('span', { class: 'menu-pref-label' }, [label]),
        el('span', { class: 'menu-pref-hint' }),
      ]),
      el('span', { class: 'toggle', 'aria-hidden': 'true' }, [el('span', { class: 'toggle-knob' })]),
    ]);
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      toggle();
      this.syncPrefs([...this.panel.querySelectorAll<HTMLElement>('.menu-pref')]);
      if (this.tipFor) this.showTip(this.tipFor, true);
    });
    b.addEventListener('pointerenter', () => this.showTip(b));
    b.addEventListener('pointerleave', () => this.hideTip(b));
    b.addEventListener('focus', () => {
      if (b.matches(':focus-visible')) this.showTip(b, true);
    });
    b.addEventListener('blur', () => this.hideTip(b));
    return b;
  }

  private tipTimer = 0;
  private tipFor: HTMLElement | null = null;

  private showTip(row: HTMLElement, now = false): void {
    window.clearTimeout(this.tipTimer);
    const show = () => {
      if (!row.isConnected) return;
      const text = row.querySelector('.menu-pref-hint')?.textContent ?? '';
      if (!text) return;
      this.tip.textContent = text;
      const hr = this.root.getBoundingClientRect();
      const pr = this.panel.getBoundingClientRect();
      const rr = row.getBoundingClientRect();
      const tw = this.tip.offsetWidth;
      const th = this.tip.offsetHeight;
      const rtl = document.documentElement.dir === 'rtl';
      let left: number;
      let flipped: boolean;
      if (rtl) {
        left = pr.left - TIP_EDGE - tw;
        if (left < TIP_EDGE) {
          left = Math.min(window.innerWidth - TIP_EDGE - tw, pr.right + TIP_EDGE);
          flipped = false;
        } else {
          flipped = true;
        }
      } else {
        left = pr.right + TIP_EDGE;
        if (left + tw > window.innerWidth - TIP_EDGE) {
          left = Math.max(TIP_EDGE, pr.left - TIP_EDGE - tw);
          flipped = true;
        } else {
          flipped = false;
        }
      }
      const centerY = Math.max(TIP_EDGE + th / 2, Math.min(rr.top + rr.height / 2, window.innerHeight - TIP_EDGE - th / 2));
      this.tip.classList.toggle('is-flipped', flipped);
      this.tip.style.left = `${Math.round(left - hr.left)}px`;
      this.tip.style.top = `${Math.round(centerY - hr.top)}px`;
      this.tip.classList.add('is-shown');
      this.tipFor = row;
    };
    if (now || this.tip.classList.contains('is-shown')) show();
    else this.tipTimer = window.setTimeout(show, TIP_DELAY);
  }

  private hideTip(row?: HTMLElement): void {
    if (row && this.tipFor && row !== this.tipFor && this.tip.classList.contains('is-shown')) return;
    window.clearTimeout(this.tipTimer);
    this.tip.classList.remove('is-shown');
    this.tipFor = null;
  }

  private syncPrefs(rows: HTMLElement[]): void {
    const p = prefs();
    const state: Record<keyof Prefs, { on: boolean; disabled: boolean; hint: string }> = {
      wheelFlip: { on: p.wheelFlip, disabled: false, hint: t('prefs.wheelFlipHint') },
      wheelFullscreen: {
        on: wheelCanToggleFullscreen(p),
        disabled: p.wheelFlip,
        hint: t(p.wheelFlip ? 'prefs.wheelFullscreenOff' : 'prefs.wheelFullscreenHint'),
      },
      autoUpdate: { on: p.autoUpdate, disabled: false, hint: t('prefs.autoUpdateHint') },
      reduceTransparency: {
        on: transparencyReduced(),
        disabled: false,
        hint: t('prefs.reduceTransparencyHint') + (p.reduceTransparency === null ? t('prefs.followingSystem') : ''),
      },
    };
    for (const row of rows) {
      const key = row.dataset.pref as keyof Prefs | undefined;
      if (!key || !(key in state)) continue;
      const s = state[key];
      row.setAttribute('aria-checked', String(s.on));
      row.querySelector('.toggle')?.classList.toggle('is-on', s.on);
      row.classList.toggle('is-disabled', s.disabled);
      row.setAttribute('aria-disabled', String(s.disabled));
      const hint = row.querySelector('.menu-pref-hint');
      if (hint) hint.textContent = s.hint;
    }
  }

  private importView(kind: ImportKind): HTMLElement[] {
    const title = t(kind === 'files' ? 'menu.importFilesTo' : 'menu.importFolderTo');
    const back = this.item(title, () => this.go('main', (x) => x.dataset.view === kind), {
      icon: ICON_PREV,
      cls: 'menu-item--back',
    });
    back.setAttribute('aria-label', `${t('menu.back')} - ${title}`);
    const pick = (target: 'new' | string) => () => {
      this.dropdown.close(true);
      this.handlers.importTo(kind, target);
    };
    const out: HTMLElement[] = [
      back,
      this.divider(),
      this.item(t('menu.toNewSet'), pick('new'), { icon: ICON_PLUS, cls: 'menu-item--new' }),
      this.caption('menu.toExisting'),
    ];
    for (const s of this.handlers.sets()) {
      const trail = el('span', { class: 'menu-trail' }, [
        ...(s.current ? [el('span', { class: 'menu-tag' }, [t('sets.current')])] : []),
        el('span', { class: 'menu-count' }, [String(s.count)]),
      ]);
      const b = this.item(s.name, pick(s.id), { icon: s.current ? ICON_CHECK : undefined, trail });
      b.title = s.name;
      out.push(b);
    }
    return out;
  }

}

function mb(bytes: number): string {
  return `${Math.round(bytes / 1e6)} MB`;
}
