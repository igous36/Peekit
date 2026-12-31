// App shell: owns the library and motion state, renders all views

import type { Library, Series, Work } from './data/types';
import { createMotion, type Motion } from './engine/motion';
import {
  currentOf, rowFade, headerOpacity, needsOriginalFor, paintingAt, artSize, cameraScale, thumbCaps, thumbPage, sortedIndexOf,
  type ThumbCaps, type ThumbPage,
} from './engine/mapping';
import { cardRect, magnifyTargets } from './engine/magnify';
import { BADGE_HIDE_MS, zoomPercent } from './engine/fszoom';
import { monthJump } from './engine/months';
import { cameraLevel, stageUnit } from './engine/gesture';
import { clamp } from './engine/math';
import { Controller, type UiFlags } from './controller';
import { UNASSIGNED_COLOR, color } from './tokens';
import { applyI18n, lang, onLangChange, t } from './i18n';
import { el, Styled } from './view/dom';
import { StageView } from './view/stage';
import { Hud } from './view/hud';
import { InfoPanel } from './view/info';
import { Timeline } from './view/timeline';
import { WindowControls } from './view/window-controls';
import { AppMenu, IS_MAC, type ImportKind, type SetInfo } from './view/menu';
import { SetSwitcher } from './view/set-switcher';
import { Magnifier } from './view/magnifier';
import { DropOverlay, EmptyState, Toast } from './view/overlays';
import { ContextMenu, type CtxItem } from './view/context-menu';
import { AboutDialog, REPO_URL } from './view/about';
import {
  AUTO_CHECK_DELAY, AUTO_CHECK_EVERY, Updater, announcedVersion, markAnnounced, percentOf, shouldAnnounce, type UpdateState,
} from './updater';
import { onPrefsChange, prefs } from './prefs';
import {
  svgIcon, ICON_CLOSE, ICON_COMPARE, ICON_COPY, ICON_DOWNLOAD, ICON_PIN, ICON_FOLDER, ICON_PALETTE, ICON_PENCIL, ICON_PLUS, ICON_REMOVE, ICON_SPARKLE,
  ICON_STAR, ICON_TRASH,
} from './view/dom';
import { clampRating, filterByRating, passes, ratingFromKey, toggleRating, viewIndexOf } from './engine/rating';
import { CHECK_KEYS, CHECK_KINDS, NO_CHECKS, anyCheck, checkFromKey, toggleCheck, type CheckKind, type CheckState } from './engine/checks';
import { CheckBar, CHECK_ICONS } from './view/check-bar';
import {
  analyzeSwatches, COLOR_FAMILIES, matchesColor, sameColorFilter, subjectSwatchesFromShapes, swatchesFromShapes,
  swatchesOf, type ColorFilter, type SwatchAnalysis,
} from './engine/swatches';
import { ColorIndex } from './data/color-index';
import { sampleImage, sampleSvg } from './data/palette-loader';
import { Palette, type PaletteGroup } from './view/palette';
import { AiSearch, type AiScopeItem } from './data/ai';
import { AI_LIST, AI_MAX, pickRelevant, type AiQueryKind } from './engine/ai-pick';
import { ConfirmDialog } from './view/confirm-dialog';
import { CalendarView } from './view/calendar';
import { YearExportView, type YearExportSession } from './view/year-export-view';
import { ExportView, type Saved as ExportSaved } from './view/export-view';
import { loadExportImage } from './data/export-images';
import { CompareViewer } from './view/compare';
import { pairWorks, partnerOf, unpair } from './engine/compare';
import type { LoadedPosterImage } from './view/year-poster';
import { aggregateArtikitDays } from './engine/artikit-activity';
import type { ExternalImagePick } from './view/showcase-picker';
import type { SearchItem } from './engine/search';
import { setThemePref } from './theme';
import { toggleReduceTransparency, transparencyReduced } from './transparency';
import { ColorPicker } from './view/series-color';
import { RenamePopover } from './view/series-rename';
import { installFocusOrder } from './view/focus-order';
import { BoardPicker, type BoardPreview, type PickMode, type PickTarget } from './view/board-picker';
import { BoardView } from './view/board/board-view';
import { BoardThumbs } from './view/board/board-thumbs';
import { WallView, type Rect as WallRect } from './view/wall';
import { fillArt } from './view/art';
import type { BoardStore } from './data/board-store';
import {
  addPhotos, boardsByRecent, createBoard, deleteBoard, duplicateBoard, groupColor, hasPhoto, mergeBoards, renameBoard, uniqueBoardName,
  type Board, type BoardItem, type PhotoSource,
} from './data/boards';
import { bounds } from './engine/board-layout';
import type { LibraryService } from './data/service';
import { nameFromSources } from './data/sets';
import { GIF_ANIM_BUDGET, gifCandidates, gifMayAnimate, imageKind } from './data/formats';
import {
  appVersion, assetUrl, classifyDropped, copyImage, diagnoseImage, listSystemFonts, logError, makeDisplay, makeThumbnail, onFileDrop, openExternal,
  MINI_EDGE, openReferenceWindow, pickFiles, pickFolders, pickSingleImage, readArtikitActivity, revealInFolder, saveExport, saveImageAs, scanSources, setWindowFullscreen, updaterDeps, updateProbeMode, logInfo,
  onArtikitLink, onBoardsSaved, onRefRequest, focusMainWindow, closeMainWindow, publishArtikitFeed, takeArtikitLink, type ArtikitLink,
} from './data/tauri-io';
import { buildFeed, findFeedBoard, findFeedWork } from './data/artikit-feed';
import type { Source } from './data/library';
import { ThumbLoader } from './data/thumb-loader';
import { PaletteLoader } from './data/palette-loader';
import {
  assignWork, createSeries, deleteSeries, displayName, displayTitle, finalizeNames, removeWorks, renameSeries,
  setCustomTitle, UNSORTED_ID, snapshotEdit, restoreEdit, editChanged, type EditSnapshot,
} from './data/series-ops';

export interface UiState extends UiFlags {
  editing: boolean;
  hoverThumb: string | null;
}

export interface AppOptions {
  lib: Library;
  service: LibraryService;
  boards: BoardStore;
  initialIndex: number;
  loading?: boolean;
  loadLibrary: () => Promise<Library>;
}

const HIRES_DWELL_MS = 300;
const THUMB_RETRY_MS = [400, 1200];
const REVEAL_ZONE_PX = 64;

const needsOriginal = (w: Work, magnified: boolean): boolean =>
  needsOriginalFor(w.width, w.height, window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, magnified);

const aspectOf = (w: Work): number | undefined => (w.width && w.height ? w.width / w.height : undefined);

const NO_MEMBERS: readonly number[] = [];

const PICK_ART_ASPECT = 0.78 / 0.62;

interface UndoSnapshot {
  works: Work[];
  viewWorks: Work[];
  seriesOf: Map<string, string>;
  series: Series[];
  removed: string[];
  focusId: string | undefined;
}

export class App {
  readonly root: HTMLElement;
  readonly m: Motion;
  readonly ui: UiState = { editing: false, touched: false, axis: null, hoverThumb: null };
  readonly controller: Controller;

  private full: Library;
  private lib: Library;
  private ratingMin = 0;
  private filterChip: HTMLButtonElement;
  private filterChipText: HTMLElement;
  private colorFilter: ColorFilter | null = null;
  private colorToken = 0;
  private colorIndex: ColorIndex;
  private colorChip: HTMLButtonElement;
  private colorChipDot: HTMLElement;
  private colorChipText: HTMLElement;
  private ai = new AiSearch();
  private aiFilter: { label: string; ids: Set<string> } | null = null;
  private aiChip: HTMLButtonElement;
  private aiChipText: HTMLElement;
  private checks: CheckState = { ...NO_CHECKS };
  private checkBar: CheckBar;
  private checkChip: HTMLButtonElement;
  private checkChipIcons: HTMLElement;
  private magClass = false;
  private cmdPalette: Palette;
  private confirmDialog: ConfirmDialog;
  private calendar: CalendarView;
  private yearExporter: YearExportView;
  private exporter: ExportView;
  private compare: CompareViewer;
  private usedSeries: Set<string> | null = null;
  private usedFor: readonly Work[] | null = null;
  private service: LibraryService;
  private loadLibrary: () => Promise<Library>;
  private seriesById = new Map<string, Series>();
  private members = new Map<string, number[]>();
  private membersFor: readonly Work[] | null = null;
  private membersDirty = true;
  private stage: StageView;
  private hud: Hud;
  private palette: PaletteLoader;
  private info: InfoPanel;
  private timeline: Timeline;
  private menu: AppMenu;
  private switcher: SetSwitcher;
  private magnifier: Magnifier;
  private winControls: WindowControls;
  private empty: EmptyState;
  private drop: DropOverlay;
  private toast: Toast;
  private infoFade: Styled;
  private timelineFade: Styled;
  private zoomBadge: HTMLElement;
  private zoomBadgeText: Styled;
  private zoomBadgeTimer = 0;
  private fsCur = -1;
  private ctxMenu: ContextMenu;
  private colorPicker: ColorPicker;
  private renamePop: RenamePopover;
  private about: AboutDialog;
  private updater: Updater;
  private editSnapshot: EditSnapshot | null = null;
  private editDirty = false;
  private undo: UndoSnapshot | null = null;
  private thumbs: ThumbLoader | null = null;
  private announced = -1;
  private labelsVersion = 0;
  private isEmpty: boolean | null = null;
  private loading: boolean;
  private artikitTimer = 0;
  private artikitLink: ArtikitLink | null = null;
  private importing = false;
  private loadToken = 0;
  private hiRes: { id: string; url: string } | null = null;
  private hiResFor: string | null = null;
  private hiResTimer = 0;
  private loaderCur = -1;
  private loaderWorks: readonly Work[] | null = null;
  private loaderPage: readonly number[] | null = null;
  private animState = new Map<string, 'loading' | 'ready' | 'failed'>();
  private caps: ThumbCaps = { top: 1, bottom: 1 };
  private capsKey = '';
  private pageSel: number | null = null;
  private pageCur = -1;
  private lastPage: ThumbPage | null = null;
  private pageKey: { series: readonly number[]; cur: number; caps: ThumbCaps; sel: number | null } | null = null;
  private saveTimer = 0;
  private thumbRetries = new WeakMap<Work, { count: number; pending: boolean }>();
  private reveal = { left: false, right: false, bottom: false };
  private boards: BoardStore;
  private boardView: BoardView;
  private picker: BoardPicker;
  private wall: WallView;
  private boardThumbs: BoardThumbs;
  private carry: { works: Work[]; series?: string; hide: string | null; mode: PickMode } | null = null;
  private boardCover = false;
  private byPath = new Map<string, Work>();
  private byPathFor: readonly Work[] | null = null;

  constructor(mount: HTMLElement, opts: AppOptions) {
    this.full = opts.lib;
    this.lib = opts.lib;
    this.service = opts.service;
    this.boards = opts.boards;
    this.loadLibrary = opts.loadLibrary;
    this.loading = !!opts.loading;
    this.indexSeries();
    const n = this.lib.works.length;
    if (n) this.service.noteCount(n);
    this.m = createMotion(clamp(opts.initialIndex, 0, Math.max(0, n - 1)));
    const ctl = (this.controller = new Controller(this, this.m));

    this.stage = new StageView({
      go: (i, fromThumb) => {
        const thumbFocused = fromThumb && document.activeElement?.classList.contains('thumb');
        if (ctl.go(i, fromThumb) && thumbFocused) this.stage.section.focus({ preventScroll: true });
      },
      thumbHover: (id) => {
        this.ui.hoverThumb = id;
        ctl.kick();
      },
      artError: (id, original, src) => {
        if (this.service.desktop) void diagnoseImage(src);
        this.onArtError(id, original, src);
      },
      menu: (index, x, y) => {
        const i = index >= 0 ? index : ctl.magnified ? currentOf(this.m.pos, this.lib.works.length).cur : -1;
        if (i >= 0) this.openWorkMenu(i, x, y);
      },
    });
    this.magnifier = new Magnifier((id) => this.onArtError(id, this.hiRes?.id === id));
    this.hud = new Hud({
      startEdit: this.startEdit,
      pagePrev: () => this.turnPage(-1),
      pageNext: () => this.turnPage(1),
      seriesMenu: (x, y) => {
        const w = this.lib.works[currentOf(this.m.pos, this.lib.works.length).cur];
        if (w) this.openSeriesMenu(w.series, x, y);
      },
      wordmark: () => (this.wall.isOpen ? this.wall.leave() : this.openWall()),
    });
    this.palette = new PaletteLoader(
      (colors) => this.hud.counter.setPalette(colors),
      (w, px, size) => {
        if ((w.swatches && w.subjectSwatches !== undefined) || !w.path) return;
        const r = analyzeSwatches(px, size, size);
        if (!r.swatches.length) return;
        w.swatches = r.swatches;
        w.subjectSwatches = r.subjectSwatches;
        this.persistSoon();
      },
    );
    this.colorIndex = new ColorIndex((w) => this.analyzeColors(w));
    this.info = new InfoPanel({
      startEdit: this.startEdit,
      retitle: this.retitle,
      rename: this.rename,
      pick: this.pick,
      newSeries: this.newSeries,
      finish: this.finishEdit,
      cancel: this.cancelEdit,
      seriesMenu: (id, x, y) => this.openSeriesMenu(id, x, y),
      seriesDrag: (e, chip) => this.onSeriesChipDown(e, chip),
      rate: (n) => this.rate(n, false),
      compare: () => {
        const w = this.target();
        if (w) this.openCompareFor(w);
      },
      openInTimeline: () => this.wall.openTarget(),
    });
    this.timeline = new Timeline({
      go: (i) => ctl.go(i),
      prev: ctl.prev,
      next: ctl.next,
      monthJump: (dir) => this.monthJump(dir),
      scrubStart: () => ctl.scrubStart(),
      scrubTo: (p) => ctl.scrubTo(p),
      scrubEnd: () => ctl.scrubEnd(),
    });
    this.menu = new AppMenu({
      sets: this.setInfos,
      importTo: (kind, target) => void this.importTo(kind, target),
      switchSet: this.switchSet,
      newSet: this.newSet,
      renameSet: this.renameSet,
      deleteSet: this.deleteSet,
      duplicateSet: this.duplicateSet,
      refresh: () => void this.refresh(),
      contextMenu: (items, x, y, label) => this.ctxMenu.show(items, x, y, label),
      about: () => void this.about.open(),
      installUpdate: () => void this.updater.install(),
      boards: this.boardInfos,
      openBoard: (id) => this.openBoard(id),
      newBoard: this.newBoard,
      renameBoard: this.renameBoard,
      deleteBoard: this.deleteBoard,
      duplicateBoard: this.duplicateBoard,
      deleteSets: this.deleteSets,
      duplicateSets: this.duplicateSets,
      mergeSets: this.mergeSets,
      deleteBoards: this.deleteBoards,
      duplicateBoards: this.duplicateBoards,
      mergeBoards: this.mergeBoards,
      ratingFilter: () => this.ratingMin,
      setRatingFilter: (n) => this.setRatingFilter(n),
      colorFilter: () => this.colorFilter,
      setColorFilter: (f) => void this.setColorFilter(f),
      pickColor: (at) => this.pickFilterColor(at),
      checks: () => this.checks,
      toggleCheck: (k) => this.toggleCheck(k),
      openPalette: () => this.openPalette(),
      openCalendar: () => this.openCalendar(),
      openExport: () => this.openExport(),
      wallOpen: () => this.wall.isOpen,
      canWall: () => this.lib.works.length > 0 && !this.loading && !this.boardView.isOpen,
      toggleWall: () => (this.wall.isOpen ? this.wall.leave() : this.openWall()),
      inBoard: () => this.boardView.isOpen,
      desktop: this.service.desktop,
      quit: this.service.desktop ? () => void closeMainWindow() : undefined,
      openBoardReference: (id) => void this.openBoardReference(id),
      confirm: (opts, run) => this.confirmDialog.open(opts, run),
      ai: () => this.ai.status,
      aiInstall: () => this.ai.install(),
      aiCancel: () => this.ai.cancel(),
      aiRemove: () => this.removeAi(),
    });
    this.ctxMenu = new ContextMenu();
    this.confirmDialog = new ConfirmDialog();
    this.compare = new CompareViewer({
      thumb: (w) => (w.broken ? undefined : w.thumb),
      original: (w) => this.originalUrl(w),
      close: () => this.closeCompare(),
    });
    const calendarColorsOf = (w: Work, ignoreBg: boolean) => {
      if (ignoreBg) {
        if (w.subjectSwatches !== undefined) return w.subjectSwatches;
        if (!w.path && w.shapes) return subjectSwatchesFromShapes(w.shapes, w.bg);
      }
      return w.swatches ?? (!w.path && w.shapes ? swatchesFromShapes(w.shapes, w.bg) : w.bg && w.bg !== color['color-chip'] ? [{ hex: w.bg, share: 1 }] : null);
    };
    const calendarSeriesOf = (id: string) => {
      const s = this.seriesById.get(id);
      return { name: s ? displayName(s) : t('series.unassigned'), color: s?.color ?? UNASSIGNED_COLOR };
    };
    this.calendar = new CalendarView({
      works: () => this.full.works,
      series: calendarSeriesOf,
      colorsOf: calendarColorsOf,
      missingColors: (ws) => this.colorIndex.missing(ws).length,
      analyzeColors: async (ws) => {
        await this.colorIndex.fill(ws, (done, total) => this.toast.show(t('color.analyzing', { done, total }), true));
        this.toast.hide();
        this.persistSoon();
      },
      activity: () => this.loadArtikitActivity(),
      showcaseOverrides: () => this.service.monthShowcase(),
      setShowcaseOverride: (key, ov) => this.service.setMonthShowcase(key, ov),
      clearYearShowcase: (year) => this.service.clearYearShowcase(year),
      thumbOf: (w) => this.thumbOfWork(w),
      fileThumbOf: (f) => this.thumbOfFile(f),
      pickExternalImage: () => this.pickExternalImage(),
      go: (w) => {
        this.closeCalendar();
        this.goToWork(w);
      },
      close: () => this.closeCalendar(),
      openExport: (session) => this.openYearExport(session),
      exportOpen: () => this.yearExporter.isOpen,
    });
    this.yearExporter = new YearExportView({
      series: calendarSeriesOf,
      colorsOf: calendarColorsOf,
      loadWorkImage: async (w) => {
        const url = await this.thumbOfWork(w);
        return url ? this.loadNaturalImageUrl(url) : null;
      },
      loadFileImage: async (f) => {
        const url = await this.thumbOfFile(f);
        return url ? this.loadNaturalImageUrl(url) : null;
      },
      listSystemFonts: () => listSystemFonts(),
      pickAvatar: () => this.pickAvatar(),
      save: (bytes, name) => saveExport(bytes, name),
      toast: (msg, sticky) => this.toast.show(msg, sticky),
      close: () => this.closeYearExport(),
    });
    this.exporter = new ExportView({
      all: () => this.full.works,
      filtered: () => (this.filtering ? this.lib.works : null),
      seriesList: () => {
        const by = new Map<string, Work[]>();
        for (const w of this.full.works) {
          const l = by.get(w.series);
          if (l) l.push(w);
          else by.set(w.series, [w]);
        }
        const out = this.full.series.filter((s) => by.has(s.id)).map((s) => ({ id: s.id, name: displayName(s), works: by.get(s.id)! }));
        for (const [id, ws] of by) {
          if (!out.some((x) => x.id === id)) out.push({ id, name: t('series.unassigned'), works: ws });
        }
        return out;
      },
      currentSeries: () => this.target()?.series ?? null,
      setName: () => this.service.current.name,
      thumb: (w) => (!w.path || w.broken ? null : w.thumb),
      makeThumb: (w) => this.ensureThumb(w),
      images: (works) => {
        const deps = { thumbUrl: (w: Work) => this.ensureThumb(w), originalUrl: (w: Work) => this.originalUrl(w) };
        return {
          load: async (i, pw, ph) => {
            const d = await loadExportImage(works[i], pw, ph, deps);
            if (!d && works[i].path) logInfo(`[导出] 读不了 ${works[i].path}`);
            return d;
          },
          bg: (i) => works[i].bg,
          shapes: (i) => (works[i].path ? undefined : works[i].shapes),
        };
      },
      boards: () => boardsByRecent(this.boards.data),
      boardThumb: (it) => (it.path ? this.workByPath(it.path)?.thumb : null),
      makeBoardThumb: async (it) => {
        if (!it.path || !this.service.desktop) return null;
        return assetUrl((await makeThumbnail(it.path, it.mtime ?? 0, it.size ?? 0)).path);
      },
      boardImages: (b) => ({
        load: async (i, pw, ph) => {
          const it = b.items[i];
          if (!it.path) return null;
          const path = it.path;
          const pseudo: Work = { id: path, path, title: it.title, date: '', series: '', bg: it.color ?? '#808080' };
          const d = await loadExportImage(pseudo, pw, ph, {
            thumbUrl: async () => this.workByPath(path)?.thumb ?? assetUrl((await makeThumbnail(path, it.mtime ?? 0, it.size ?? 0)).path),
            originalUrl: async () => (imageKind(path) === 'convert'
              ? assetUrl(await makeDisplay(path, it.mtime ?? 0, it.size ?? 0, false))
              : assetUrl(path)),
          });
          if (!d) logInfo(`[导出] 读不了 ${path}`);
          return d;
        },
        bg: (i) => b.items[i].color ?? '#808080',
        shapes: (i) => (b.items[i].path ? undefined : b.items[i].shapes),
      }),
      save: (bytes, name) => saveExport(bytes, name),
      toast: (msg, sticky) => this.toast.show(msg, sticky),
      close: () => this.closeExport(),
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'F5' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      void this.refresh();
    });
    this.colorPicker = new ColorPicker();
    this.renamePop = new RenamePopover();
    this.about = new AboutDialog({
      version: appVersion,
      openRepo: () => void openExternal(REPO_URL).catch((err) => this.toast.show(t('toast.actionFailed', { msg: String(err) }))),
      checkUpdate: () => void this.updater.check(true),
      installUpdate: () => void this.updater.install(),
    });
    this.switcher = new SetSwitcher({
      sets: this.setInfos,
      switchSet: this.switchSet,
      newSet: this.newSet,
      renameSet: this.renameSet,
      deleteSet: this.deleteSet,
      duplicateSet: this.duplicateSet,
      contextMenu: (items, x, y, label) => this.ctxMenu.show(items, x, y, label),
      confirm: (opts, run) => this.confirmDialog.open(opts, run),
    });
    this.hud.setSlot.append(this.switcher.root);
    this.filterChipText = el('span', { class: 'status-chip-text' });
    this.filterChip = el('button', { type: 'button', class: 'status-chip', hidden: true }, [
      svgIcon(ICON_STAR, 14),
      this.filterChipText,
      el('span', { class: 'status-chip-x' }, [svgIcon(ICON_CLOSE, 12)]),
    ]);
    this.filterChip.addEventListener('click', () => this.setRatingFilter(0));
    this.colorChipDot = el('span', { class: 'status-chip-dot' });
    this.colorChipText = el('span', { class: 'status-chip-text status-chip-text--sans' });
    this.colorChip = el('button', { type: 'button', class: 'status-chip', hidden: true }, [
      this.colorChipDot,
      this.colorChipText,
      el('span', { class: 'status-chip-x' }, [svgIcon(ICON_CLOSE, 12)]),
    ]);
    this.colorChip.addEventListener('click', () => void this.setColorFilter(null));
    this.aiChipText = el('span', { class: 'status-chip-text status-chip-text--sans status-chip-text--clip' });
    this.aiChip = el('button', { type: 'button', class: 'status-chip', hidden: true }, [
      svgIcon(ICON_SPARKLE, 14),
      this.aiChipText,
      el('span', { class: 'status-chip-x' }, [svgIcon(ICON_CLOSE, 12)]),
    ]);
    this.aiChip.addEventListener('click', () => this.clearAiFilter());
    this.hud.statusSlot.append(this.filterChip, this.colorChip, this.aiChip);
    this.cmdPalette = new Palette();
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k') {
        e.preventDefault();
        if (this.cmdPalette.isOpen) this.cmdPalette.close();
        else this.openPalette();
      } else if (k === ',') {
        if (this.confirmDialog.isOpen || this.about.isOpen) return;
        e.preventDefault();
        if (this.cmdPalette.isOpen) this.cmdPalette.close();
        if (this.ctxMenu.isOpen) this.ctxMenu.close(false);
        this.menu.openPrefs();
      }
    });
    if (!IS_MAC) {
      let altSolo = false;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Alt') {
          if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.shiftKey) altSolo = true;
        } else {
          altSolo = false;
        }
      });
      document.addEventListener('pointerdown', () => { altSolo = false; }, true);
      window.addEventListener('blur', () => { altSolo = false; });
      document.addEventListener('keyup', (e) => {
        if (e.key !== 'Alt' || !altSolo) return;
        altSolo = false;
        if (
          e.defaultPrevented ||
          this.ui.editing ||
          this.confirmDialog.isOpen ||
          this.about.isOpen ||
          this.cmdPalette.isOpen ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement
        ) return;
        e.preventDefault();
        if (this.ctxMenu.isOpen) this.ctxMenu.close(false);
        this.menu.toggle(true);
      });
    }
    this.checkBar = new CheckBar((k) => this.toggleCheck(k));
    this.checkChipIcons = el('span', { class: 'status-chip-icons' });
    this.checkChip = el('button', { type: 'button', class: 'status-chip', hidden: true }, [
      this.checkChipIcons,
      el('span', { class: 'status-chip-x' }, [svgIcon(ICON_CLOSE, 12)]),
    ]);
    this.checkChip.addEventListener('click', () => this.clearChecks());
    this.hud.statusSlot.append(this.checkChip);
    document.addEventListener('keydown', (e) => {
      if (this.boardView.isOpen && this.boardCheckKey(e)) return;
      if (this.wall.isOpen && !this.overlayOpen() && this.boardCheckKey(e)) return;
      if (!this.shortcutAllowed(e)) return;
      if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        this.openWall();
        return;
      }
      const r = ratingFromKey(e.key);
      const c = r === null ? checkFromKey(e.key) : null;
      if (r === null && !c) return;
      e.preventDefault();
      if (r !== null) this.rate(r, true);
      else if (c) this.toggleCheck(c);
    });
    this.empty = new EmptyState({
      pickFiles: () => void this.importTo('files', this.service.current.id),
      pickFolder: () => void this.importTo('folder', this.service.current.id),
    });
    this.drop = new DropOverlay();
    this.toast = new Toast();
    this.updater = new Updater(updaterDeps(async () => {
      this.flushSave();
      await this.boards.flush();
      await this.service.flush();
    }));
    this.updater.subscribe(this.onUpdate);
    this.scheduleUpdateChecks();
    onArtikitLink((l) => this.followArtikitLink(l));
    void takeArtikitLink().then((l) => l && this.followArtikitLink(l)).catch(() => {});
    onBoardsSaved(() => this.scheduleArtikitFeed());
    onRefRequest((r) => {
      const b = r.board ? this.boards.byId(r.board) : undefined;
      const it = b && r.item ? b.items.find((x) => x.id === r.item) : undefined;
      if (r.verb === 'pin' && it) void this.openItemReference(it);
      else if (r.verb === 'locate') {
        const w = it ? this.libraryWorkOf(it) : this.full.works.find((x) => x.path === r.key || x.id === r.key);
        this.locateWork(w);
        void focusMainWindow().catch(() => {});
      }
    });
    this.ai.onChange(() => this.menu.refreshAi());
    void this.ai.init().then(async () => {
      this.syncAiScope();
      if (await this.ai.probeMode()) void this.runAiProbe();
    });
    this.zoomBadge = el('div', { class: 'zoom-badge', 'aria-hidden': 'true' });
    this.zoomBadgeText = new Styled(this.zoomBadge);
    this.winControls = new WindowControls(() => ctl.toggleFullscreen());
    this.infoFade = new Styled(this.info.root);
    this.timelineFade = new Styled(this.timeline.root);

    this.boardThumbs = new BoardThumbs(
      this.service.desktop
        ? async (it, size) => {
          const r = await makeThumbnail(it.path!, it.mtime ?? 0, it.size ?? 0, size === 'mini' ? MINI_EDGE : undefined);
          return { url: assetUrl(r.path), color: r.color };
        }
        : null,
      (path) => this.workByPath(path)?.thumb,
      () => {
        this.boardView.refreshImages();
        this.picker.refreshBoards();
        ctl.kick();
      },
    );
    this.boardView = new BoardView({
      kick: () => ctl.kick(),
      toast: (msg, action) => this.toast.show(msg, action ? { action } : false),
      contextMenu: (items, x, y, label) => this.ctxMenu.show(items, x, y, label),
      back: this.closeBoard,
      save: () => this.boards.saveSoon(),
      thumb: (it, mini) => this.boardThumbs.url(it, mini),
      hiRes: (it, done) => void this.boardHiRes(it, done),
      setFullscreen: (on) => this.setFullscreen(on),
      pickImages: () => this.pickBoardImages(),
      copyImage: (it) => {
        const fail = (err: unknown) => this.toast.show(t('toast.actionFailed', { msg: String(err) }));
        void this.copyWork(this.workOfItem(it)).then(() => this.toast.show(t('toast.copied')), fail);
      },
      reveal: (it) => void revealInFolder(it.path!).catch((err) => this.toast.show(t('toast.actionFailed', { msg: String(err) }))),
      rename: (x, y) => {
        const b = this.boardView.board;
        if (!b) return;
        this.renamePop.open({ name: b.name, color: '' }, x, y, (name) => this.renameBoard(b.id, name), { title: t('board.renameTitle') });
      },
      paintSample: (it, canvas) => fillArt(canvas, this.workOfItem(it), undefined),
      openReference: () => {
        const b = this.boardView.board;
        if (b) void this.openBoardReference(b.id);
      },
      pinItem: (it) => void this.openItemReference(it).catch((err) => this.toast.show(t('toast.actionFailed', { msg: String(err) }))),
      locateItem: (it) => this.locateWork(this.libraryWorkOf(it)),
      checks: () => CHECK_KINDS.map((k) => ({ label: t(`check.${k}`), icon: CHECK_ICONS[k], on: this.checks[k], key: CHECK_KEYS[k], run: () => this.toggleCheck(k) })),
      exportBoard: () => {
        const b = this.boardView.board;
        if (b) this.openExport(b.id);
      },
      swatchesFor: async (it) => {
        if (!it.path) return swatchesFromShapes(it.shapes ?? [], it.color ?? '#808080').slice(0, 5).map((s) => s.hex);
        const svg = imageKind(it.path) === 'svg';
        const url = svg ? assetUrl(it.path) : assetUrl((await makeThumbnail(it.path, it.mtime ?? 0, it.size ?? 0)).path);
        const px = svg ? await sampleSvg(url, 48) : await sampleImage(url, 48);
        return swatchesOf(px, 5).map((s) => s.hex);
      },
      aiReady: () => this.ai.ready,
      findSimilar: (it) => this.findSimilarForBoard(it),
      desktop: this.service.desktop,
    });
    this.picker = new BoardPicker({
      kick: () => ctl.kick(),
      boards: () => this.boardPreviews(),
      drop: (target, anchor) => this.dropLifted(target, anchor),
      finished: (added, mode) => {
        const w = this.carry?.works[0];
        this.carry = null;
        const b = added && mode === 'browse' ? this.boards.byId(added) : undefined;
        if (b) this.openBoard(b.id, w ? this.itemIn(b, w) : undefined);
        ctl.kick();
      },
      suppressClick: () => ctl.suppressClick(),
    });
    this.wall = new WallView({
      works: () => this.lib.works,
      seriesOf: (w) => {
        const s = this.seriesOf(w);
        return { name: displayName(s), color: s.color };
      },
      thumb: (w) => (w.broken ? undefined : w.thumb),
      big: (w) => (w.broken ? undefined : this.hiRes && this.hiRes.id === w.id ? this.hiRes.url : w.thumb),
      artError: (id, original, src) => this.onArtError(id, original, src),
      wantThumbs: (center, list) => this.thumbs?.update(this.lib.works, center, list),
      stageRect: (i) => this.stageRectOf(i),
      peekChanged: (i) => this.wallPeekChanged(i),
      exited: () => this.wallClosed(true),
      closed: () => this.wallClosed(false),
      rate: (list, n) => this.rateWorks(list, n),
      menu: (i, x, y, extra) => this.openWorkMenu(i, x, y, extra),
      showMenu: (items, x, y, label) => this.ctxMenu.show(items, x, y, label),
      menuOpen: () => this.ctxMenu.isOpen || !!this.root.querySelector('.set-switch.is-open, .app-menu.is-open'),
      blocked: () => this.overlayOpen() || this.menu.isOpen || this.ui.editing || this.loading,
      toast: (msg) => this.toast.show(msg),
      batch: {
        board: (list, x, y) => this.wallToBoard(list, x, y),
        series: (list, x, y) => this.wallToSeries(list, x, y),
        exportWorks: (list) => this.openExport(undefined, list),
        remove: (list) => this.removeWorkList(list),
      },
    });
    this.hud.wordmark.insertBefore(this.wall.tools, this.hud.statusSlot);

    this.root = el('div', { class: 'app' }, [
      this.stage.section,
      this.magnifier.root,
      this.wall.root,
      this.hud.dragRegion,
      this.menu.root,
      this.hud.wordmark,
      this.hud.meter,
      this.hud.pill,
      this.info.root,
      this.hud.hint,
      this.empty.root,
      this.timeline.root,
      this.wall.scrim,
      this.wall.peekEl,
      this.wall.hint,
      this.boardView.root,
      this.calendar.root,
      this.yearExporter.root,
      this.exporter.root,
      this.compare.root,
      this.toast.root,
      this.checkBar.root,
      this.zoomBadge,
      this.winControls.root,
      this.drop.root,
      this.picker.root,
      this.ctxMenu.root,
      this.colorPicker.root,
      this.renamePop.root,
      this.about.root,
      this.confirmDialog.root,
      this.cmdPalette.root,
      this.hud.live,
    ]);
    mount.replaceChildren(this.root);
    applyI18n(this.root);
    document.addEventListener('contextmenu', (e) => {
      const target = e.target as Element | null;
      if (!target?.closest?.('input, textarea')) e.preventDefault();
    });
    ctl.attach(this.root, this.stage.section);
    installFocusOrder(this.root, { thumbs: () => this.stage.liveThumbs(), after: this.timeline.nextButton });
    onLangChange(() => {
      this.labelsVersion++;
      this.hud.relabel();
      if (this.wall.isOpen) this.wall.refresh(true);
      this.updateSetChip();
      this.updateFilterChip();
      this.updateCheckChip();
      this.checkBar.relabel();
      this.calendar.refresh();
      this.yearExporter.refresh();
      this.exporter.refresh();
      ctl.kick();
    });
    this.root.addEventListener('pointermove', this.onRevealMove);
    this.updateSetChip();

    if (this.service.desktop) {
      this.thumbs = new ThumbLoader(
        async (w) => {
          const { mtime = 0, size = 0 } = w;
          try {
            const r = await makeThumbnail(w.path!, mtime, size);
            return { url: assetUrl(r.path), color: r.color };
          } catch (err) {
            logError(`缩略图生成失败 ${w.path}: ${String(err)}`);
            throw err;
          }
        },
        () => {
          this.persistSoon();
          ctl.kick();
        },
      );
      void onFileDrop((phase, paths) => {
        this.drop.set(phase === 'over');
        if (phase !== 'drop' || !paths.length) return;
        if (this.boardView.isOpen) void this.addFilesToBoard(classifyDropped(paths));
        else void this.importSources(classifyDropped(paths), this.service.current.id);
      });
    }
    this.render();
  }

  workCount(): number {
    return this.lib.works.length;
  }

  private indexSeries(): void {
    this.seriesById.clear();
    for (const s of this.lib.series) this.seriesById.set(s.id, s);
    this.membersDirty = true;
    this.usedSeries = null;
  }

  private membersOf(seriesId: string): readonly number[] {
    if (this.membersDirty || this.membersFor !== this.lib.works) {
      const map = new Map<string, number[]>();
      this.lib.works.forEach((w, i) => {
        const list = map.get(w.series);
        if (list) list.push(i);
        else map.set(w.series, [i]);
      });
      this.members = map;
      this.membersFor = this.lib.works;
      this.membersDirty = false;
    }
    return this.members.get(seriesId) ?? NO_MEMBERS;
  }

  private seriesInUse(): Series[] {
    if (this.lib === this.full) {
      this.membersOf('');
      return this.lib.series.filter((s) => this.members.has(s.id));
    }
    if (!this.usedSeries || this.usedFor !== this.full.works) {
      this.usedSeries = new Set(this.full.works.map((w) => w.series));
      this.usedFor = this.full.works;
    }
    const used = this.usedSeries;
    return this.lib.series.filter((s) => used.has(s.id));
  }

  private seriesOf(w: Work): Series {
    return this.seriesById.get(w.series) ?? { id: w.series, name: t('series.unassigned'), color: UNASSIGNED_COLOR };
  }

  setFullscreen(on: boolean): void {
    this.root.classList.toggle('is-fullscreen', on);
    this.winControls.setFullscreen(on);
    this.reveal = { left: false, right: false, bottom: false };
    this.root.classList.remove('reveal-left', 'reveal-right', 'reveal-bottom');
    if (on) this.toast.show(t('fullscreen.hint'));
    else this.hideZoomBadge();
    void setWindowFullscreen(on).catch((err) => logError(`切换全屏失败: ${String(err)}`));
  }

  fsBase(): { w: number; h: number; naturalW?: number; dpr: number } {
    const w = this.lib.works[currentOf(this.m.pos, this.lib.works.length).cur];
    const full = magnifyTargets(w ? aspectOf(w) : undefined, window.innerWidth, window.innerHeight).full;
    return { w: full.w, h: full.h, naturalW: w?.width, dpr: window.devicePixelRatio || 1 };
  }

  stepExtra(dt: number): boolean {
    const a = this.picker.step(dt);
    const b = this.boardView.step(dt);
    return a || b;
  }

  blockKeys(): boolean {
    return this.wall.isOpen || this.overlayOpen();
  }

  private overlayOpen(): boolean {
    return (
      this.boardView.isOpen || this.picker.active || this.cmdPalette.isOpen || this.confirmDialog.isOpen ||
      this.calendar.isOpen || this.yearExporter.isOpen || this.exporter.isOpen || this.compare.isOpen
    );
  }

  openWall(): void {
    const n = this.lib.works.length;
    if (this.wall.isOpen || this.loading || !n || this.overlayOpen()) return;
    if (this.ui.editing) this.finishEdit();
    if (this.ctxMenu.isOpen) this.ctxMenu.close(false);
    const c = this.controller;
    const cur = currentOf(this.m.pos, n).cur;
    const rects = new Map<number, WallRect>();
    if (c.fullscreen || c.magnified) c.snapTo(cur);
    else {
      const vw = window.innerWidth;
      for (let i = cur - 3; i <= cur + 3; i++) {
        const r = this.stageRect(i);
        if (r && r.x + r.w > 0 && r.x < vw) rects.set(i, r);
      }
    }
    this.root.classList.add('is-wall');
    this.hud.setWall(true);
    this.hud.writeWordmark(80);
    this.wall.open(cur, rects);
    c.kick();
  }

  private closeWallNow(): void {
    if (this.wall.isOpen) this.wall.closeNow();
  }

  private stageRect(i: number): WallRect | null {
    const r = this.cardRectOf(i);
    return r && r.w > 0 ? { x: r.cx - r.w / 2, y: r.cy - r.h / 2, w: r.w, h: r.h } : null;
  }

  private stageRectOf(i: number): WallRect | null {
    if (!this.lib.works[i]) return null;
    this.controller.snapTo(i);
    return this.stageRect(i);
  }

  private wallPeekChanged(i: number | null): void {
    this.root.classList.toggle('is-wall-peek', i !== null);
    if (i !== null) this.controller.snapTo(i);
    this.controller.kick();
  }

  private wallClosed(handoff: boolean): void {
    // 交接动画结束后 isOpen 才变为 false，此时需要再启动时间轴的缩略图请求。
    this.controller.kick();
    if (!this.root.classList.contains('is-wall')) return;
    this.root.classList.remove('is-wall', 'is-wall-peek');
    this.hud.setWall(false);
    this.loaderCur = -1;
    if (handoff) {
      this.hud.writeWordmark(0);
      this.root.classList.add('is-wall-out');
      window.setTimeout(() => this.root.classList.remove('is-wall-out'), 400);
    }
    const a = document.activeElement;
    if (!a || a === document.body || this.wall.root.contains(a)) this.stage.section.focus({ preventScroll: true });
  }

  private rateWorks(list: Work[], n: number): void {
    const next = clampRating(n);
    let changed = 0;
    for (const w of list) {
      if (clampRating(w.rating) === next) continue;
      if (next) w.rating = next;
      else delete w.rating;
      changed++;
    }
    if (!changed) return;
    this.persistSoon();
    const stars = '★'.repeat(next) + '☆'.repeat(5 - next);
    const msg = list.length > 1
      ? next ? t('wall.ratedMany', { n: list.length, stars }) : t('wall.clearedMany', { n: list.length })
      : next ? t('rating.toast', { stars, n: next }) : t('rating.cleared');
    this.hud.announce(msg);
    this.toast.show(msg);
    this.controller.kick();
  }

  private wallToBoard(list: Work[], x: number, y: number): void {
    if (!list.length) return;
    const photos = list.map((w) => this.photoOf(w));
    const addTo = (b: Board): void => {
      const fresh = photos.filter((p) => !hasPhoto(b, p));
      if (!fresh.length) {
        this.toast.show(t('wall.allIn', { name: b.name }));
        return;
      }
      const items = addPhotos(b, fresh);
      this.boards.saveSoon();
      this.toast.show(t('wall.added', { n: items.length, name: b.name }), {
        action: { label: t('board.open'), run: () => this.openBoard(b.id, items[0]?.id) },
      });
    };
    const boards = boardsByRecent(this.boards.data);
    const items: CtxItem[] = [
      { caption: t('board.chooseTitle') },
      ...boards.map((b) => ({ label: b.name, trail: String(b.items.length), run: () => addTo(b) })),
      'divider',
      {
        label: t('board.new'), icon: ICON_PLUS,
        run: () => this.renamePop.open(
          { name: uniqueBoardName(this.boards.data), color: '' }, x, y,
          (name) => addTo(createBoard(this.boards.data, name)),
          { title: t('board.nameTitle') },
        ),
      },
    ];
    this.ctxMenu.show(items, x, y, t('board.chooseTitle'));
  }

  private wallToSeries(list: Work[], x: number, y: number): void {
    if (!list.length) return;
    const move = (id: string, name: string, snap: UndoSnapshot): void => {
      let n = 0;
      for (const w of list) {
        // 新建系列时第一幅已经移入，以操作前的归属计算数量和撤销。
        if (snap.seriesOf.get(w.id) === id) continue;
        w.series = id;
        n++;
      }
      this.indexSeries();
      this.labelsVersion++;
      this.persist();
      this.wall.refresh(true);
      this.controller.kick();
      if (n) this.offerUndo(snap, t('wall.moved', { n, name }));
    };
    const items: CtxItem[] = [{ caption: t('wall.moveSeries') }];
    for (const s of this.seriesInUse()) {
      const name = displayName(s);
      items.push({ label: name, dot: s.color, trail: String(this.membersOf(s.id).length), run: () => move(s.id, name, this.snapshotForUndo()) });
    }
    items.push('divider', {
      label: t('editor.new').replace(/^\+\s*/, ''), icon: ICON_PLUS,
      run: () => {
        const first = this.lib.works.indexOf(list[0]);
        if (first < 0) return;
        const k = this.lib.series.length + 1;
        this.renamePop.open({ name: t('series.newName', { n: k }), color: '' }, x, y, (name) => {
          const snap = this.snapshotForUndo();
          const s = createSeries(this.lib, first);
          renameSeries(this.lib, s.id, name);
          move(s.id, displayName(s), snap);
        }, { title: t('editor.new').replace(/^\+\s*/, '') });
      },
    });
    this.ctxMenu.show(items, x, y, t('wall.moveSeries'));
  }

  private removeWorkList(list: Work[]): void {
    if (!list.length) return;
    if (list.length === 1) {
      const i = this.lib.works.indexOf(list[0]);
      if (i >= 0) this.removeWorkAt(i);
      return;
    }
    const snap = this.snapshotForUndo();
    const removed = removeWorks(this.full, new Set(list.map((w) => w.id)));
    if (!removed.length) return;
    if (this.lib !== this.full) removeWorks(this.lib, new Set(removed));
    snap.removed = removed;
    this.service.removeWorks(removed, this.full);
    this.afterRemoval(this.focusAfter(snap.viewWorks, snap.focusId, new Set(removed)));
    this.offerUndo(snap, t('wall.removed', { n: removed.length }));
  }

  private cardRectOf(i: number): { cx: number; cy: number; w: number; h: number } | null {
    const w = this.lib.works[i];
    if (!w) return null;
    const vw = window.innerWidth, vh = window.innerHeight;
    const art = artSize(aspectOf(w));
    const p = paintingAt(i - this.m.pos, { press: clamp(this.m.press, -0.2, 1.2), pxN: 0, pyN: 0, vel: 0 }, art);
    return p ? cardRect(p.x, p.y, art.w, art.h, p.s, stageUnit(vw, vh), cameraScale(this.m.zoom), vw, vh) : null;
  }

  lift(pointerId: number, x: number, y: number): boolean {
    if (this.ui.editing || this.loading || this.picker.active || this.boardView.isOpen) return false;
    const works = this.lib.works;
    if (!works.length || this.m.zoom > 0.05 || this.controller.magnified) return false;
    const { cur } = currentOf(this.m.pos, works.length);
    const w = works[cur];
    const r = this.cardRectOf(cur);
    if (!r || Math.abs(x - r.cx) > r.w / 2 || Math.abs(y - r.cy) > r.h / 2) return false;
    this.carry = { works: [w], hide: w.id, mode: 'drag' };
    const src = w.broken ? undefined : this.hiRes && this.hiRes.id === w.id ? this.hiRes.url : w.thumb;
    this.picker.open(
      {
        src, bg: w.bg, title: displayTitle(w), rect: r,
        art: w.shapes ? (canvas) => fillArt(canvas, w, undefined) : undefined,
      },
      pointerId, x, y,
    );
    return true;
  }

  private onSeriesChipDown(e: PointerEvent, chip: HTMLElement): void {
    if (e.button !== 0 || this.ui.editing || this.loading || this.picker.active || this.boardView.isOpen) return;
    const id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id || Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      done();
      this.liftSeries(id, ev.clientX, ev.clientY, chip.getBoundingClientRect());
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId === id) done();
    };
    const done = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  private liftSeries(pointerId: number, x: number, y: number, chip: DOMRect): void {
    const works = this.lib.works;
    if (!works.length) return;
    const w = works[currentOf(this.m.pos, works.length).cur];
    const list = this.membersOf(w.series).map((i) => works[i]);
    if (!list.length) return;
    const thumb = (o: Work) => (o.broken ? undefined : o.thumb);
    const W = 150, H = 188;
    this.carry = { works: list, series: displayName(this.seriesOf(w)), hide: null, mode: 'drag' };
    this.picker.open(
      {
        src: thumb(w), bg: w.bg, title: displayName(this.seriesOf(w)),
        rect: { cx: chip.left + chip.width / 2, cy: chip.top + chip.height / 2, w: W, h: H },
        art: w.shapes ? (canvas) => fillArt(canvas, w, undefined) : undefined,
        startScale: Math.max(0.1, chip.height / H),
        stack: { backs: list.filter((o) => o !== w).slice(0, 2).map((o) => ({ src: thumb(o), bg: o.bg })), count: list.length },
      },
      pointerId, x, y,
    );
  }

  private itemIn(b: Board, w: Work): string | undefined {
    return b.items.find((it) => (w.path ? it.path === w.path : it.ref === w.id))?.id;
  }

  boardsGesture(): void {
    if (this.ui.editing || this.loading || this.picker.active || this.boardView.isOpen) return;
    const w = this.target();
    if (!w) return;
    const photo = this.photoOf(w);
    const list = boardsByRecent(this.boards.data).filter((b) => hasPhoto(b, photo));
    if (list.length === 1) {
      this.openBoard(list[0].id, this.itemIn(list[0], w));
      return;
    }
    if (list.length > 1) {
      this.ctxMenu.show(
        [
          { caption: t('board.openWhich') },
          ...list.map((b) => ({ label: b.name, trail: String(b.items.length), run: () => this.openBoard(b.id, this.itemIn(b, w)) })),
        ],
        window.innerWidth / 2 - 120, window.innerHeight * 0.36, t('board.openWhich'),
      );
      return;
    }
    this.carry = { works: [w], hide: null, mode: 'browse' };
    this.picker.browse(cameraScale(this.m.zoom));
  }

  private workByPath(path: string): Work | undefined {
    if (this.byPathFor !== this.full.works) {
      this.byPath = new Map(this.full.works.filter((w) => w.path).map((w) => [w.path!, w]));
      this.byPathFor = this.full.works;
    }
    return this.byPath.get(path);
  }

  private photoOf(w: Work): PhotoSource {
    const fileMeta = w.path ? this.service.fileInfo(w.id) : { mtime: 0, size: 0 };
    return {
      path: w.path, ref: w.path ? undefined : w.id, shapes: w.path ? undefined : w.shapes,
      title: displayTitle(w), pw: w.width ?? 800, ph: w.height ?? 1000, mtime: fileMeta.mtime, size: fileMeta.size,
      color: w.bg,
    };
  }

  private workOfItem(it: BoardItem): Work {
    return {
      id: it.path ?? it.ref ?? it.id, title: it.title, date: '', series: '', bg: it.color ?? '#D8D8D6',
      shapes: it.shapes, path: it.path, width: it.pw, height: it.ph,
    };
  }

  private boardInfos = (): SetInfo[] => {
    const open = this.boardView.isOpen ? this.boardView.board?.id : undefined;
    return boardsByRecent(this.boards.data).map((b) => ({ id: b.id, name: b.name, count: b.items.length, current: b.id === open }));
  };

  private boardPreviews(): BoardPreview[] {
    return boardsByRecent(this.boards.data).map((b) => {
      const bb = bounds(b.items);
      const A = PICK_ART_ASPECT;
      const W = Math.max(bb.w, bb.h * A, 1), H = W / A;
      const ox = bb.x - (W - bb.w) / 2, oy = bb.y - (H - bb.h) / 2;
      const items = [...b.items].sort((p, q) => q.w * q.h - p.w * p.h).slice(0, 16);
      return {
        id: b.id, name: b.name, count: b.items.length,
        items: items.map((it) => ({
          x: (it.x - ox) / W, y: (it.y - oy) / H, w: it.w / W, h: it.h / H,
          url: this.boardThumbs.url(it, true), color: it.color, ring: groupColor(b, it.group),
        })),
      };
    });
  }

  private dropLifted(target: PickTarget, a: { x: number; y: number; w: number; h: number }): Promise<string | null> {
    const c = this.carry;
    if (!c) return Promise.resolve(null);
    const photos = c.works.map((w) => this.photoOf(w));
    const addTo = (b: Board): string | null => {
      const fresh = photos.filter((p) => !hasPhoto(b, p));
      if (!fresh.length) {
        this.toast.show(t(c.series ? 'board.allAlreadyIn' : 'board.alreadyIn', { name: b.name }));
        return null;
      }
      const items = addPhotos(b, fresh);
      this.boards.saveSoon();
      if (c.mode === 'drag') {
        const msg = c.series
          ? t('board.addedSeries', { series: c.series, n: items.length, name: b.name })
          : t('board.added', { name: b.name });
        this.toast.show(msg, { action: { label: t('board.open'), run: () => this.openBoard(b.id, items[0]?.id) } });
      }
      return b.id;
    };
    if (target.kind === 'board') {
      const b = this.boards.byId(target.boardId);
      return Promise.resolve(b ? addTo(b) : null);
    }
    if (target.kind === 'empty') return Promise.resolve(addTo(createBoard(this.boards.data)));
    if (target.kind === 'new') {
      return new Promise((resolve) => {
        this.renamePop.open(
          { name: uniqueBoardName(this.boards.data), color: '' }, a.x + a.w + 12, a.y,
          (name) => resolve(addTo(createBoard(this.boards.data, name))),
          { title: t('board.nameTitle'), cancel: () => resolve(null) },
        );
      });
    }
    return new Promise((resolve) => {
      const list = boardsByRecent(this.boards.data);
      if (!list.length) {
        this.toast.show(t('board.noneYet'));
        resolve(null);
        return;
      }
      this.ctxMenu.show(
        [
          { caption: t('board.chooseTitle') },
          ...list.map((b) => ({ label: b.name, trail: String(b.items.length), run: () => resolve(addTo(b)) })),
        ],
        a.x + a.w + 12, a.y, t('board.chooseTitle'),
        (chosen) => {
          if (!chosen) resolve(null);
        },
      );
    });
  }

  private openBoard(id: string, focusItem?: string): void {
    const b = this.boards.byId(id);
    if (!b) return;
    this.closeWallNow();
    if (this.controller.fullscreen) this.controller.toggleFullscreen();
    else if (this.controller.magnified) this.controller.magnify(false);
    if (this.ui.editing) this.finishEdit();
    if (this.boardView.board && this.boardView.board !== b) this.boardView.detach();
    this.boardView.open(b, focusItem);
    this.controller.kick();
  }

  private closeBoard = (): void => {
    if (this.boardView.isOpen) this.hud.writeWordmark();
    this.boardView.close();
    this.boardCover = false;
    this.root.classList.remove('is-board');
    this.boards.saveSoon();
    this.stage.section.focus({ preventScroll: true });
    this.controller.kick();
  };

  private newBoard = (): void => {
    const b = createBoard(this.boards.data);
    this.boards.saveSoon();
    this.toast.show(t('board.created', { name: b.name }));
    this.openBoard(b.id);
  };

  private renameBoard = (id: string, name: string): void => {
    if (!renameBoard(this.boards.data, id, name)) return;
    this.boards.saveSoon();
    if (this.boardView.board?.id === id) this.boardView.updateTitle();
  };

  private deleteBoard = (id: string): void => {
    const i = this.boards.data.boards.findIndex((b) => b.id === id);
    if (this.boardView.board?.id === id) {
      if (this.boardView.isOpen) this.hud.writeWordmark(0);
      this.boardView.detach();
    }
    const gone = deleteBoard(this.boards.data, id);
    if (!gone) return;
    this.boards.saveSoon();
    this.controller.kick();
    this.toast.show(t('board.deleted', { name: gone.name }), {
      action: {
        label: t('toast.undo'),
        run: () => {
          this.boards.data.boards.splice(Math.min(i, this.boards.data.boards.length), 0, gone);
          this.boards.saveSoon();
          this.toast.show(t('toast.undone'));
        },
      },
    });
  };

  private duplicateBoard = (id: string): string | null => {
    const b = duplicateBoard(this.boards.data, id);
    if (!b) return null;
    this.boards.saveSoon();
    this.toast.show(t('board.duplicated', { name: b.name }));
    return b.id;
  };

  private async boardHiRes(it: BoardItem, done: (url: string) => void): Promise<void> {
    if (!it.path || !this.service.desktop) return;
    const kind = imageKind(it.path);
    if (kind === 'svg') return;
    try {
      let url = assetUrl(it.path);
      if (kind === 'convert') url = assetUrl(await makeDisplay(it.path, it.mtime ?? 0, it.size ?? 0, false));
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      done(url);
    } catch {
    }
  }

  private async photosFrom(sources: Source[]): Promise<PhotoSource[]> {
    const r = await scanSources(sources, {});
    return r.items.map((x) => ({
      path: x.path, title: x.title, pw: x.width, ph: x.height, mtime: x.mtime, size: x.size,
      color: this.workByPath(x.path)?.bg,
    }));
  }

  private async pickBoardImages(): Promise<PhotoSource[]> {
    if (!this.service.desktop) {
      this.toast.show(t('import.desktopOnly'));
      return [];
    }
    try {
      return await this.photosFrom(await pickFiles());
    } catch (err) {
      this.toast.show(t('import.failed', { msg: String(err) }));
      return [];
    }
  }

  private async addFilesToBoard(sources: Source[]): Promise<void> {
    try {
      const photos = await this.photosFrom(sources);
      if (!photos.length || !this.boardView.isOpen) return;
      const n = this.boardView.addPhotos(photos);
      this.toast.show(n ? t('board.addedN', { n }) : t('board.already'));
    } catch (err) {
      this.toast.show(t('import.failed', { msg: String(err) }));
    }
  }

  edgeBump(): void {
    this.hud.counter.bump();
  }

  zoomActivity(): void {
    window.clearTimeout(this.zoomBadgeTimer);
    this.zoomBadge.classList.add('is-visible');
    this.zoomBadgeTimer = window.setTimeout(() => this.hideZoomBadge(), BADGE_HIDE_MS);
  }

  private hideZoomBadge(): void {
    window.clearTimeout(this.zoomBadgeTimer);
    this.zoomBadge.classList.remove('is-visible');
  }

  private onRevealMove = (e: PointerEvent): void => {
    if (!this.controller.fullscreen) return;
    const top = e.clientY < REVEAL_ZONE_PX;
    const left = top && e.clientX < window.innerWidth / 2;
    const right = top && !left;
    const bottom = e.clientY > window.innerHeight - REVEAL_ZONE_PX * 1.5;
    if (left !== this.reveal.left) this.root.classList.toggle('reveal-left', left);
    if (right !== this.reveal.right) this.root.classList.toggle('reveal-right', right);
    if (bottom !== this.reveal.bottom) this.root.classList.toggle('reveal-bottom', bottom);
    this.reveal = { left, right, bottom };
  };

  get works(): readonly Work[] {
    return this.lib.works;
  }

  get seriesList(): Series[] {
    return this.lib.series;
  }

  hiResEnabled = true;

  freezeSaving(): void {
    window.clearTimeout(this.saveTimer);
    this.service.freeze();
    this.boards.freeze();
  }

  setLibrary(lib: Library, focus: number, keepCamera = false, keepUndo = false): void {
    if (!keepUndo) this.undo = null;
    // 新视图排好前暂停旧列表的预取，尤其是切换预览集时的空库阶段。
    this.thumbs?.update([], 0);
    this.loaderCur = -1;
    const prev = new Map(this.full.works.map((w) => [w.id, w]));
    for (const w of lib.works) {
      const old = prev.get(w.id);
      if (old?.thumb && !old.broken && old.mtime === w.mtime && old.size === w.size) {
        w.thumb = old.thumb;
        w.bg = old.bg;
      }
    }
    this.full = lib;
    this.loading = false;
    this.syncAiScope();
    if (lib.works.length) this.service.noteCount(lib.works.length);
    this.scheduleArtikitFeed();
    if (this.artikitLink) {
      const l = this.artikitLink;
      this.artikitLink = null;
      window.setTimeout(() => this.followArtikitLink(l), 0);
    }
    this.colorIndex.cancel();
    if (this.filtering && lib.works.length && !this.countMatches(lib.works, this.ratingMin, this.colorFilter)) {
      this.toast.show(t('filter.noneShowAll'));
      this.ratingMin = 0;
      this.colorFilter = null;
      this.aiFilter = null;
      this.updateFilterChip();
    }
    this.lib = this.viewOf(lib);
    this.showView(viewIndexOf(lib.works, this.lib.works, focus), keepCamera);
  }

  private get filtering(): boolean {
    return this.ratingMin > 0 || !!this.colorFilter || !!this.aiFilter;
  }

  private passesFilter(w: Work, min: number, color: ColorFilter | null): boolean {
    return passes(w, min) && (!color || matchesColor(w.swatches, color)) && (!this.aiFilter || this.aiFilter.ids.has(w.id));
  }

  private countMatches(works: readonly Work[], min: number, color: ColorFilter | null): number {
    let n = 0;
    for (const w of works) if (this.passesFilter(w, min, color)) n++;
    return n;
  }

  private viewOf(full: Library): Library {
    if (!this.filtering) return full;
    const min = this.ratingMin, color = this.colorFilter;
    return {
      works: min > 0 && !color && !this.aiFilter ? filterByRating(full.works, min) : full.works.filter((w) => this.passesFilter(w, min, color)),
      get series() {
        return full.series;
      },
      set series(v: Series[]) {
        full.series = v;
      },
    };
  }

  private showView(focus: number, keepCamera: boolean): void {
    const lib = this.lib;
    this.indexSeries();
    this.labelsVersion++;
    const n = lib.works.length;
    const i = clamp(focus, 0, Math.max(0, n - 1));
    const m = this.m;
    m.pos = m.posT = i;
    m.posV = 0;
    if (!keepCamera || n === 0) {
      m.zoom = m.zoomT = 0;
      m.zoomV = 0;
    }
    m.mot = 0;
    this.ui.editing = false;
    this.hiRes = null;
    this.hiResFor = null;
    this.announced = -1;
    this.updateSetChip();
    this.controller.kick();
  }

  private async importTo(kind: ImportKind, target: 'new' | string): Promise<void> {
    if (!this.service.desktop) {
      this.toast.show(t('import.desktopOnly'));
      return;
    }
    try {
      const sources = await (kind === 'files' ? pickFiles() : pickFolders());
      if (!sources.length) return;
      let targetId = target;
      if (target === 'new') {
        const set = this.service.createSet(nameFromSources(sources.map((s) => s.path), kind === 'files' ? 'file' : 'folder'));
        targetId = set.id;
      }
      await this.importSources(sources, targetId);
    } catch (err) {
      this.toast.show(t('import.failed', { msg: String(err) }));
    }
  }

  async importSources(sources: Source[], targetSetId: string): Promise<void> {
    if (!sources.length || this.importing) return;
    this.flushSave();
    this.importing = true;
    const switching = targetSetId !== this.service.current.id;
    this.toast.show(t('empty.loading'), true);
    this.controller.kick();
    const token = ++this.loadToken;
    try {
      const keep = switching ? undefined : this.lib.works[this.controller.targetIndex()]?.id;
      const r = await this.service.import(sources, targetSetId);
      if (token !== this.loadToken) return;
      if (!r) {
        this.toast.show(t('import.none'));
        return;
      }
      if (switching) {
        this.flushSave();
        this.service.switchTo(targetSetId);
      }
      if (this.filtering) {
        this.ratingMin = 0;
        this.colorFilter = null;
        this.aiFilter = null;
        this.updateFilterChip();
      }
      const added = new Set(r.added);
      let focus = r.lib.works.findIndex((w) => added.has(w.id));
      if (focus < 0) focus = keep ? Math.max(0, r.lib.works.findIndex((w) => w.id === keep)) : r.lib.works.length - 1;
      this.setLibrary(r.lib, focus);
      this.ui.touched = false;
      this.toast.show(r.added.length ? t('import.done', { n: r.added.length }) : t('import.none'));
    } catch (err) {
      if (token !== this.loadToken) return;
      this.loading = false;
      this.toast.show(t('import.failed', { msg: String(err) }));
    } finally {
      this.importing = false;
      this.updateSetChip();
    }
  }

  private setInfos = (): SetInfo[] => {
    const cur = this.service.current.id;
    return this.service.sets.map((s) => ({
      id: s.id,
      name: s.name,
      count: s.id === cur && !this.loading ? this.full.works.length : s.count,
      current: s.id === cur,
    }));
  };

  private updateSetChip(): void {
    this.switcher.update(this.service.current.name);
  }

  async reloadCurrent(initial = false): Promise<void> {
    const token = ++this.loadToken;
    if (this.controller.magnified) this.controller.magnify(false);
    if (!initial) this.setLibrary({ works: [], series: [] }, 0);
    this.loading = true;
    this.updateSetChip();
    this.controller.kick();
    try {
      const lib = await this.loadLibrary();
      if (token !== this.loadToken) return;
      this.setLibrary(lib, lib.works.length - 1);
    } catch (err) {
      if (token !== this.loadToken) return;
      this.setLibrary({ works: [], series: this.service.saved.series }, 0);
      this.toast.show(t('import.failed', { msg: String(err) }));
    }
  }

  private switchSet = (id: string): void => {
    this.flushSave();
    if (this.service.switchTo(id)) void this.reloadCurrent();
  };

  private newSet = (): void => {
    this.flushSave();
    const s = this.service.createSet();
    this.service.switchTo(s.id);
    this.toast.show(t('sets.created', { name: s.name }));
    void this.reloadCurrent();
  };

  private renameSet = (id: string, name: string): void => {
    if (this.service.renameSet(id, name)) this.updateSetChip();
  };

  private duplicateSet = (id: string): string | null => {
    this.flushSave();
    const s = this.service.duplicateSet(id);
    if (s) this.toast.show(t('sets.duplicated', { name: s.name }));
    return s?.id ?? null;
  };

  async refresh(): Promise<void> {
    if (!this.service.desktop) {
      this.toast.show(t('refresh.desktopOnly'));
      return;
    }
    if (this.importing || this.loading) return;
    this.flushSave();
    this.importing = true;
    this.toast.show(t('refresh.running'), true);
    const token = ++this.loadToken;
    try {
      const at = this.controller.targetIndex();
      const keep = this.lib.works[at]?.id;
      const before = new Set(this.full.works.map((w) => w.id));
      const r = await this.service.rescan();
      if (token !== this.loadToken) return;
      const after = new Set(r.lib.works.map((w) => w.id));
      const added = r.lib.works.filter((w) => !before.has(w.id)).length;
      let removed = 0;
      for (const id of before) if (!after.has(id)) removed++;
      let focus = keep ? r.lib.works.findIndex((w) => w.id === keep) : -1;
      if (focus < 0) focus = Math.min(at, r.lib.works.length - 1);
      this.setLibrary(r.lib, Math.max(0, focus), true);
      this.toast.show(added || removed ? t('refresh.done', { added, removed }) : t('refresh.none'));
    } catch (err) {
      if (token === this.loadToken) this.toast.show(t('toast.actionFailed', { msg: String(err) }));
    } finally {
      this.importing = false;
      this.updateSetChip();
    }
  }

  private deleteSet = (id: string): void => {
    const name = this.service.sets.find((s) => s.id === id)?.name ?? '';
    this.flushSave();
    const changed = this.service.deleteSet(id);
    this.toast.show(t('sets.deleted', { name }));
    this.updateSetChip();
    if (changed) void this.reloadCurrent();
  };

  private deleteSets = (ids: readonly string[]): void => {
    this.flushSave();
    let changed = false;
    for (const id of ids) changed = this.service.deleteSet(id) || changed;
    this.toast.show(t('sets.deletedMany', { n: ids.length }));
    this.updateSetChip();
    if (changed) void this.reloadCurrent();
  };

  private duplicateSets = (ids: readonly string[]): void => {
    this.flushSave();
    let n = 0;
    for (const id of ids) if (this.service.duplicateSet(id)) n++;
    if (n) this.toast.show(t('sets.duplicatedMany', { n }));
  };

  private mergeSets = (ids: readonly string[]): void => {
    this.flushSave();
    const m = this.service.mergeSets(ids);
    if (!m) return;
    this.toast.show(t('sets.merged', { n: ids.length, name: m.name }));
    this.updateSetChip();
    if (this.service.current.id === m.id) void this.reloadCurrent();
  };

  private deleteBoards = (ids: readonly string[]): void => {
    const open = this.boardView.board;
    if (open && ids.includes(open.id)) {
      if (this.boardView.isOpen) this.hud.writeWordmark(0);
      this.boardView.detach();
    }
    const gone: { i: number; b: Board }[] = [];
    for (const id of ids) {
      const i = this.boards.data.boards.findIndex((b) => b.id === id);
      const b = deleteBoard(this.boards.data, id);
      if (b) gone.push({ i, b });
    }
    if (!gone.length) return;
    this.boards.saveSoon();
    this.controller.kick();
    this.toast.show(t('board.deletedMany', { n: gone.length }), {
      action: {
        label: t('toast.undo'),
        run: () => {
          for (const { i, b } of [...gone].reverse()) this.boards.data.boards.splice(Math.min(i, this.boards.data.boards.length), 0, b);
          this.boards.saveSoon();
          this.toast.show(t('toast.undone'));
        },
      },
    });
  };

  private duplicateBoards = (ids: readonly string[]): void => {
    let n = 0;
    for (const id of ids) if (duplicateBoard(this.boards.data, id)) n++;
    if (!n) return;
    this.boards.saveSoon();
    this.toast.show(t('board.duplicatedMany', { n }));
  };

  private mergeBoards = (ids: readonly string[]): void => {
    const open = this.boardView.board;
    const wasOpen = !!open && this.boardView.isOpen && ids.includes(open.id);
    if (open && ids.includes(open.id) && open.id !== ids[0]) this.boardView.detach();
    const m = mergeBoards(this.boards.data, ids);
    if (!m) return;
    this.boards.saveSoon();
    this.toast.show(t('board.merged', { n: ids.length, name: m.name }));
    if (wasOpen) this.openBoard(m.id);
    this.controller.kick();
  };

  private onArtError(id: string, original: boolean, src = ''): void {
    if (original) {
      if (this.hiRes?.id === id && (!src || this.hiRes.url === src)) this.hiRes = null;
      if (this.animState.has(src)) this.animState.set(src, 'failed');
      this.controller.kick();
      return;
    }
    const w = this.lib.works.find((x) => x.id === id);
    if (!w || w.broken || (src && src !== w.thumb)) return;
    // 时间轴、瀑布卡片和预览可能同时报告同一张缩略图失败。
    const retry = this.thumbRetries.get(w) ?? { count: 0, pending: false };
    if (retry.pending) return;
    const n = retry.count;
    if (w.thumb && n < THUMB_RETRY_MS.length) {
      this.thumbRetries.set(w, retry);
      retry.pending = true;
      const failed = w.thumb;
      window.setTimeout(() => {
        retry.pending = false;
        if (w.thumb !== failed || w.broken) return;
        retry.count++;
        w.thumb = `${failed.split('?')[0]}?retry=${retry.count}`;
        this.controller.kick();
      }, THUMB_RETRY_MS[n]);
      return;
    }
    w.broken = true;
    this.controller.kick();
  }

  private requestHiRes(w: Work | undefined): void {
    const magnified = this.controller.magnified || this.wall.peeking !== null;
    const kind = w?.path ? imageKind(w.path) : 'web';
    const animByPool = kind === 'gif' && !!w && this.gifAllowed(w);
    const ok =
      w && w.path && !w.broken && this.hiResEnabled && kind !== 'svg' && !animByPool &&
      (kind === 'gif' || needsOriginal(w, magnified) || this.controller.fsZoomed);
    const key = ok && w ? w.id : null;
    if (key === this.hiResFor) return;
    this.hiResFor = key;
    this.hiRes = null;
    window.clearTimeout(this.hiResTimer);
    if (!w || !key) return;
    const id = w.id;
    this.hiResTimer = window.setTimeout(() => {
      void (async () => {
        try {
          let url = assetUrl(w.path!);
          if (kind === 'convert') {
            const { mtime, size } = this.service.fileInfo(id);
            url = assetUrl(await makeDisplay(w.path!, mtime, size, false));
            if (this.hiResFor !== key) return;
          }
          const img = new Image();
          img.decoding = 'async';
          img.src = url;
          await img.decode();
          if (this.hiResFor === key) {
            this.hiRes = { id, url };
            this.controller.kick();
          }
        } catch {
        }
      })();
    }, HIRES_DWELL_MS);
  }

  private gifAllowed(w: Work): boolean {
    return !!w.path && !w.broken && gifMayAnimate(w.path, this.service.fileInfo(w.id).size, w.width, w.height);
  }

  private pickAnimated(works: readonly Work[], cur: number, pageItems: readonly number[], zoom: number, mag: number): Map<string, string> {
    const out = new Map<string, string>();
    if (!this.service.desktop) return out;
    const order = this.controller.reduced ? [cur] : gifCandidates(cur, pageItems, zoom, mag);
    let taken = 0;
    for (const i of order) {
      if (taken >= GIF_ANIM_BUDGET) break;
      const w = works[i];
      if (!w || !w.path || imageKind(w.path) !== 'gif' || !this.gifAllowed(w)) continue;
      taken++;
      const url = assetUrl(w.path);
      const st = this.animState.get(url);
      if (st === 'ready') out.set(w.id, url);
      else if (!st) this.predecode(url);
    }
    return out;
  }

  private predecode(url: string): void {
    this.animState.set(url, 'loading');
    if (this.animState.size > 64) {
      const oldest = this.animState.keys().next().value;
      if (oldest !== undefined) this.animState.delete(oldest);
    }
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    img.decode().then(
      () => {
        this.animState.set(url, 'ready');
        this.controller.kick();
      },
      () => this.animState.set(url, 'failed'),
    );
  }

  private async copyWork(w: Work): Promise<void> {
    const file = w.path!;
    let url = assetUrl(file);
    if (imageKind(file) === 'convert') {
      this.toast.show(t('toast.copying'), true);
      const { mtime, size } = this.service.fileInfo(w.id);
      url = assetUrl(await makeDisplay(file, mtime, size, true));
    }
    await copyImage(url, w.width && w.height ? { w: w.width, h: w.height } : undefined);
  }

  private thumbCapsFor(vw: number, vh: number): ThumbCaps {
    const key = `${vw}x${vh}`;
    if (key === this.capsKey) return this.caps;
    const r = this.info.root.getBoundingClientRect();
    if (r.width <= 0) return thumbCaps(vw, vh, vw);
    this.capsKey = key;
    this.caps = thumbCaps(vw, vh, r.left);
    return this.caps;
  }

  private turnPage(dir: 1 | -1): void {
    const p = this.lastPage;
    if (!p || p.pages <= 1) return;
    const next = clamp(p.page + dir, 0, p.pages - 1);
    if (next === p.page) return;
    this.pageSel = next;
    this.m.pg = 0;
    this.m.pgV = 0;
    this.ui.hoverThumb = null;
    this.controller.kick();
  }

  private monthJump(dir: 1 | -1): void {
    const works = this.lib.works;
    if (!works.length) return;
    this.controller.go(monthJump(works.map((w) => w.date), this.controller.targetIndex(), dir));
  }

  private persist(): void {
    this.service.save(this.full);
    this.scheduleArtikitFeed();
  }

  private scheduleArtikitFeed(): void {
    if (!this.service.desktop) return;
    window.clearTimeout(this.artikitTimer);
    this.artikitTimer = window.setTimeout(() => {
      if (this.loading) return;
      const { feed, thumbs } = buildFeed(this.full, this.boards.boards, (id) => this.service.fileInfo(id));
      publishArtikitFeed(feed, thumbs).catch((err) => logError(`写 Artikit 作品摘要失败: ${String(err)}`));
    }, 4000);
  }

  private followArtikitLink(l: ArtikitLink): void {
    if (this.loading) {
      this.artikitLink = l;
      return;
    }
    if (l.verb === 'open-board') {
      const b = findFeedBoard(this.boards.boards, l.target);
      if (b) this.openBoard(b.id);
      return;
    }
    const w = findFeedWork(this.full.works, l.target);
    if (!w) return;
    if (l.verb === 'pin-work') {
      void this.openWorkReference(w);
      return;
    }
    if (this.boardView.isOpen) this.closeBoard();
    this.goToWork(w);
  }

  private persistSoon(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = 0;
      this.persist();
    }, 800);
  }

  private scheduleUpdateChecks(): void {
    if (!this.service.desktop) return;
    void updateProbeMode().then((mode) => {
      if (mode) void this.runUpdateProbe(mode);
      else window.setTimeout(auto, AUTO_CHECK_DELAY);
    });
    const auto = () => {
      if (prefs().autoUpdate) void this.updater.check();
    };
    window.setInterval(auto, AUTO_CHECK_EVERY);
    let was = prefs().autoUpdate;
    onPrefsChange((p) => {
      if (p.autoUpdate && !was) auto();
      was = p.autoUpdate;
    });
  }

  private async runUpdateProbe(mode: string): Promise<void> {
    const log = (m: string) => logInfo(`[更新自测] ${m}`);
    log(`模式 ${mode}`);
    const off = this.updater.subscribe((s) => {
      if (s.kind === 'downloading') {
        const p = percentOf(s.got, s.total);
        if (p === null || p % 25 === 0) log(`下载中 ${s.got} / ${s.total ?? '?'} 字节`);
      } else {
        log(JSON.stringify(s));
      }
    });
    await this.updater.check(true);
    const s = this.updater.state;
    if (s.kind === 'available' && mode !== 'check') {
      await this.updater.install(mode !== 'install');
      if (this.updater.state.kind === 'available') log('下载完成，签名校验通过（没有安装）');
    }
    log('结束');
    off();
  }

  private onUpdate = (s: UpdateState): void => {
    this.menu.setUpdate(s);
    this.about.setUpdate(s);
    const install = () => void this.updater.install();
    if (shouldAnnounce(s, announcedVersion()) && s.kind === 'available') {
      markAnnounced(s.version);
      this.toast.show(t('update.toast', { version: s.version }), { action: { label: t('update.now'), run: install } });
    } else if (s.kind === 'downloading') {
      const p = percentOf(s.got, s.total);
      this.toast.show(p === null ? t('update.downloadingPlain') : t('update.downloading', { p }), true);
    } else if (s.kind === 'installing') {
      this.toast.show(t('update.restarting'), true);
    } else if (s.kind === 'failed' && s.stage === 'install') {
      this.toast.show(t('update.failed', { msg: s.msg }), { action: { label: t('update.retry'), run: install } });
    }
  };

  private flushSave(): void {
    if (!this.saveTimer) return;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    this.persist();
  }

  private target(): Work | undefined {
    return this.lib.works[this.controller.targetIndex()];
  }

  private startEdit = (): void => {
    if (!this.target()) return;
    if (!this.ui.editing) {
      this.editSnapshot = snapshotEdit(this.lib);
      this.editDirty = false;
    }
    this.ui.editing = true;
    this.ui.touched = true;
    this.render();
    this.info.focusInput();
    this.controller.kick();
  };

  private edited(): void {
    if (this.editSnapshot) this.editDirty = editChanged(this.editSnapshot, this.lib);
    this.persistSoon();
    this.controller.kick();
  }

  private retitle = (title: string): void => {
    if (!this.target()) return;
    setCustomTitle(this.lib, this.controller.targetIndex(), title);
    this.edited();
  };

  private rename = (name: string): void => {
    const w = this.target();
    if (!w) return;
    renameSeries(this.lib, w.series, name);
    this.edited();
  };

  private pick = (seriesId: string): void => {
    if (!this.target()) return;
    assignWork(this.lib, this.controller.targetIndex(), seriesId);
    this.membersDirty = true;
    this.usedSeries = null;
    this.edited();
  };

  private newSeries = (): void => {
    if (!this.target()) return;
    createSeries(this.lib, this.controller.targetIndex());
    this.indexSeries();
    this.edited();
  };

  private finishEdit = (): void => {
    const hadFocus = this.info.hasFocusInEditor();
    finalizeNames(this.lib);
    this.ui.editing = false;
    this.editSnapshot = null;
    this.editDirty = false;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    this.labelsVersion++;
    this.persist();
    if (this.wall.isOpen) this.wall.refresh(true);
    this.render();
    if (hadFocus) this.info.editButton.focus({ preventScroll: true });
    this.controller.kick();
  };

  private cancelEdit = (): void => {
    if (!this.ui.editing) return;
    if (this.editSnapshot) {
      restoreEdit(this.lib, this.editSnapshot);
      this.indexSeries();
    }
    this.finishEdit();
  };

  private rate(n: number, fromKey: boolean): void {
    const w = this.target();
    if (!w) return;
    const before = clampRating(w.rating);
    const next = fromKey ? clampRating(n) : toggleRating(before, n);
    if (next === before) return;
    if (next) w.rating = next;
    else delete w.rating;
    this.persistSoon();
    const msg = next ? t('rating.toast', { stars: '★'.repeat(next) + '☆'.repeat(5 - next), n: next }) : t('rating.cleared');
    this.hud.announce(msg);
    if (this.controller.magnified) this.toast.show(msg);
    if (this.wall.isOpen) this.wall.setRated();
    this.controller.kick();
  }

  setRatingFilter(min: number): void {
    const m = clampRating(min);
    if (m === this.ratingMin) return;
    if (m > 0 && !this.countMatches(this.full.works, m, this.colorFilter)) {
      this.toast.show(this.colorFilter ? t('filter.none') : t('rating.none', { n: m }));
      return;
    }
    this.refilter(() => (this.ratingMin = m));
    this.toast.show(m ? t('rating.filtered', { n: m, count: this.lib.works.length }) : t('rating.showAll'));
  }

  async setColorFilter(f: ColorFilter | null): Promise<void> {
    if (sameColorFilter(f, this.colorFilter)) return;
    const token = ++this.colorToken;
    if (!f) {
      this.colorIndex.cancel();
      this.refilter(() => (this.colorFilter = null));
      this.toast.show(t('color.showAll'));
      return;
    }
    if (this.colorIndex.missing(this.full.works).length) {
      const ok = await this.colorIndex.fill(this.full.works, (done, total) => {
        if (token === this.colorToken) this.toast.show(t('color.analyzing', { done, total }), true);
      });
      this.persistSoon();
      if (!ok || token !== this.colorToken) return;
    }
    const name = this.colorName(f);
    if (!this.countMatches(this.full.works, this.ratingMin, f)) {
      this.toast.show(this.ratingMin ? t('filter.none') : t('color.none', { name }));
      return;
    }
    this.refilter(() => (this.colorFilter = f));
    this.toast.show(t('color.filtered', { name, count: this.lib.works.length }));
  }

  private pickFilterColor(at?: { x: number; y: number }): void {
    const cur = this.colorFilter?.kind === 'hex' ? this.colorFilter.hex : '#3E7BD6';
    this.colorPicker.open({ name: '', color: cur }, at?.x ?? 300, at?.y ?? 52, {
      preview: () => {},
      commit: (hex) => void this.setColorFilter({ kind: 'hex', hex }),
      cancel: () => {},
    }, { range: 'full', title: 'color.filterMenu' });
  }

  private colorName(f: ColorFilter, inSentence = true): string {
    if (f.kind === 'family') return t(`colorf.${f.family}`);
    const hex = f.hex.toUpperCase();
    return inSentence && ['zh', 'zh-TW', 'ja'].includes(lang()) ? ` ${hex} ` : hex;
  }

  private refilter(change: () => void): void {
    if (this.ui.editing) this.finishEdit();
    const keep = this.target();
    change();
    this.lib = this.viewOf(this.full);
    const at = keep ? this.full.works.indexOf(keep) : 0;
    this.showView(viewIndexOf(this.full.works, this.lib.works, at), true);
    this.updateFilterChip();
    this.menu.refresh();
  }

  private updateFilterChip(): void {
    const on = this.ratingMin > 0;
    this.filterChip.hidden = !on;
    if (on) {
      this.filterChipText.textContent = `${this.ratingMin}+`;
      const label = t('rating.clearFilter', { n: this.ratingMin });
      this.filterChip.setAttribute('aria-label', label);
      this.filterChip.title = label;
    }
    const c = this.colorFilter;
    this.colorChip.hidden = !c;
    if (c) {
      const name = this.colorName(c);
      this.colorChipDot.style.background = c.kind === 'family' ? COLOR_FAMILIES.find((x) => x.key === c.family)!.hex : c.hex;
      this.colorChipText.textContent = this.colorName(c, false);
      const label = t('color.clearFilter', { name });
      this.colorChip.setAttribute('aria-label', label);
      this.colorChip.title = label;
    }
    const a = this.aiFilter;
    this.aiChip.hidden = !a;
    if (a) {
      this.aiChipText.textContent = a.label;
      const label = t('ai.clearFilter', { q: a.label });
      this.aiChip.setAttribute('aria-label', label);
      this.aiChip.title = label;
    }
  }

  private async analyzeColors(w: Work): Promise<SwatchAnalysis | null> {
    if (!w.path) {
      if (!w.shapes) return null;
      return { swatches: swatchesFromShapes(w.shapes, w.bg), subjectSwatches: subjectSwatchesFromShapes(w.shapes, w.bg) };
    }
    if (w.broken) return null;
    const svg = imageKind(w.path) === 'svg';
    const url = await this.ensureThumb(w);
    const px = svg ? await sampleSvg(url, 48) : await sampleImage(url, 48);
    return analyzeSwatches(px, 48, 48);
  }

  private syncAiScope(): void {
    if (!this.ai.status.supported) return;
    const items: AiScopeItem[] = [];
    for (const w of this.full.works) {
      if (!w.path || w.broken) continue;
      const { mtime, size } = this.service.fileInfo(w.id);
      items.push({ id: w.id, path: w.path, mtime, size });
    }
    void this.ai.setScope(items).catch((e) => logError(`AI 搜图范围同步失败：${String(e)}`));
  }

  private aiExtra(): { heading: string; run: (q: string) => Promise<PaletteGroup | null> } | undefined {
    if (!this.ai.ready) return undefined;
    this.ai.warm();
    return {
      heading: t('ai.group'),
      run: async (q) => {
        const hits = await this.ai.search(q, AI_MAX);
        return hits && this.aiGroup(hits, 'text', t('ai.group'), {
          label: (n) => t('ai.onlyThese', { n }),
          all: (ids) => this.setAiFilter(q, ids),
          one: (w) => () => this.goToWork(w),
        });
      },
    };
  }

  private async aiGroup(
    hits: { id: string; score: number }[], kind: AiQueryKind, heading: string,
    act: { label: (n: number) => string; all: (ids: string[]) => void; one: (w: Work) => () => void; tag?: string },
  ): Promise<PaletteGroup | null> {
    const byId = this.worksById();
    const works = pickRelevant(hits.filter((h) => byId.has(h.id)), kind).map((h) => byId.get(h.id)!);
    if (!works.length) return null;
    const listed = works.slice(0, AI_LIST);
    const thumbs = await Promise.all(listed.map(async (w) => {
      try {
        const { mtime, size } = this.service.fileInfo(w.id);
        return assetUrl((await makeThumbnail(w.path!, mtime, size, MINI_EDGE)).path);
      } catch {
        return undefined;
      }
    }));
    const items: SearchItem[] = [];
    if (works.length > 1) {
      items.push({ kind: 'action', label: act.label(works.length), run: () => act.all(works.map((w) => w.id)) });
    }
    listed.forEach((w, i) => items.push({
      kind: 'work',
      label: displayTitle(w),
      sub: [w.date || t('date.unknown'), displayName(this.seriesOf(w))].join(' · '),
      thumb: thumbs[i],
      tag: act.tag ?? t('ai.tag'),
      run: act.one(w),
    }));
    const st = this.ai.status;
    const note = st.indexed < st.scope ? t('ai.indexingNote', { done: st.indexed, total: st.scope }) : '';
    return { heading, note, items };
  }

  private findSimilar(w: Work): void {
    if (!w.path) return;
    const { mtime, size } = this.service.fileInfo(w.id);
    const title = displayTitle(w);
    const heading = t('ai.similarHeading', { title });
    this.cmdPalette.open({
      initial: [],
      all: () => [...this.paletteSeries(), ...this.paletteWorks()],
      placeholder: t('ai.similarPlaceholder'),
      extra: this.aiExtra(),
      initialGroup: {
        heading,
        load: async () => {
          const hits = await this.ai.similar({ path: w.path!, mtime, size }, AI_MAX);
          return hits && this.aiGroup(hits, 'image', heading, {
            label: (n) => t('ai.onlyThese', { n: n + 1 }),
            all: (ids) => this.setAiFilter(t('ai.similarLabel', { title }), [w.id, ...ids]),
            one: (o) => () => this.goToWork(o),
          });
        },
      },
    });
  }

  private findSimilarForBoard(it: BoardItem): void {
    if (!it.path) return;
    const heading = t('ai.similarHeading', { title: it.title });
    const add = (works: Work[]) => {
      const n = this.boardView.addPhotos(works.map((w) => this.photoOf(w)));
      this.toast.show(n ? t('board.addedN', { n }) : t('board.already'));
    };
    this.cmdPalette.open({
      initial: [],
      all: () => [],
      placeholder: t('ai.similarPlaceholder'),
      initialGroup: {
        heading,
        load: async () => {
          const hits = await this.ai.similar({ path: it.path!, mtime: it.mtime ?? 0, size: it.size ?? 0 }, AI_MAX);
          if (!hits) return null;
          const byId = this.worksById();
          const on = new Set(this.boardView.board?.items.map((x) => x.path) ?? []);
          return this.aiGroup(hits.filter((h) => !on.has(byId.get(h.id)?.path)), 'image', heading, {
            label: (n) => t('ai.addAll', { n }),
            all: (ids) => add(ids.map((id) => byId.get(id)).filter((w): w is Work => !!w)),
            one: (w) => () => add([w]),
            tag: t('ai.addOne'),
          });
        },
      },
    });
  }

  private setAiFilter(label: string, ids: string[]): void {
    this.paletteGo(() => {
      this.refilter(() => (this.aiFilter = { label, ids: new Set(ids) }));
      this.toast.show(t('ai.filtered', { q: label, n: this.lib.works.length }));
    });
  }

  private clearAiFilter(): void {
    if (!this.aiFilter) return;
    this.refilter(() => (this.aiFilter = null));
    this.toast.show(t('ai.showAllDone'));
  }

  private async runAiProbe(): Promise<void> {
    const log = (m: string) => logInfo(`[AI 自测] ${m}`);
    const until = (ok: () => boolean, ms: number) => new Promise<boolean>((resolve) => {
      const t0 = Date.now();
      const timer = window.setInterval(() => {
        if (ok() || Date.now() - t0 > ms) {
          window.clearInterval(timer);
          resolve(ok());
        }
      }, 300);
    });
    const st = () => this.ai.status;
    log(`状态 ${JSON.stringify(st())}`);
    if (!st().supported) return log('这台电脑不支持，结束');
    if (!this.ai.ready) {
      const t0 = performance.now();
      let step = -1;
      const off = this.ai.onChange((s) => {
        const p = s.total ? Math.floor((s.got / s.total) * 4) : 0;
        if (s.phase === 'downloading' && p !== step) log(`下载中 ${s.got} / ${s.total}`);
        step = p;
      });
      this.ai.install();
      await until(() => this.ai.ready || (st().phase === 'missing' && !!st().error), 30 * 60_000);
      off();
      if (!this.ai.ready) return log(`下载失败：${st().error}`);
      log(`下载完成，用时 ${Math.round(performance.now() - t0)}ms`);
    }
    const t1 = performance.now();
    await until(() => st().scope > 0 && !st().indexing && st().indexed >= st().scope, 60 * 60_000);
    log(`索引 ${st().indexed} / ${st().scope}（范围里能算的），预览集共 ${this.full.works.length} 幅，用时 ${Math.round(performance.now() - t1)}ms`);
    const byId = this.worksById();
    const name = (id: string) => byId.get(id)?.fileName ?? id;
    for (const q of ['海边', '雨夜的街道', '人脸特写', 'a cat', '夕阳', 'snow']) {
      const t = performance.now();
      const hits = await this.ai.search(q, 5);
      log(`搜「${q}」${Math.round(performance.now() - t)}ms：${(hits ?? []).map((h) => `${name(h.id)} ${h.score.toFixed(3)}`).join('，')}`);
    }
    const w = this.full.works.find((x) => x.path && !x.broken);
    if (w) {
      const { mtime, size } = this.service.fileInfo(w.id);
      const t = performance.now();
      const hits = await this.ai.similar({ path: w.path!, mtime, size }, 5);
      log(`和 ${w.fileName} 相似 ${Math.round(performance.now() - t)}ms：${(hits ?? []).map((h) => `${name(h.id)} ${h.score.toFixed(3)}`).join('，')}`);
    }
    log('结束');
  }

  private removeAi(): void {
    if (this.aiFilter) this.refilter(() => (this.aiFilter = null));
    void this.ai.remove().then(
      () => this.toast.show(t('ai.removed')),
      (e) => this.toast.show(t('toast.actionFailed', { msg: String(e) })),
    );
  }

  private async originalUrl(w: Work): Promise<string | null> {
    if (!w.path || w.broken) return null;
    if (imageKind(w.path) === 'convert') {
      const { mtime, size } = this.service.fileInfo(w.id);
      return assetUrl(await makeDisplay(w.path, mtime, size, false));
    }
    return assetUrl(w.path);
  }

  private libraryWorkOf(it: BoardItem): Work | undefined {
    return this.full.works.find((w) => (it.path ? w.path === it.path : w.id === it.ref));
  }

  private locateWork(w: Work | undefined): void {
    if (!w) {
      this.toast.show(t('ref.notInLibrary'));
      return;
    }
    this.goToWork(w, false, true);
  }

  async openItemReference(it: BoardItem): Promise<void> {
    const lw = this.libraryWorkOf(it);
    if (lw) {
      await this.openWorkReference(lw);
      return;
    }
    const w = this.workOfItem(it);
    let src = '';
    if (it.path) {
      src = imageKind(it.path) === 'convert' ? assetUrl(await makeDisplay(it.path, it.mtime ?? 0, it.size ?? 0, false)) : assetUrl(it.path);
    }
    await this.openWorkReference(w, src);
  }

  async openWorkReference(w: Work, given?: string): Promise<void> {
    const src = given ?? (await this.originalUrl(w)) ?? '';
    if (!src && !this.service.desktop) {
      this.toast.show(t('ref.desktopOnly'));
      return;
    }
    const a = w.width && w.height ? w.width / w.height : 0.8;
    const long = 560;
    const width = a >= 1 ? long : long * a, height = a >= 1 ? long / a : long;
    const q = new URLSearchParams({ ref: 'work', src, title: displayTitle(w), w: String(w.width ?? 0), h: String(w.height ?? 0), key: w.path ?? w.id });
    await openReferenceWindow(q.toString(), width, height, displayTitle(w)).catch((err) =>
      this.toast.show(t('toast.actionFailed', { msg: String(err) })),
    );
  }

  boardList(): readonly Board[] {
    return this.boards.boards;
  }

  async openBoardReference(id: string): Promise<void> {
    const b = this.boards.byId(id);
    if (!b) return;
    await this.boards.flush();
    const q = new URLSearchParams({ ref: 'board', id, title: b.name });
    await openReferenceWindow(q.toString(), 720, 520, b.name).catch((err) =>
      this.toast.show(t('toast.actionFailed', { msg: String(err) })),
    );
  }

  private worksById(): Map<string, Work> {
    if (this.idMapFor !== this.full.works) {
      this.idMap = new Map(this.full.works.map((w) => [w.id, w]));
      this.idMapFor = this.full.works;
    }
    return this.idMap;
  }

  private idMap = new Map<string, Work>();
  private idMapFor: readonly Work[] | null = null;

  private partner(w: Work): Work | null {
    return w.pair ? partnerOf(this.worksById(), w) : null;
  }

  private partnerCached(w: Work): boolean {
    return !!this.partner(w);
  }

  openCompareFor(w: Work): void {
    const p = this.partner(w);
    if (p) this.showCompare(w, p);
    else this.pickPartner(w);
  }

  private showCompare(a: Work, b: Work): void {
    if (this.ui.editing) this.finishEdit();
    if (this.controller.fullscreen) this.controller.toggleFullscreen();
    this.root.classList.add('is-comparing');
    this.compare.show(a, b);
  }

  private closeCompare(): void {
    if (!this.compare.isOpen) return;
    this.compare.hide();
    this.root.classList.remove('is-comparing');
    const a = document.activeElement;
    if (!a || a === document.body) this.stage.section.focus({ preventScroll: true });
    this.controller.kick();
  }

  private pickPartner(w: Work): void {
    const item = (o: Work): SearchItem => ({
      kind: 'work',
      label: displayTitle(o),
      sub: [o.date || t('date.unknown'), displayName(this.seriesOf(o))].join(' · '),
      keywords: o.fileName ?? '',
      run: () => {
        pairWorks(this.worksById(), w, o);
        this.persistSoon();
        this.controller.kick();
        this.showCompare(w, o);
        this.toast.show(t('compare.paired'));
      },
    });
    const others = this.full.works.filter((o) => o !== w);
    const ts = w.ts ?? 0;
    const sameSeries = others
      .filter((o) => o.series === w.series)
      .sort((a, b) => Math.abs((b.ts ?? 0) - ts) - Math.abs((a.ts ?? 0) - ts))
      .slice(0, 40);
    this.cmdPalette.open({
      initial: sameSeries.map(item),
      all: () => others.map(item),
      placeholder: t('compare.pick', { title: displayTitle(w) }),
    });
  }

  private unpairWork(w: Work): void {
    unpair(this.worksById(), w);
    this.persistSoon();
    this.controller.kick();
    this.toast.show(t('compare.unpaired'));
  }

  openCalendar(): void {
    if (this.calendar.isOpen) return;
    this.wall.closePeek(true);
    if (this.exporter.isOpen) this.closeExport();
    if (this.boardView.isOpen) this.closeBoard();
    if (this.ui.editing) this.finishEdit();
    if (this.controller.fullscreen) this.controller.toggleFullscreen();
    if (this.controller.magnified) this.controller.magnify(false);
    this.root.classList.add('is-calendar');
    this.calendar.show();
  }

  private closeCalendar(): void {
    if (this.yearExporter.isOpen) this.closeYearExport();
    if (!this.calendar.isOpen) return;
    this.calendar.hide();
    this.root.classList.remove('is-calendar');
    const a = document.activeElement;
    if (!a || a === document.body) this.stage.section.focus({ preventScroll: true });
    this.controller.kick();
  }

  private openYearExport(session: YearExportSession): void {
    if (this.yearExporter.isOpen) return;
    this.root.classList.add('is-year-export');
    this.yearExporter.show(session);
  }

  private closeYearExport(): void {
    if (!this.yearExporter.isOpen) return;
    this.yearExporter.hide();
    this.root.classList.remove('is-year-export');
    this.calendar.refresh();
  }

  openExport(board?: string, picked?: readonly Work[]): void {
    if (this.exporter.isOpen) return;
    this.wall.closePeek(true);
    if (!board && this.boardView.isOpen) board = this.boardView.board?.id;
    if (this.boardView.isOpen) this.closeBoard();
    if (this.calendar.isOpen) this.closeCalendar();
    if (this.ui.editing) this.finishEdit();
    if (this.controller.fullscreen) this.controller.toggleFullscreen();
    if (this.controller.magnified) this.controller.magnify(false);
    this.root.classList.add('is-export');
    this.exporter.show({ board, picked });
  }

  private closeExport(): void {
    if (!this.exporter.isOpen) return;
    this.exporter.hide();
    this.root.classList.remove('is-export');
    const a = document.activeElement;
    if (!a || a === document.body) this.stage.section.focus({ preventScroll: true });
    this.controller.kick();
  }

  exportBytes(works: readonly Work[], patch: Partial<ExportSaved>): Promise<Uint8Array> {
    return this.exporter.render(works, { ...this.exporter.settings, ...patch });
  }

  private async ensureThumb(w: Work): Promise<string> {
    if (w.thumb) return w.thumb;
    const { mtime, size } = this.service.fileInfo(w.id);
    const r = await makeThumbnail(w.path!, mtime, size);
    const url = assetUrl(r.path);
    w.thumb = url;
    if (r.color) w.bg = r.color;
    return url;
  }

  private async loadArtikitActivity(): Promise<Map<string, number> | null> {
    if (!this.service.desktop) return null;
    try {
      const raw = await readArtikitActivity();
      return raw ? aggregateArtikitDays(raw) : null;
    } catch {
      return null;
    }
  }

  private async thumbOfWork(w: Work): Promise<string | null> {
    if (!w.path || w.broken) return null;
    if (w.thumb) return w.thumb;
    if (!this.service.desktop) return null;
    if (imageKind(w.path) === 'svg') return assetUrl(w.path);
    try {
      return await this.ensureThumb(w);
    } catch {
      return null;
    }
  }

  private async thumbOfFile(file: { filePath: string; mtime?: number; size?: number }): Promise<string | null> {
    if (!file.filePath) return null;
    if (/^(data:|blob:|https?:)/.test(file.filePath)) return file.filePath;
    if (!this.service.desktop) return null;
    if (imageKind(file.filePath) === 'svg') return assetUrl(file.filePath);
    try {
      const r = await makeThumbnail(file.filePath, file.mtime ?? 0, file.size ?? 0);
      return assetUrl(r.path);
    } catch {
      return null;
    }
  }

  private async loadNaturalImageUrl(url: string): Promise<LoadedPosterImage | null> {
    try {
      if (url.startsWith('data:')) {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        await img.decode();
        return { img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
      }
      const res = await fetch(url);
      if (!res.ok) return null;
      const blob = await res.blob();
      if (blob.type === 'image/svg+xml' || /\.svg(\?|$)/i.test(url)) {
        const blobUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.decoding = 'async';
        img.src = blobUrl;
        try {
          await img.decode();
        } catch (err) {
          URL.revokeObjectURL(blobUrl);
          throw err;
        }
        return { img, width: img.naturalWidth || 1000, height: img.naturalHeight || 1000, close: () => URL.revokeObjectURL(blobUrl) };
      }
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return { img: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      return null;
    }
  }

  private pickWebImageFile(): Promise<File | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      let done = false;
      const finish = (file: File | null) => {
        if (done) return;
        done = true;
        resolve(file);
      };
      input.addEventListener('change', () => finish(input.files?.[0] ?? null));
      input.addEventListener('cancel', () => finish(null));
      window.addEventListener('focus', () => window.setTimeout(() => finish(input.files?.[0] ?? null), 400), { once: true });
      input.click();
    });
  }

  private async pickExternalImage(): Promise<ExternalImagePick | null> {
    if (this.service.desktop) {
      try {
        const path = await pickSingleImage();
        if (!path) return null;
        const scanned = await scanSources([{ path, kind: 'file' }], {});
        const item = scanned.items[0];
        const fileName = item?.fileName ?? path.split(/[\\/]/).pop() ?? path;
        const mtime = item?.mtime ?? 0;
        const size = item?.size ?? 0;
        const thumb = imageKind(path) === 'svg' ? null : await makeThumbnail(path, mtime, size).catch(() => null);
        return { filePath: path, fileName, mtime, size, width: item?.width, height: item?.height, color: thumb?.color ?? undefined };
      } catch (err) {
        this.toast.show(t('import.failed', { msg: String(err) }));
        return null;
      }
    }
    const file = await this.pickWebImageFile();
    if (!file) return null;
    const objUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = objUrl;
      await img.decode();
      const nw = img.naturalWidth || 1;
      const nh = img.naturalHeight || 1;
      const maxEdge = 1600;
      const scale = Math.min(1, maxEdge / Math.max(nw, nh));
      const cw = Math.max(1, Math.round(nw * scale));
      const ch = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, cw, ch);
      const dataUrl = canvas.toDataURL('image/webp', 0.88);
      return { filePath: dataUrl, fileName: file.name, width: nw, height: nh };
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  private async pickAvatar(): Promise<string | null> {
    let loaded: LoadedPosterImage | null = null;
    let revokeUrl = '';
    try {
      if (this.service.desktop) {
        const path = await pickSingleImage();
        if (!path) return null;
        const scanned = await scanSources([{ path, kind: 'file' }], {});
        const item = scanned.items[0];
        const url = await this.thumbOfFile({ filePath: path, mtime: item?.mtime, size: item?.size });
        if (!url) return null;
        loaded = await this.loadNaturalImageUrl(url);
      } else {
        const file = await this.pickWebImageFile();
        if (!file) return null;
        revokeUrl = URL.createObjectURL(file);
        const img = new Image();
        img.decoding = 'async';
        img.src = revokeUrl;
        await img.decode();
        loaded = { img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
      }
      if (!loaded || loaded.width <= 0 || loaded.height <= 0) return null;
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const g = canvas.getContext('2d');
      if (!g) return null;
      const scale = Math.max(size / loaded.width, size / loaded.height);
      const sw = size / scale;
      const sh = size / scale;
      const sx = (loaded.width - sw) / 2;
      const sy = (loaded.height - sh) / 2;
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(loaded.img, sx, sy, sw, sh, 0, 0, size, size);
      const webp = canvas.toDataURL('image/webp', 0.86);
      return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
    } catch {
      return null;
    } finally {
      loaded?.close();
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    }
  }

  openPalette(): void {
    if (this.picker.active) return;
    if (this.menu.isOpen) this.menu.close();
    if (this.ctxMenu.isOpen) this.ctxMenu.close(false);
    const actions = this.paletteActions();
    const sets = this.setInfos().filter((s) => !s.current).map((s): SearchItem => ({
      kind: 'set', label: s.name, sub: t('pill.count', { n: s.count }),
      run: () => this.paletteGo(() => this.switchSet(s.id)),
    }));
    const boards = this.boardInfos().map((b): SearchItem => ({
      kind: 'board', label: b.name, sub: t('board.count', { n: b.count }),
      run: () => this.openBoard(b.id),
    }));
    this.cmdPalette.open({
      initial: [...actions.filter((a) => a.featured).map((a) => a.item), ...sets, ...boards],
      all: () => [...actions.map((a) => a.item), ...this.paletteSeries(), ...sets, ...boards, ...this.paletteWorks()],
      extra: this.aiExtra(),
    });
  }

  private paletteGo(fn: () => void): void {
    if (this.boardView.isOpen) this.closeBoard();
    this.closeWallNow();
    fn();
    const a = document.activeElement;
    if (!a || a === document.body) this.stage.section.focus({ preventScroll: true });
  }

  private goToWork(w: Work, seriesView = false, snap = false): void {
    this.paletteGo(() => {
      if (this.ui.editing) this.finishEdit();
      let i = this.lib.works.indexOf(w);
      if (i < 0 && this.filtering) {
        this.colorIndex.cancel();
        this.colorToken++;
        this.refilter(() => {
          this.ratingMin = 0;
          this.colorFilter = null;
          this.aiFilter = null;
        });
        this.toast.show(t('filter.showAll'));
        i = this.lib.works.indexOf(w);
      }
      if (i < 0) return;
      if (snap) {
        this.controller.snapTo(i);
        return;
      }
      this.controller.go(i);
      const c = this.controller;
      if (seriesView) c.setCamera({ zoomT: 1, magT: 0, fsT: 0 });
      else if (c.inSeries) c.setCamera({ zoomT: 0, magT: 0, fsT: 0 });
    });
  }

  private paletteWorks(): SearchItem[] {
    return this.full.works.map((w) => ({
      kind: 'work',
      label: displayTitle(w),
      sub: [w.date || t('date.unknown'), displayName(this.seriesOf(w)), w.rating ? '★'.repeat(w.rating) : '']
        .filter(Boolean)
        .join(' · '),
      keywords: `${w.fileName ?? ''} ${w.customTitle ? w.title : ''}`,
      run: () => this.goToWork(w),
    }));
  }

  private paletteSeries(): SearchItem[] {
    const latest = new Map<string, Work>();
    const count = new Map<string, number>();
    for (const w of this.full.works) {
      latest.set(w.series, w);
      count.set(w.series, (count.get(w.series) ?? 0) + 1);
    }
    return this.lib.series
      .filter((s) => latest.has(s.id))
      .map((s) => ({
        kind: 'series' as const,
        label: displayName(s),
        sub: t('pill.count', { n: count.get(s.id) ?? 0 }),
        run: () => this.goToWork(latest.get(s.id)!, true),
      }));
  }

  private paletteActions(): { item: SearchItem; featured?: boolean }[] {
    const act = (label: string, run: () => void, o: { keywords?: string; shortcut?: string; sub?: string } = {}) =>
      ({ kind: 'action' as const, label, run, ...o });
    const out: { item: SearchItem; featured?: boolean }[] = [];
    const add = (item: SearchItem, featured = false) => out.push({ item, featured });
    const desktop = this.service.desktop;
    const has = this.lib.works.length > 0;
    if (desktop) {
      add(act(t('palette.importFiles'), () => void this.importTo('files', this.service.current.id), { keywords: 'import open' }), true);
      add(act(t('palette.importFolder'), () => void this.importTo('folder', this.service.current.id), { keywords: 'import folder' }), true);
    }
    if (this.ratingMin > 0) add(act(t('rating.showAll'), () => this.setRatingFilter(0), { keywords: 'rating star filter' }), true);
    for (let n = 5; n >= 1; n--) {
      if (n === this.ratingMin) continue;
      add(act(t('rating.filterAtLeast', { n }), () => this.setRatingFilter(n), { keywords: `rating star filter ${'★'.repeat(n)}` }), n === 3 && this.ratingMin === 0);
    }
    if (this.colorFilter) add(act(t('color.showAll'), () => void this.setColorFilter(null), { keywords: 'color colour filter' }), true);
    if (this.aiFilter) add(act(t('ai.showAll'), () => this.clearAiFilter(), { keywords: 'ai scene filter' }), true);
    for (const f of COLOR_FAMILIES) {
      const name = t(`colorf.${f.key}`);
      add(act(t('color.filterFamily', { name }), () => void this.setColorFilter({ kind: 'family', family: f.key }), {
        keywords: `color colour ${f.key} ${t(`colorf.${f.key}`, undefined, 'en')}`,
      }));
    }
    add(act(t('color.pickAny'), () => this.pickFilterColor(), { keywords: 'color colour picker filter' }));
    if (has && !this.wall.isOpen) add(act(t('wall.open'), () => this.openWall(), { shortcut: 'W', keywords: 'wall grid masonry waterfall overview all' }), true);
    if (this.wall.isOpen) add(act(t('wall.back'), () => this.wall.leave(), { shortcut: 'Esc', keywords: 'wall timeline back' }), true);
    if (has) {
      for (const k of CHECK_KINDS) {
        add(act(t(`check.${k}`), () => this.toggleCheck(k), {
          shortcut: CHECK_KEYS[k], sub: t(this.checks[k] ? 'palette.on' : 'palette.off'), keywords: `check ${k}`,
        }), true);
      }
      add(act(t('palette.first'), () => this.paletteGo(() => this.controller.go(0)), { keywords: 'first oldest' }));
      add(act(t('palette.latest'), () => this.paletteGo(() => this.controller.go(this.lib.works.length - 1)), { keywords: 'last latest newest' }));
      add(act(t('palette.fullscreen'), () => this.paletteGo(() => this.controller.toggleFullscreen()), { shortcut: 'F11', keywords: 'fullscreen' }));
    }
    add(act(t('palette.reduceTransparency'), () => toggleReduceTransparency(), {
      sub: t(transparencyReduced() ? 'palette.on' : 'palette.off'), keywords: 'transparency glass accessibility',
    }));
    for (const p of ['light', 'dark', 'system'] as const) {
      add(act(t('palette.theme', { mode: t(`theme.${p}`) }), () => setThemePref(p), { keywords: 'theme color scheme dark light' }));
    }
    if (desktop) add(act(t('view.refresh'), () => void this.refresh(), { shortcut: 'F5', keywords: 'refresh rescan' }));
    add(act(t('sets.new').replace(/^\+\s*/, ''), this.newSet, { keywords: 'new collection set' }));
    add(act(t('board.new'), this.newBoard, { keywords: 'new mood board' }));
    add(act(t('calendar.title'), () => this.openCalendar(), { keywords: 'calendar year review heatmap stats' }), true);
    add(act(t('export.menu'), () => this.openExport(), { keywords: 'export save long image collage grid pdf portfolio share' }), true);
    if (this.boardView.isOpen && this.boardView.board) {
      const id = this.boardView.board.id;
      add(act(t('export.boardMenu'), () => this.openExport(id), { keywords: 'export save mood board image' }), true);
    }
    const cur = this.target();
    if (cur) {
      const p = this.partner(cur);
      if (p) add(act(t('compare.openWith', { title: displayTitle(p) }), () => this.showCompare(cur, p), { keywords: 'compare redraw before after' }), true);
      add(act(t('compare.pickMenu'), () => this.pickPartner(cur), { keywords: 'compare redraw before after pair' }));
      add(act(t('ref.open'), () => void this.openWorkReference(cur), { keywords: 'reference pin always on top window float' }));
    }
    if (this.boardView.isOpen && this.boardView.board) {
      const id = this.boardView.board.id;
      add(act(t('ref.openBoard'), () => void this.openBoardReference(id), { keywords: 'reference pin always on top window float board' }), true);
    }
    add(act(t('about.menu'), () => void this.about.open(), { keywords: 'about version update' }));
    return out;
  }

  toggleCheck(k: CheckKind): void {
    this.checks = toggleCheck(this.checks, k);
    this.applyChecks();
    const name = t(`check.${k}`);
    this.toast.show(this.checks[k] ? t('check.toastOn', { name, key: CHECK_KEYS[k] }) : t('check.toastOff', { name }));
  }

  private clearChecks(): void {
    if (!anyCheck(this.checks)) return;
    this.checks = { ...NO_CHECKS };
    this.applyChecks();
    this.toast.show(t('check.allOff'));
  }

  private applyChecks(): void {
    for (const k of CHECK_KINDS) this.root.classList.toggle(`check-${k}`, this.checks[k]);
    this.root.classList.toggle('has-checks', anyCheck(this.checks));
    this.checkBar.set(this.checks);
    this.updateCheckChip();
    this.menu.refresh();
  }

  private updateCheckChip(): void {
    const on = CHECK_KINDS.filter((k) => this.checks[k]);
    this.checkChip.hidden = !on.length;
    if (!on.length) return;
    this.checkChipIcons.replaceChildren(...on.map((k) => svgIcon(CHECK_ICONS[k], 14)));
    const label = t('check.clearAll', { names: on.map((k) => t(`check.${k}`)).join(t('list.sep')) });
    this.checkChip.setAttribute('aria-label', label);
    this.checkChip.title = label;
  }

  private boardCheckKey(e: KeyboardEvent): boolean {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return false;
    const target = e.target as HTMLElement | null;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable) return false;
    if (target?.closest?.('.menu-panel, .ctx-menu, .popover, .palette')) return false;
    if (this.picker.active || this.cmdPalette.isOpen || this.confirmDialog.isOpen || this.menu.isOpen) return false;
    const c = checkFromKey(e.key);
    if (!c) return false;
    e.preventDefault();
    this.toggleCheck(c);
    return true;
  }

  private shortcutAllowed(e: KeyboardEvent): boolean {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return false;
    const target = e.target as Element | null;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return false;
    if (target?.closest?.('.menu-panel, .ctx-menu, .about-dialog, .popover, .palette')) return false;
    if (this.blockKeys() || this.menu.isOpen || this.ui.editing) return false;
    return !this.loading && this.lib.works.length > 0;
  }

  private openWorkMenu(index: number, x: number, y: number, extra: CtxItem[] = []): void {
    const w = this.lib.works[index];
    if (!w) return;
    const file = this.service.desktop && w.path ? w.path : null;
    const items: CtxItem[] = [{ caption: displayTitle(w) }, ...extra];
    if (file) {
      const fail = (err: unknown) => this.toast.show(t('toast.actionFailed', { msg: String(err) }));
      const saveAs = (src: string) => () =>
        void saveImageAs(src).then((to) => {
          if (to) this.toast.show(t('toast.saved', { name: to.split(/[\\/]/).pop() ?? to }));
        }, fail);
      items.push(
        {
          label: t('ctx.copyImage'),
          icon: ICON_COPY,
          run: () => void this.copyWork(w).then(() => this.toast.show(t('toast.copied')), fail),
        },
        { label: t('ctx.saveAs'), icon: ICON_DOWNLOAD, run: saveAs(file) },
      );
      if (w.raw) items.push({ label: t('ctx.saveRawAs'), icon: ICON_DOWNLOAD, run: saveAs(w.raw) });
      items.push({ label: t('ctx.reveal'), icon: ICON_FOLDER, run: () => void revealInFolder(file).catch(fail) }, 'divider');
    }
    items.push({ label: t('ref.open'), icon: ICON_PIN, run: () => void this.openWorkReference(w) });
    if (this.ai.ready && w.path && !w.broken) items.push({ label: t('ai.similar'), icon: ICON_SPARKLE, run: () => this.findSimilar(w) });
    const p = this.partner(w);
    if (p) items.push({ label: t('compare.openWith', { title: displayTitle(p) }), icon: ICON_COMPARE, run: () => this.showCompare(w, p) });
    items.push({ label: t('compare.pickMenu'), icon: ICON_COMPARE, run: () => this.pickPartner(w) });
    if (p) items.push({ label: t('compare.unpair'), icon: ICON_REMOVE, run: () => this.unpairWork(w) });
    items.push('divider');
    items.push({ label: t('ctx.removeWork'), icon: ICON_TRASH, danger: true, run: () => this.removeWorkAt(index) });
    this.ctxMenu.show(items, x, y, t('ctx.label', { name: displayTitle(w) }));
  }

  private openSeriesMenu(seriesId: string, x: number, y: number): void {
    const s = this.seriesById.get(seriesId);
    const name = s ? displayName(s) : t('series.unassigned');
    const items: CtxItem[] = [{ caption: name }];
    if (s) {
      items.push(
        { label: t('ctx.renameSeries'), icon: ICON_PENCIL, run: () => this.renameSeriesAt(s, x, y) },
        { label: t('ctx.recolorSeries'), icon: ICON_PALETTE, run: () => this.recolorSeriesAt(s, x, y) },
        'divider',
      );
    }
    if (seriesId !== UNSORTED_ID) {
      items.push({ label: t('ctx.deleteSeriesKeep'), icon: ICON_REMOVE, run: () => this.deleteSeriesById(seriesId, false) });
    }
    items.push({ label: t('ctx.deleteSeriesAll'), icon: ICON_TRASH, danger: true, run: () => this.deleteSeriesById(seriesId, true) });
    this.ctxMenu.show(items, x, y, t('ctx.label', { name }));
  }

  private patchEditSnapshot(id: string, patch: Partial<Series>): void {
    const s = this.editSnapshot?.series.find((x) => x.id === id);
    if (s) Object.assign(s, patch);
  }

  private renameSeriesAt(s: Series, x: number, y: number): void {
    this.renamePop.open({ name: displayName(s), color: s.color }, x, y, (name) => {
      renameSeries(this.lib, s.id, name);
      this.patchEditSnapshot(s.id, { name: s.name });
      this.info.refreshEditor();
      this.labelsVersion++;
      this.persist();
      this.controller.kick();
    });
  }

  private recolorSeriesAt(s: Series, x: number, y: number): void {
    const original = s.color;
    this.colorPicker.open({ name: displayName(s), color: s.color }, x, y, {
      preview: (hex) => {
        s.color = hex;
        this.controller.kick();
      },
      commit: (hex) => {
        s.color = hex;
        this.patchEditSnapshot(s.id, { color: hex });
        this.persist();
        this.controller.kick();
      },
      cancel: () => {
        s.color = original;
        this.controller.kick();
      },
    });
  }

  private snapshotForUndo(): UndoSnapshot {
    if (this.ui.editing) this.finishEdit();
    finalizeNames(this.lib);
    return {
      works: this.full.works,
      viewWorks: this.lib.works,
      seriesOf: new Map(this.full.works.map((w) => [w.id, w.series])),
      series: this.full.series.map((s) => ({ ...s })),
      removed: [],
      focusId: this.target()?.id,
    };
  }

  private focusAfter(old: readonly Work[], focusId: string | undefined, gone: ReadonlySet<string>): number {
    const works = this.lib.works;
    if (!works.length) return 0;
    const at = Math.max(0, old.findIndex((w) => w.id === focusId));
    const keep = old.slice(at).find((w) => !gone.has(w.id)) ?? old.slice(0, at).reverse().find((w) => !gone.has(w.id));
    return keep ? Math.max(0, works.findIndex((w) => w.id === keep.id)) : 0;
  }

  private afterRemoval(focus: number): void {
    const hadFocus = !this.wall.isOpen && this.root.contains(document.activeElement) && document.activeElement !== this.stage.section;
    this.showView(focus, true);
    if (this.wall.isOpen) this.wall.refresh(true);
    this.render();
    if (hadFocus) this.stage.section.focus({ preventScroll: true });
  }

  private removeWorkAt(index: number): void {
    const w = this.lib.works[index];
    if (!w) return;
    const snap = this.snapshotForUndo();
    const removed = removeWorks(this.full, new Set([w.id]));
    if (this.lib !== this.full) removeWorks(this.lib, new Set(removed));
    snap.removed = removed;
    this.service.removeWorks(removed, this.full);
    this.afterRemoval(this.focusAfter(snap.viewWorks, snap.focusId, new Set(removed)));
    this.offerUndo(snap, t('toast.workRemoved', { title: displayTitle(w) }));
  }

  private deleteSeriesById(seriesId: string, withWorks: boolean): void {
    const s = this.seriesById.get(seriesId);
    const name = s ? displayName(s) : t('series.unassigned');
    const n = this.full.works.filter((w) => w.series === seriesId).length;
    const snap = this.snapshotForUndo();
    const removed = deleteSeries(this.full, seriesId, withWorks);
    if (withWorks && this.lib !== this.full) removeWorks(this.lib, new Set(removed));
    this.indexSeries();
    snap.removed = removed;
    if (withWorks) {
      this.service.removeWorks(removed, this.full);
      this.afterRemoval(this.focusAfter(snap.viewWorks, snap.focusId, new Set(removed)));
      this.offerUndo(snap, t('toast.seriesRemoved', { name, n }));
    } else {
      this.persist();
      this.labelsVersion++;
      this.controller.kick();
      this.offerUndo(snap, t('toast.seriesDeleted', { name, n }));
    }
  }

  private offerUndo(snap: UndoSnapshot, message: string): void {
    this.undo = snap;
    this.toast.show(message, { action: { label: t('toast.undo'), run: () => this.runUndo(snap) } });
  }

  private runUndo(snap: UndoSnapshot): void {
    if (this.undo !== snap) return;
    this.undo = null;
    if (this.ui.editing) this.finishEdit();
    this.full.works = snap.works;
    for (const w of this.full.works) w.series = snap.seriesOf.get(w.id) ?? w.series;
    this.full.series = snap.series.map((s) => ({ ...s }));
    this.lib = this.viewOf(this.full);
    this.indexSeries();
    this.service.restoreWorks(snap.removed, this.full);
    const focus = Math.max(0, this.lib.works.findIndex((w) => w.id === snap.focusId));
    this.afterRemoval(focus);
    this.toast.show(t('toast.undone'));
  }

  render(): void {
    const works = this.lib.works;
    const n = works.length;
    const m = this.m;
    const vw = window.innerWidth, vh = window.innerHeight;

    this.picker.render();
    this.boardView.render();
    const cover = this.boardView.covering;
    if (cover !== this.boardCover) {
      this.boardCover = cover;
      this.root.classList.toggle('is-board', cover);
    }
    if (cover) return;
    if (this.wall.isOpen) this.wall.refresh();

    const empty = n === 0;
    if (empty !== this.isEmpty) {
      this.isEmpty = empty;
      this.root.classList.toggle('is-empty', empty);
    }
    this.empty.set(empty, this.loading || this.importing);
    if (empty) {
      if (this.magClass) {
        this.magClass = false;
        this.root.classList.remove('is-mag');
      }
      this.stage.render({
        works, pos: 0, posV: 0, zoom: 0, zoomV: 0, press: m.press, ox: m.ox, oy: m.oy, mot: 0, cur: -1,
        members: [], fade: 1, hoverThumb: null, grabbing: false, reduced: this.controller.reduced, hiRes: null, mag: 0, fs: 0,
      });
      this.magnifier.render({ work: null, src: undefined, mag: 0, fs: 0, card: { cx: 0, cy: 0, w: 0, h: 0 }, frac: 0, vw, vh, animating: false });
      return;
    }

    const { cur, frac } = currentOf(m.pos, n);
    const wc = works[cur];
    const sc = this.seriesOf(wc);
    if (cur !== this.fsCur) {
      this.fsCur = cur;
      if (m.fzT !== 1 || m.fpxT !== 0 || m.fpyT !== 0) this.controller.resetFsView();
    }
    const series = this.membersOf(wc.series);
    if (cur !== this.pageCur) {
      this.pageCur = cur;
      this.pageSel = null;
    }
    const caps = this.thumbCapsFor(vw, vh);
    const pk = this.pageKey;
    if (!pk || pk.series !== series || pk.cur !== cur || pk.caps !== caps || pk.sel !== this.pageSel) {
      this.lastPage = thumbPage(series, cur, caps, this.pageSel);
      this.pageKey = { series, cur, caps, sel: this.pageSel };
    }
    const page = this.lastPage!;
    const fade = rowFade(frac);
    const zc = clamp(m.zoom, 0, 1);
    const mag = clamp(m.mag, 0, 1);

    this.requestHiRes(this.wall.isOpen && this.wall.peeking === null ? undefined : wc);
    const flipping = this.ui.axis === 'x' || Math.abs(m.pos - m.posT) > 0.002 || Math.abs(m.posV) > 0.05;
    this.palette.request(wc, flipping);
    if (this.thumbs && !this.wall.isOpen && (cur !== this.loaderCur || works !== this.loaderWorks || page.items !== this.loaderPage)) {
      this.loaderCur = cur;
      this.loaderWorks = works;
      this.loaderPage = page.items;
      this.thumbs.update(works, cur, zc > 0.01 ? page.items : []);
    }
    const anim = this.pickAnimated(works, cur, page.items, zc, mag);
    const moving =
      this.ui.axis !== null ||
      Math.abs(m.pos - m.posT) > 0.002 || Math.abs(m.posV) > 0.05 ||
      Math.abs(m.zoom - m.zoomT) > 0.002 || Math.abs(m.zoomV) > 0.05 ||
      Math.abs(m.mag - m.magT) > 0.002 || m.pg < 0.999;

    this.stage.render({
      works, pos: m.pos, posV: m.posV, zoom: m.zoom, zoomV: m.zoomV, press: m.press,
      ox: m.ox, oy: m.oy, mot: m.mot, cur, members: page.items, thumbTop: page.top, thumbIn: m.pg,
      fade, hoverThumb: this.ui.hoverThumb,
      grabbing: this.ui.axis !== null,
      reduced: this.controller.reduced,
      hiRes: this.hiRes,
      anim,
      animPlay: !moving,
      mag,
      fs: clamp(m.fs, 0, 1),
      lifted: this.carry?.hide ? { id: this.carry.hide, alpha: this.picker.cardAlpha.v } : null,
    });

    const art = artSize(aspectOf(wc));
    const p = paintingAt(cur - m.pos, { press: clamp(m.press, -0.2, 1.2), pxN: 0, pyN: 0, vel: 0 }, art);
    const card = p
      ? cardRect(p.x, p.y, art.w, art.h, p.s, stageUnit(vw, vh), cameraScale(m.zoom), vw, vh)
      : { cx: vw / 2, cy: vh / 2, w: 0, h: 0 };
    this.magnifier.render({
      work: wc,
      src: this.hiRes && this.hiRes.id === wc.id ? this.hiRes.url : (anim.get(wc.id) ?? wc.thumb),
      mag,
      fs: clamp(m.fs, 0, 1),
      card,
      frac,
      vw,
      vh,
      view: { z: m.fz, px: m.fpx, py: m.fpy },
      animating:
        Math.abs(m.mag - m.magT) > 1e-3 || Math.abs(m.magV) > 1e-3 || Math.abs(m.fs - m.fsT) > 1e-3 || Math.abs(m.fsV) > 1e-3 ||
        Math.abs(m.fz - m.fzT) > 1e-3 || Math.abs(m.fzV) > 1e-3,
    });
    if (this.zoomBadge.classList.contains('is-visible')) {
      const b = magnifyTargets(aspectOf(wc), vw, vh).full;
      this.zoomBadgeText.text(`${zoomPercent(m.fz, b.w, wc.width, window.devicePixelRatio || 1)}%`);
    }

    const uiOpacity = 1 - mag;
    const magOn = mag > 0.5;
    if (magOn !== this.magClass) {
      this.magClass = magOn;
      this.root.classList.toggle('is-mag', magOn);
    }
    this.infoFade.set('opacity', String(Math.round(uiOpacity * 1000) / 1000));
    this.infoFade.set('pointer-events', mag > 0.5 ? 'none' : 'auto');
    this.timelineFade.set('opacity', String(Math.round(uiOpacity * 1000) / 1000));
    this.timelineFade.set('pointer-events', mag > 0.5 ? 'none' : 'auto');

    this.hud.render({
      cur, n, zc, pos: m.pos, flipping,
      level: cameraLevel(m.zoom, m.mag),
      meterVisible: this.ui.axis === 'y',
      hintVisible: !this.ui.touched && mag < 0.01,
      header: {
        name: displayName(sc),
        color: sc.color,
        count: series.length,
        opacity: headerOpacity(zc, fade) * uiOpacity,
        page: page.page,
        pages: page.pages,
      },
    });

    let edit = null;
    if (this.ui.editing) {
      const ew = works[this.controller.targetIndex()];
      edit = {
        work: ew,
        series: this.seriesOf(ew),
        chips: this.seriesInUse().map((s) => ({
          id: s.id, name: displayName(s), color: s.color, selected: s.id === ew.series,
        })),
        dirty: this.editDirty,
      };
    }
    const index = Math.max(0, sortedIndexOf(series, cur)) + 1;
    this.info.render({
      work: wc, series: sc, count: series.length, index, frac, zoom: zc, edit, interactive: mag <= 0.5,
      paired: !!wc.pair && this.partnerCached(wc),
    });
    this.timeline.render({
      works, cur, pos: m.pos, vel: m.posV, labelsVersion: this.labelsVersion, members: series,
      seriesColor: wc.series === UNSORTED_ID ? null : sc.color,
    });

    if (cur !== this.announced) {
      if (this.announced >= 0) {
        this.hud.announce(
          t('announce', { title: displayTitle(wc), date: wc.date || t('date.unknown'), series: displayName(sc) }),
        );
      }
      this.announced = cur;
    }
  }
}
