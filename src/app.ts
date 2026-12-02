// 应用外壳：持有作品库和运动状态，组装各个视图，render() 把状态算成样式。
// 弹簧积分和输入处理在 Controller 里；render() 由 Controller 的 rAF 循环每帧调用一次。
// 2026-11-18：情绪板——长按中间那幅拖起（BoardPicker），拖进情绪板；情绪板画布（BoardView）盖在舞台上面。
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
import { AppMenu, type ImportKind, type SetInfo } from './view/menu';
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
  svgIcon, ICON_CLOSE, ICON_COMPARE, ICON_COPY, ICON_DOWNLOAD, ICON_PIN, ICON_FOLDER, ICON_PALETTE, ICON_PENCIL, ICON_REMOVE, ICON_SPARKLE, ICON_STAR,
  ICON_TRASH,
} from './view/dom';
import { clampRating, filterByRating, passes, ratingFromKey, toggleRating, viewIndexOf } from './engine/rating';
import { CHECK_KEYS, CHECK_KINDS, NO_CHECKS, anyCheck, checkFromKey, toggleCheck, type CheckKind, type CheckState } from './engine/checks';
import { CheckBar, CHECK_ICONS } from './view/check-bar';
import {
  COLOR_FAMILIES, matchesColor, sameColorFilter, swatchesFromShapes, swatchesOf, type ColorFilter, type Swatch,
} from './engine/swatches';
import { ColorIndex } from './data/color-index';
import { sampleImage, sampleSvg } from './data/palette-loader';
import { Palette, type PaletteGroup } from './view/palette';
import { AiSearch, type AiScopeItem } from './data/ai';
import { AI_LIST, AI_MAX, pickRelevant, type AiQueryKind } from './engine/ai-pick';
import { ConfirmDialog } from './view/confirm-dialog';
import { CalendarView } from './view/calendar';
import { ExportView, type Saved as ExportSaved } from './view/export-view';
import { loadExportImage } from './data/export-images';
import { CompareViewer } from './view/compare';
import { pairWorks, partnerOf, unpair } from './engine/compare';
import { drawYearPoster } from './view/year-poster';
import type { YearStats } from './engine/calendar';
import type { SearchItem } from './engine/search';
import { setThemePref } from './theme';
import { toggleReduceTransparency, transparencyReduced } from './transparency';
import { ColorPicker } from './view/series-color';
import { RenamePopover } from './view/series-rename';
import { installFocusOrder } from './view/focus-order';
import { BoardPicker, type BoardPreview, type PickMode, type PickTarget } from './view/board-picker';
import { BoardView } from './view/board/board-view';
import { BoardThumbs } from './view/board/board-thumbs';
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
  appVersion, assetUrl, classifyDropped, copyImage, diagnoseImage, logError, makeDisplay, makeThumbnail, onFileDrop, openExternal,
  MINI_EDGE, openReferenceWindow, pickFiles, pickFolders, revealInFolder, saveExport, saveImageAs, scanSources, setWindowFullscreen, updaterDeps, updateProbeMode, logInfo,
  onArtikitLink, onBoardsSaved, publishArtikitFeed, takeArtikitLink, type ArtikitLink,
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
  /** 情绪板（2026-11-18） */
  boards: BoardStore;
  initialIndex: number;
  /** 启动时还在扫描导入过的来源 */
  loading?: boolean;
  /** 加载当前预览集的作品（桌面版：重新扫描；浏览器调试：示例数据或空） */
  loadLibrary: () => Promise<Library>;
}

/** 在某一幅停留超过这么久才加载原图（HANDOFF §8） */
const HIRES_DWELL_MS = 300;
/** 缩略图加载失败后的重试间隔 */
const THUMB_RETRY_MS = [400, 1200];
/** 全屏时鼠标离顶边这么近，对应一侧的顶栏图标才浮出来 */
const REVEAL_ZONE_PX = 64;

const needsOriginal = (w: Work, magnified: boolean): boolean =>
  needsOriginalFor(w.width, w.height, window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, magnified);

const aspectOf = (w: Work): number | undefined => (w.width && w.height ? w.width / w.height : undefined);

const NO_MEMBERS: readonly number[] = [];

/** 拖起阵列里情绪板预览框的宽高比（和 styles.css 里 .pick-art 的 78% × 62% 一致） */
const PICK_ART_ASPECT = 0.78 / 0.62;

/** 右键删除前的作品库状态（撤销用）；都是全部作品（不管有没有按星筛选） */
interface UndoSnapshot {
  works: Work[];
  /** 删除前屏幕上的那一份（按星筛选时是筛选后的）：删除后停在哪一幅按它算 */
  viewWorks: Work[];
  seriesOf: Map<string, string>;
  series: Series[];
  /** 被标成“已移除”的作品 */
  removed: string[];
  /** 撤销后停在哪一幅 */
  focusId: string | undefined;
}

export class App {
  readonly root: HTMLElement;
  readonly m: Motion;
  readonly ui: UiState = { editing: false, touched: false, axis: null, hoverThumb: null };
  readonly controller: Controller;

  /**
   * 星级筛选（2026-11-20）：full 是当前预览集的全部作品，lib 是屏幕上显示的（按星筛选后的）。
   * 没有筛选时两者是同一个对象。筛选时 lib.works 是 full.works 的子集（同一批作品对象），
   * lib.series 是转到 full.series 的存取器，所以改标题、改归属、改系列都直接落到 full 上；
   * 会换掉作品数组的操作（移除、删除系列、撤销）和保存都对着 full 做。
   * 筛选开着时改了星级，那幅不会马上消失，下次换筛选线或重新加载时才按新星级筛
   */
  private full: Library;
  private lib: Library;
  /** 只看几星以上（0 = 不筛选）；只在这次运行里有效，不存盘 */
  private ratingMin = 0;
  private filterChip: HTMLButtonElement;
  private filterChipText: HTMLElement;
  /** 按颜色筛选（2026-11-20）：一个色系或任意颜色；也只在这次运行里有效 */
  private colorFilter: ColorFilter | null = null;
  private colorToken = 0;
  private colorIndex: ColorIndex;
  private colorChip: HTMLButtonElement;
  private colorChipDot: HTMLElement;
  private colorChipText: HTMLElement;
  /**
   * AI 搜图（2026-11-29，附加模块）：状态、按画面筛选（搜索或找相似的结果点了“只看这些”；只在这次运行里有效）。
   * label 显示在状态标签上（搜的词，或“和《标题》相似”）
   */
  private ai = new AiSearch();
  private aiFilter: { label: string; ids: Set<string> } | null = null;
  private aiChip: HTMLButtonElement;
  private aiChipText: HTMLElement;
  /** “任意颜色”用的系统取色框（藏起来的 <input type="color">） */
  /** 画师自检（2026-11-20）：翻转 / 灰度 / 模糊，只在这次运行里有效 */
  private checks: CheckState = { ...NO_CHECKS };
  private checkBar: CheckBar;
  private checkChip: HTMLButtonElement;
  private checkChipIcons: HTMLElement;
  private magClass = false;
  /** 命令面板（2026-11-20，Ctrl+K） */
  private cmdPalette: Palette;
  /** 删除确认框（2026-11-20） */
  private confirmDialog: ConfirmDialog;
  /** 创作年历（2026-11-20） */
  private calendar: CalendarView;
  private exporter: ExportView;
  /** 新旧对比（2026-11-20） */
  private compare: CompareViewer;
  /** 筛选时编辑卡的系列芯片按全部作品算（被筛掉的作品所在的系列也要能选） */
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
  /** 当前作品的主题色（左上角计数圆环的外圈，2026-11-18） */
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
  /** 全屏时上一帧的当前作品：换了作品，缩放回到适应屏幕 */
  private fsCur = -1;
  private ctxMenu: ContextMenu;
  private colorPicker: ColorPicker;
  private renamePop: RenamePopover;
  private about: AboutDialog;
  /** 自动更新（2026-11-18） */
  private updater: Updater;
  /** 编辑卡打开时的快照：点外面 / Esc 放弃修改时恢复 */
  private editSnapshot: EditSnapshot | null = null;
  /** 编辑卡里和打开时比有没有改动（每次修改后算一次，不在每帧算） */
  private editDirty = false;
  /** 最近一次右键删除的快照：提示条里“撤销”用；作品库被换掉（导入、切换预览集）后作废 */
  private undo: UndoSnapshot | null = null;
  private thumbs: ThumbLoader | null = null;
  private announced = -1;
  private labelsVersion = 0;
  private isEmpty: boolean | null = null;
  private loading: boolean;
  /** 接入 Artikit（2026-12-02）：作品摘要过几秒再写，连续改动只写一次；作品库还没读好时收到的跳转先存着 */
  private artikitTimer = 0;
  private artikitLink: ArtikitLink | null = null;
  private importing = false;
  private loadToken = 0;
  // 原图：停留 300ms 后加载、解码好再换上
  private hiRes: { id: string; url: string } | null = null;
  private hiResFor: string | null = null;
  private hiResTimer = 0;
  private loaderCur = -1;
  private loaderWorks: readonly Work[] | null = null;
  private loaderPage: readonly number[] | null = null;
  /** 动图地址的解码状态（GIF 在旁边也动） */
  private animState = new Map<string, 'loading' | 'ready' | 'failed'>();
  // 系列视图缩略图分页：每排容量（按窗口尺寸缓存）、手动翻到的页（换了作品就回到自动）
  private caps: ThumbCaps = { top: 1, bottom: 1 };
  private capsKey = '';
  private pageSel: number | null = null;
  private pageCur = -1;
  private lastPage: ThumbPage | null = null;
  private pageKey: { series: readonly number[]; cur: number; caps: ThumbCaps; sel: number | null } | null = null;
  private saveTimer = 0;
  private thumbRetries = new Map<string, number>();
  private reveal = { left: false, right: false, bottom: false };
  // 情绪板（2026-11-18）
  private boards: BoardStore;
  private boardView: BoardView;
  private picker: BoardPicker;
  private boardThumbs: BoardThumbs;
  /**
   * 拖起阵列开着时要加进情绪板的作品：一幅（长按画作 / 点选），或者一整个系列（拖信息卡上的系列标签）。
   * hide：舞台上由替身接替、要藏起来的那幅；mode：拖着进来的还是点选
   */
  private carry: { works: Work[]; series?: string; hide: string | null; mode: PickMode } | null = null;
  private boardCover = false;
  /** 文件路径 → 作品（情绪板复用舞台已经生成好的缩略图），作品列表换了重建 */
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
        // 用键盘点了缩略图：镜头推回后缩略图会隐藏，焦点交还给舞台，方向键可以继续用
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
      // 右键画作 / 缩略图；放大查看时右键的是放大层下面的舞台，算当前那幅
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
    });
    this.palette = new PaletteLoader(
      (colors) => this.hud.counter.setPalette(colors),
      // 取主题色抓到了像素：还没算过主色组成的顺手算掉（按颜色筛选用，2026-11-20）
      (w, px) => {
        if (w.swatches || !w.path) return;
        const s = swatchesOf(px);
        if (!s.length) return;
        w.swatches = s;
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
      // 多选后批量操作（2026-11-28）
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
      openBoardReference: (id) => void this.openBoardReference(id),
      confirm: (opts, run) => this.confirmDialog.open(opts, run),
      ai: () => this.ai.status,
      aiInstall: () => this.ai.install(),
      aiCancel: () => this.ai.cancel(),
      aiRemove: () => this.removeAi(),
    });
    this.ctxMenu = new ContextMenu();
    // 删除预览集 / 情绪板的确认框（2026-11-20，屏幕中央）
    this.confirmDialog = new ConfirmDialog();
    // 新旧对比（2026-11-20）：整页深色
    this.compare = new CompareViewer({
      thumb: (w) => (w.broken ? undefined : w.thumb),
      original: (w) => this.originalUrl(w),
      close: () => this.closeCompare(),
    });
    // 创作年历（2026-11-20）：整页，统计的是当前预览集的全部作品（不受筛选影响）
    this.calendar = new CalendarView({
      works: () => this.full.works,
      setName: () => this.service.current.name,
      series: (id) => {
        const s = this.seriesById.get(id);
        return { name: s ? displayName(s) : t('series.unassigned'), color: s?.color ?? UNASSIGNED_COLOR };
      },
      colorsOf: (w) => w.swatches ?? (w.bg && w.bg !== color['color-chip'] ? [{ hex: w.bg, share: 1 }] : null),
      missingColors: (ws) => this.colorIndex.missing(ws).length,
      analyzeColors: async (ws) => {
        await this.colorIndex.fill(ws, (done, total) => this.toast.show(t('color.analyzing', { done, total }), true));
        this.toast.hide();
        this.persistSoon();
      },
      go: (w) => {
        this.closeCalendar();
        this.goToWork(w);
      },
      close: () => this.closeCalendar(),
      exportYear: (stats, works) => void this.exportYear(stats, works),
    });
    // 导出（2026-11-21）：长图、网格、拼图、PDF 作品集
    this.exporter = new ExportView({
      all: () => this.full.works,
      filtered: () => (this.filtering ? this.lib.works : null),
      // 系列（2026-11-21 起可以选任意一个）：当前预览集里有作品的系列，按系列顺序，未归类放最后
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
      // 情绪板导出（2026-11-21）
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
    // F5：刷新（2026-11-18，查看 → 刷新）。WebView 默认按 F5 会重新加载整个页面，这里拦掉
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
      // 右键预览集：修改名称 / 创建副本 / 删除（2026-11-18，和左上角菜单里的一样）
      renameSet: this.renameSet,
      deleteSet: this.deleteSet,
      duplicateSet: this.duplicateSet,
      contextMenu: (items, x, y, label) => this.ctxMenu.show(items, x, y, label),
      confirm: (opts, run) => this.confirmDialog.open(opts, run),
    });
    this.hud.setSlot.append(this.switcher.root);
    // 星级筛选开着时，字标那一行多一个“★ 3+ ×”，点了恢复显示全部（2026-11-20）
    this.filterChipText = el('span', { class: 'status-chip-text' });
    this.filterChip = el('button', { type: 'button', class: 'status-chip', hidden: true }, [
      svgIcon(ICON_STAR, 14),
      this.filterChipText,
      el('span', { class: 'status-chip-x' }, [svgIcon(ICON_CLOSE, 12)]),
    ]);
    this.filterChip.addEventListener('click', () => this.setRatingFilter(0));
    // 按颜色筛选的状态标签（2026-11-20）：“● 蓝 ×”
    this.colorChipDot = el('span', { class: 'status-chip-dot' });
    this.colorChipText = el('span', { class: 'status-chip-text status-chip-text--sans' });
    this.colorChip = el('button', { type: 'button', class: 'status-chip', hidden: true }, [
      this.colorChipDot,
      this.colorChipText,
      el('span', { class: 'status-chip-x' }, [svgIcon(ICON_CLOSE, 12)]),
    ]);
    this.colorChip.addEventListener('click', () => void this.setColorFilter(null));
    // 按画面筛选的状态标签（2026-11-29）：“✦ 雨夜的街道 ×”
    this.aiChipText = el('span', { class: 'status-chip-text status-chip-text--sans status-chip-text--clip' });
    this.aiChip = el('button', { type: 'button', class: 'status-chip', hidden: true }, [
      svgIcon(ICON_SPARKLE, 14),
      this.aiChipText,
      el('span', { class: 'status-chip-x' }, [svgIcon(ICON_CLOSE, 12)]),
    ]);
    this.aiChip.addEventListener('click', () => this.clearAiFilter());
    this.hud.statusSlot.append(this.filterChip, this.colorChip, this.aiChip);
    // 命令面板（2026-11-20）：Ctrl+K 在哪都能打开（情绪板里也行）；拖起阵列开着时不行
    this.cmdPalette = new Palette();
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      if (this.cmdPalette.isOpen) this.cmdPalette.close();
      else this.openPalette();
    });
    // 画师自检（2026-11-20）：底部工具条 + 字标那一行的状态标签（显示开着的几项，点了全部关掉）
    this.checkBar = new CheckBar((k) => this.toggleCheck(k));
    this.checkChipIcons = el('span', { class: 'status-chip-icons' });
    this.checkChip = el('button', { type: 'button', class: 'status-chip', hidden: true }, [
      this.checkChipIcons,
      el('span', { class: 'status-chip-x' }, [svgIcon(ICON_CLOSE, 12)]),
    ]);
    this.checkChip.addEventListener('click', () => this.clearChecks());
    this.hud.statusSlot.append(this.checkChip);
    // 单键快捷键（2026-11-20），焦点不在舞台上（比如在时间轴按钮上）也能用：
    // 数字键 1–5 打星、0 清除；H 翻转、G 灰度、B 模糊
    document.addEventListener('keydown', (e) => {
      if (!this.shortcutAllowed(e)) return;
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
    // 自动更新：安装程序会直接关掉应用，交给它之前先把作品库写盘
    this.updater = new Updater(updaterDeps(async () => {
      this.flushSave();
      await this.boards.flush();
      await this.service.flush();
    }));
    this.updater.subscribe(this.onUpdate);
    this.scheduleUpdateChecks();
    // 接入 Artikit（2026-12-02）：从 Artikit 的小组件点过来时跳到那一幅 / 那个情绪板；情绪板存盘后更新摘要
    onArtikitLink((l) => this.followArtikitLink(l));
    void takeArtikitLink().then((l) => l && this.followArtikitLink(l)).catch(() => {});
    onBoardsSaved(() => this.scheduleArtikitFeed());
    // AI 搜图（2026-11-29）：读模块状态；状态变了刷新菜单（偏好设置里的下载进度、建索引进度）
    this.ai.onChange(() => this.menu.refreshAi());
    void this.ai.init().then(async () => {
      this.syncAiScope();
      if (await this.ai.probeMode()) void this.runAiProbe();
    });
    // 全屏缩放时底部的倍率（2026-11-18）
    this.zoomBadge = el('div', { class: 'zoom-badge', 'aria-hidden': 'true' });
    this.zoomBadgeText = new Styled(this.zoomBadge);
    this.winControls = new WindowControls(() => ctl.toggleFullscreen());
    this.infoFade = new Styled(this.info.root);
    this.timelineFade = new Styled(this.timeline.root);

    // 情绪板：缩略图和舞台共用 Rust 端的缓存；舞台上已经有的直接用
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
      exportBoard: () => {
        const b = this.boardView.board;
        if (b) this.openExport(b.id);
      },
      // 生成色卡（2026-11-20）：照片的主色组成，最多 5 个
      swatchesFor: async (it) => {
        if (!it.path) return swatchesFromShapes(it.shapes ?? [], it.color ?? '#808080').slice(0, 5).map((s) => s.hex);
        const svg = imageKind(it.path) === 'svg';
        const url = svg ? assetUrl(it.path) : assetUrl((await makeThumbnail(it.path, it.mtime ?? 0, it.size ?? 0)).path);
        const px = svg ? await sampleSvg(url, 48) : await sampleImage(url, 48);
        return swatchesOf(px, 5).map((s) => s.hex);
      },
      // AI 搜图（2026-11-29）：右键照片“找相似的作品”（从当前预览集里找，选中的加进情绪板）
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
        // 点选：加进去之后直接打开那个情绪板
        const b = added && mode === 'browse' ? this.boards.byId(added) : undefined;
        if (b) this.openBoard(b.id, w ? this.itemIn(b, w) : undefined);
        ctl.kick();
      },
      suppressClick: () => ctl.suppressClick(),
    });

    // DOM 顺序即焦点顺序：舞台 → 菜单 → 预览集 → 信息卡 → 时间轴 → 窗口按钮（HANDOFF §9）
    this.root = el('div', { class: 'app' }, [
      this.stage.section,
      this.magnifier.root,
      this.hud.dragRegion,
      this.menu.root,
      this.hud.wordmark,
      this.hud.meter,
      this.hud.pill,
      this.info.root,
      this.hud.hint,
      this.empty.root,
      this.timeline.root,
      this.boardView.root,
      this.calendar.root,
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
    // 系统自带的右键菜单不再出现（“另存为 / 复制图像”在自绘菜单里重做）；文本框保留，方便复制粘贴
    document.addEventListener('contextmenu', (e) => {
      const target = e.target as Element | null;
      if (!target?.closest?.('input, textarea')) e.preventDefault();
    });
    ctl.attach(this.root, this.stage.section);
    installFocusOrder(this.root, { thumbs: () => this.stage.liveThumbs(), after: this.timeline.nextButton });
    onLangChange(() => {
      this.labelsVersion++;
      this.updateSetChip();
      this.updateFilterChip();
      this.updateCheckChip();
      this.checkBar.relabel();
      this.exporter.refresh();
      ctl.kick();
    });
    this.root.addEventListener('pointermove', this.onRevealMove);
    this.updateSetChip();

    if (this.service.desktop) {
      this.thumbs = new ThumbLoader(
        async (w) => {
          const { mtime, size } = this.service.fileInfo(w.id);
          try {
            const r = await makeThumbnail(w.path!, mtime, size);
            return { url: assetUrl(r.path), color: r.color };
          } catch (err) {
            logError(`缩略图生成失败 ${w.path}: ${String(err)}`);
            throw err;
          }
        },
        () => {
          this.persistSoon(); // 主色要存下来，下次启动加载前就有底色
          ctl.kick();
        },
      );
      void onFileDrop((phase, paths) => {
        this.drop.set(phase === 'over');
        if (phase !== 'drop' || !paths.length) return;
        // 情绪板开着：拖进来的图片加进情绪板（多张按最密结构排成一块）
        if (this.boardView.isOpen) void this.addFilesToBoard(classifyDropped(paths));
        else void this.importSources(classifyDropped(paths), this.service.current.id);
      });
    }
    this.render();
  }

  workCount(): number {
    return this.lib.works.length;
  }

  /** 系列列表或作品归属变了之后调用：重建 id → 系列，并让“系列 → 作品下标”下次用到时重建 */
  private indexSeries(): void {
    this.seriesById.clear();
    for (const s of this.lib.series) this.seriesById.set(s.id, s);
    this.membersDirty = true;
    this.usedSeries = null;
  }

  /**
   * 某个系列的全部作品下标（按时间顺序）。整张表在作品列表或归属变了之后第一次用到时重建一次（O(n)），
   * 平时查表 O(1)。几万幅时每帧扫一遍全部作品太费（2026-11-17 压力测试后改）。
   * 返回的数组在下次重建前不变，时间轴靠它的身份判断要不要重新标刻度。
   */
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

  /** 有作品的系列（编辑卡的芯片；空系列隐藏，数据保留） */
  private seriesInUse(): Series[] {
    if (this.lib === this.full) {
      this.membersOf('');
      return this.lib.series.filter((s) => this.members.has(s.id));
    }
    // 按星筛选时：按全部作品算（被筛掉的作品所在的系列也要能选），归属变了或作品列表换了才重算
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

  // ───────────── 全屏（Controller 调用） ─────────────

  setFullscreen(on: boolean): void {
    this.root.classList.toggle('is-fullscreen', on);
    this.winControls.setFullscreen(on);
    this.reveal = { left: false, right: false, bottom: false };
    this.root.classList.remove('reveal-left', 'reveal-right', 'reveal-bottom');
    if (on) this.toast.show(t('fullscreen.hint'));
    else this.hideZoomBadge();
    void setWindowFullscreen(on).catch((err) => logError(`切换全屏失败: ${String(err)}`));
  }

  // ───────────── 全屏缩放（2026-11-18，Controller 调用） ─────────────

  /** 当前作品适应屏幕时的大小（全屏框）、原图宽度、屏幕像素比 */
  fsBase(): { w: number; h: number; naturalW?: number; dpr: number } {
    const w = this.lib.works[currentOf(this.m.pos, this.lib.works.length).cur];
    const full = magnifyTargets(w ? aspectOf(w) : undefined, window.innerWidth, window.innerHeight).full;
    return { w: full.w, h: full.h, naturalW: w?.width, dpr: window.devicePixelRatio || 1 };
  }

  // ───────────── 情绪板（2026-11-18） ─────────────

  /** 舞台以外的弹簧：拖起阵列、情绪板（Controller 的循环每帧调用） */
  stepExtra(dt: number): boolean {
    const a = this.picker.step(dt);
    const b = this.boardView.step(dt);
    return a || b;
  }

  blockKeys(): boolean {
    return (
      this.boardView.isOpen || this.picker.active || this.cmdPalette.isOpen || this.confirmDialog.isOpen ||
      this.calendar.isOpen || this.exporter.isOpen || this.compare.isOpen
    );
  }

  /** 舞台中间那幅卡片在屏幕上的位置 */
  private cardRectOf(i: number): { cx: number; cy: number; w: number; h: number } | null {
    const w = this.lib.works[i];
    if (!w) return null;
    const vw = window.innerWidth, vh = window.innerHeight;
    const art = artSize(aspectOf(w));
    const p = paintingAt(i - this.m.pos, { press: clamp(this.m.press, -0.2, 1.2), pxN: 0, pyN: 0, vel: 0 }, art);
    return p ? cardRect(p.x, p.y, art.w, art.h, p.s, stageUnit(vw, vh), cameraScale(this.m.zoom), vw, vh) : null;
  }

  /** 长按到时间：按在中间那幅上就拖起它 */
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

  /** 信息卡上的系列标签按下：拖出 6px 后把整个系列拖起来（只是点一下不算） */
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

  /**
   * 拖起整个系列：替身是一叠照片（当前这幅在最上面，后面垫两张），从标签那么小长出来，右上角写张数；
   * 落进格子后整个系列加进情绪板，排成一个集合
   */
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

  /** 这幅作品在情绪板里对应的照片 */
  private itemIn(b: Board, w: Work): string | undefined {
    return b.items.find((it) => (w.path ? it.path === w.path : it.ref === w.id))?.id;
  }

  /**
   * 系列视图里继续往下拉 / 往下滚（Controller 调用）：进入当前这幅所在的情绪板。
   * 只在一个情绪板里：直接打开；在好几个里：弹出列表选；还不在任何情绪板里：打开阵列（点选，不用拖）
   */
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
    // 按全部作品找：按星筛掉的作品在情绪板里照样能复用缩略图
    if (this.byPathFor !== this.full.works) {
      this.byPath = new Map(this.full.works.filter((w) => w.path).map((w) => [w.path!, w]));
      this.byPathFor = this.full.works;
    }
    return this.byPath.get(path);
  }

  /** 作品 → 情绪板照片的来源 */
  private photoOf(w: Work): PhotoSource {
    const info = w.path ? this.service.fileInfo(w.id) : { mtime: 0, size: 0 };
    return {
      path: w.path, ref: w.path ? undefined : w.id, shapes: w.path ? undefined : w.shapes,
      title: displayTitle(w), pw: w.width ?? 800, ph: w.height ?? 1000, mtime: info.mtime, size: info.size,
      color: w.bg,
    };
  }

  /** 情绪板照片 → 作品（复制图像、画示例占位图用） */
  private workOfItem(it: BoardItem): Work {
    return {
      id: it.path ?? it.ref ?? it.id, title: it.title, date: '', series: '', bg: it.color ?? '#D8D8D6',
      shapes: it.shapes, path: it.path, width: it.pw, height: it.ph,
    };
  }

  /** 情绪板列表（菜单用；current = 正在看的那个） */
  private boardInfos = (): SetInfo[] => {
    const open = this.boardView.isOpen ? this.boardView.board?.id : undefined;
    return boardsByRecent(this.boards.data).map((b) => ({ id: b.id, name: b.name, count: b.items.length, current: b.id === open }));
  };

  /** 拖起阵列里的情绪板预览：整个情绪板的外框按比例放进预览框（居中），最多画最大的 16 张 */
  private boardPreviews(): BoardPreview[] {
    return boardsByRecent(this.boards.data).map((b) => {
      const bb = bounds(b.items);
      const A = PICK_ART_ASPECT;
      // 预览框对应的画布范围（宽 W、高 H），外框居中放进去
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

  /** 拖起的画作（或系列）落进格子 / 点选了格子 */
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
      // 多张（系列）按最密结构排成一块，是一个集合
      const items = addPhotos(b, fresh);
      this.boards.saveSoon();
      // 点选的话马上就打开这个情绪板，不用提示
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
    if (this.controller.fullscreen) this.controller.toggleFullscreen();
    else if (this.controller.magnified) this.controller.magnify(false);
    if (this.ui.editing) this.finishEdit();
    if (this.boardView.board && this.boardView.board !== b) this.boardView.detach();
    this.boardView.open(b, focusItem);
    this.controller.kick();
  }

  private closeBoard = (): void => {
    // Mood boards 跟着情绪板一起淡出，Peekit 再按笔顺写回来
    if (this.boardView.isOpen) this.hud.writeWordmark();
    this.boardView.close();
    // 舞台马上恢复可见（不等情绪板淡出完），焦点才能交还给它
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
      // 正开着的情绪板被删掉：情绪板直接消失，Peekit 马上开始写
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

  /** 情绪板里聚焦 / 全屏的照片停留 300ms 后换原图（规则和舞台一样，见 requestHiRes） */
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
      /* 原图读不了：继续用缩略图 */
    }
  }

  /** 读图片文件的尺寸和日期（扫描），变成情绪板照片的来源 */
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

  /** 已经在头 / 尾还往外翻：左上角计数跳一下（2026-11-18） */
  edgeBump(): void {
    this.hud.counter.bump();
  }

  /** 缩放了一下：底部显示倍率，停 1.2 秒后淡出 */
  zoomActivity(): void {
    window.clearTimeout(this.zoomBadgeTimer);
    this.zoomBadge.classList.add('is-visible');
    this.zoomBadgeTimer = window.setTimeout(() => this.hideZoomBadge(), BADGE_HIDE_MS);
  }

  private hideZoomBadge(): void {
    window.clearTimeout(this.zoomBadgeTimer);
    this.zoomBadge.classList.remove('is-visible');
  }

  /** 全屏时：鼠标到顶部左半边浮出菜单和字标，右半边浮出窗口按钮 */
  private onRevealMove = (e: PointerEvent): void => {
    if (!this.controller.fullscreen) return;
    const top = e.clientY < REVEAL_ZONE_PX;
    const left = top && e.clientX < window.innerWidth / 2;
    const right = top && !left;
    // 底边：浮出画师自检的工具条（2026-11-20）
    const bottom = e.clientY > window.innerHeight - REVEAL_ZONE_PX * 1.5;
    if (left !== this.reveal.left) this.root.classList.toggle('reveal-left', left);
    if (right !== this.reveal.right) this.root.classList.toggle('reveal-right', right);
    if (bottom !== this.reveal.bottom) this.root.classList.toggle('reveal-bottom', bottom);
    this.reveal = { left, right, bottom };
  };

  // ───────────── 作品库：导入、换库 ─────────────

  /** 当前作品列表（只读；性能探针用） */
  get works(): readonly Work[] {
    return this.lib.works;
  }

  get seriesList(): Series[] {
    return this.lib.series;
  }

  /** 性能探针：可以临时关掉原图加载，单独测量它的影响 */
  hiResEnabled = true;

  /** 性能探针运行期间不保存任何东西 */
  freezeSaving(): void {
    window.clearTimeout(this.saveTimer);
    this.service.freeze();
    this.boards.freeze();
  }

  /**
   * 换成新的作品列表，定位到第 focus 幅（直接跳过去，不做动画）。
   * keepCamera：移除作品后用，镜头（系列视图）保持不变；keepUndo：删除 / 撤销自己调用时不作废撤销。
   */
  setLibrary(lib: Library, focus: number, keepCamera = false, keepUndo = false): void {
    // 作品库换掉了（导入、切换预览集、重新扫描）：之前的“撤销”作废
    if (!keepUndo) this.undo = null;
    // 重新扫描后作品对象是新的：已经到位的缩略图和主色接着用，不用重新请求、也不会闪一下
    const prev = new Map(this.full.works.map((w) => [w.id, w]));
    for (const w of lib.works) {
      const old = prev.get(w.id);
      if (old?.thumb && !old.broken) {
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
    // 作品库换了：还没补完的主色分析作废
    this.colorIndex.cancel();
    // 筛选开着，但换来的作品里一幅够格的都没有（换了预览集）：自动显示全部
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

  /** 星级、颜色或画面（AI）筛选开着 */
  private get filtering(): boolean {
    return this.ratingMin > 0 || !!this.colorFilter || !!this.aiFilter;
  }

  /** 这幅过不过筛选（星级、颜色、画面几个条件都要满足；画面筛选总是用当前的） */
  private passesFilter(w: Work, min: number, color: ColorFilter | null): boolean {
    return passes(w, min) && (!color || matchesColor(w.swatches, color)) && (!this.aiFilter || this.aiFilter.ids.has(w.id));
  }

  private countMatches(works: readonly Work[], min: number, color: ColorFilter | null): number {
    let n = 0;
    for (const w of works) if (this.passesFilter(w, min, color)) n++;
    return n;
  }

  /**
   * 按星 / 按颜色筛选（2026-11-20）：从全部作品得出屏幕上显示的作品。不筛选时就是 full 本身；
   * 筛选时作品是子集，系列列表转到 full 上（改名、新建、删除系列都落在 full 上）
   */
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

  /** 屏幕上的作品列表换了（换库、筛选、删除、撤销）：定位到第 focus 幅（直接跳过去，不做动画） */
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

  /** 选择文件 / 文件夹，导入到新建预览集（target = 'new'）或某个现有预览集 */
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
    this.flushSave(); // 先把当前预览集没写盘的修改存好，再换
    this.importing = true;
    const switching = targetSetId !== this.service.current.id;
    this.toast.show(t('empty.loading'), true);
    this.controller.kick();
    const token = ++this.loadToken;
    try {
      const keep = switching ? undefined : this.lib.works[this.controller.targetIndex()]?.id;
      const r = await this.service.import(sources, targetSetId);
      if (token !== this.loadToken) return;
      // 新导入的作品还没打星、没分析过颜色：筛选开着的话先关掉，不然导入了却看不到
      if (this.filtering) {
        this.ratingMin = 0;
        this.colorFilter = null;
        this.aiFilter = null;
        this.updateFilterChip();
      }
      const added = new Set(r.added);
      // 有新作品就跳到第一幅新作品，否则留在原来那幅（换了预览集就到最新一幅）
      let focus = r.lib.works.findIndex((w) => added.has(w.id));
      if (focus < 0) focus = keep ? Math.max(0, r.lib.works.findIndex((w) => w.id === keep)) : r.lib.works.length - 1;
      this.setLibrary(r.lib, focus);
      this.ui.touched = false; // 第一次有作品时显示操作提示
      this.toast.show(r.added.length ? t('import.done', { n: r.added.length }) : t('import.none'));
    } catch (err) {
      this.toast.show(t('import.failed', { msg: String(err) }));
    } finally {
      this.importing = false;
      this.updateSetChip();
    }
  }

  // ───────────── 预览集 ─────────────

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

  /** 加载当前预览集（切换、删除后）：先显示“正在读取”，旧的加载结果作废 */
  private async reloadCurrent(): Promise<void> {
    const token = ++this.loadToken;
    if (this.controller.magnified) this.controller.magnify(false);
    this.setLibrary({ works: [], series: [] }, 0);
    this.loading = true;
    this.updateSetChip();
    this.controller.kick();
    try {
      const lib = await this.loadLibrary();
      if (token !== this.loadToken) return;
      this.setLibrary(lib, lib.works.length - 1);
    } catch (err) {
      if (token !== this.loadToken) return;
      this.loading = false;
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

  /** 右键预览集 → 创建副本（2026-11-18）：不切换过去，返回副本的 id */
  private duplicateSet = (id: string): string | null => {
    this.flushSave(); // 复制当前预览集时，把还没写盘的修改也带上
    const s = this.service.duplicateSet(id);
    if (s) this.toast.show(t('sets.duplicated', { name: s.name }));
    return s?.id ?? null;
  };

  /**
   * 刷新（查看 → 刷新 / F5，2026-11-18）：重新扫描当前预览集导入过的文件夹和文件，
   * 新增的图片加进来、找不到的去掉、改过的重新生成缩略图；停在原来那一幅（它没了就停在附近），镜头不动
   */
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
      this.toast.show(t('toast.actionFailed', { msg: String(err) }));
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

  // ───────────── 多选预览集 / 情绪板（2026-11-28，三道杠菜单里 Ctrl / Shift 多选） ─────────────

  /** 一次删掉几个预览集：全删完才重新加载一次 */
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

  /** 合并预览集：留下列表里最靠前的那个；它是当前预览集（或当前的被并进去了）就重新扫描 */
  private mergeSets = (ids: readonly string[]): void => {
    this.flushSave();
    const m = this.service.mergeSets(ids);
    if (!m) return;
    this.toast.show(t('sets.merged', { n: ids.length, name: m.name }));
    this.updateSetChip();
    if (this.service.current.id === m.id) void this.reloadCurrent();
  };

  /** 一次删掉几个情绪板，提示条里可以一起撤销 */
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
          // 按删的反序放回原来的位置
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

  /** 合并情绪板：留下 ids 里第一个（菜单里排在最前面的），正开着其中一个就打开合并后的 */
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

  // ───────────── 图片 ─────────────

  private onArtError(id: string, original: boolean, src = ''): void {
    if (original) {
      // 原图（或动图）读不了就继续用缩略图
      if (this.hiRes?.id === id) this.hiRes = null;
      if (this.animState.has(src)) this.animState.set(src, 'failed');
      this.controller.kick();
      return;
    }
    const w = this.lib.works.find((x) => x.id === id);
    if (!w) return;
    // 刚生成的缩略图可能正被杀毒软件扫描、短暂锁住：先隔 0.4s、1.2s 各重试一次，再判定读不了
    const n = this.thumbRetries.get(id) ?? 0;
    if (w.thumb && n < THUMB_RETRY_MS.length) {
      this.thumbRetries.set(id, n + 1);
      const base = w.thumb.split('?')[0];
      window.setTimeout(() => {
        w.thumb = `${base}?retry=${n + 1}`;
        this.controller.kick();
      }, THUMB_RETRY_MS[n]);
      return;
    }
    w.broken = true;
    this.controller.kick();
  }

  /** 停留 300ms 后加载原图；放大查看时按全屏尺寸判断需不需要 */
  /**
   * 停留 300ms 后换成原图（2026-11-17 起按格式区分，见 data/formats.ts）：
   * - SVG：缩略图就是矢量原图，不用换
   * - GIF：总是换原图，让动图动起来（缩略图只是第一帧）
   * - TIFF：界面显示不了原图，换成 Rust 端生成的显示用大图（长边 ≤ 4096，有缓存）
   * - 其余按需要（needsOriginalFor）换原图
   */
  private requestHiRes(w: Work | undefined): void {
    const magnified = this.controller.magnified;
    const kind = w?.path ? imageKind(w.path) : 'web';
    // 能在旁边动的 GIF 由 pickAnimated 管（中间那幅也是，不用等 300ms）；太大的 GIF 仍在这里停留后换原图
    const animByPool = kind === 'gif' && !!w && this.gifAllowed(w);
    const ok =
      w && w.path && !w.broken && this.hiResEnabled && kind !== 'svg' && !animByPool &&
      (kind === 'gif' || needsOriginal(w, magnified) || this.controller.fsZoomed);
    // 同一幅不管放不放大用的都是同一张原图（或显示用大图）：键只看作品，放大 / 全屏缩放时不会重新加载、闪回缩略图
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
          /* 原图（或显示用大图）读不了：继续用缩略图 */
        }
      })();
    }, HIRES_DWELL_MS);
  }

  // ───────────── GIF 在旁边也动（2026-11-17，规则见 data/formats.ts） ─────────────

  /** 这幅 GIF 能不能在“不是主预览图”的位置动（文件、画面不太大） */
  private gifAllowed(w: Work): boolean {
    return !!w.path && !w.broken && gifMayAnimate(w.path, this.service.fileInfo(w.id).size, w.width, w.height);
  }

  /**
   * 这一帧里哪些 GIF 用动图（作品 id → 已解码好的动图地址）。按优先级最多 GIF_ANIM_BUDGET 个；
   * 还没解码好的先开始解码（这一帧用静态缩略图），好了再 kick 一帧换上
   */
  private pickAnimated(works: readonly Work[], cur: number, pageItems: readonly number[], zoom: number, mag: number): Map<string, string> {
    const out = new Map<string, string>();
    if (!this.service.desktop) return out;
    // 减少动态效果：只有中间那幅动（和原来一样）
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

  /** 先把动图的第一帧解码好（换上时不闪）；记录最多 64 条，旧的丢掉让浏览器回收 */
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

  /** 右键“复制图像”：TIFF 先在 Rust 端转成原尺寸 PNG；SVG 画成位图；其余直接读原图 */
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

  // ───────────── 系列视图缩略图分页 ─────────────

  /**
   * 每排能放几张：按窗口尺寸缓存，窗口变了才重新量一次信息卡的位置（上排要躲开它）。
   * 信息卡还没显示（空状态）时只按窗口宽度算，不缓存，下次再量。
   */
  private thumbCapsFor(vw: number, vh: number): ThumbCaps {
    const key = `${vw}x${vh}`;
    if (key === this.capsKey) return this.caps;
    const r = this.info.root.getBoundingClientRect();
    if (r.width <= 0) return thumbCaps(vw, vh, vw);
    this.capsKey = key;
    this.caps = thumbCaps(vw, vh, r.left);
    return this.caps;
  }

  /** 胶囊里的 ‹ ›：只翻缩略图，不换当前作品；新一页按拉远镜头时的节奏依次浮现 */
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

  // ───────────── 标题和系列编辑（HANDOFF §4 SeriesEditor / §5） ─────────────
  // 都作用在“目标那一幅”（posT 四舍五入），和原型一致

  private persist(): void {
    this.service.save(this.full);
    this.scheduleArtikitFeed();
  }

  // ───────────── 接入 Artikit（2026-12-02） ─────────────

  /** 作品库或情绪板变了：几秒后给 Artikit 的小组件写一份摘要（只在桌面版；性能探针冻结保存时不写） */
  private scheduleArtikitFeed(): void {
    if (!this.service.desktop) return;
    window.clearTimeout(this.artikitTimer);
    this.artikitTimer = window.setTimeout(() => {
      if (this.loading) return;
      const { feed, thumbs } = buildFeed(this.full, this.boards.boards, (id) => this.service.fileInfo(id));
      publishArtikitFeed(feed, thumbs).catch((err) => logError(`写 Artikit 作品摘要失败: ${String(err)}`));
    }, 4000);
  }

  /** 从 Artikit 的小组件点过来：跳到那一幅、打开那个情绪板，或者把那一幅弹成置顶参考 */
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

  // ───────────── 自动更新 ─────────────

  /** 启动 5 秒后查一次，之后每 12 小时；偏好设置里关掉就不查，重新打开时马上查一次 */
  private scheduleUpdateChecks(): void {
    if (!this.service.desktop) return;
    // 发版前自测：设了 PEEKIT_UPDATE_PROBE 就不走自动检查，改跑一遍自测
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

  /**
   * 更新自测（环境变量 PEEKIT_UPDATE_PROBE）：check 只检查；download 再下载、验签（不安装）；install 下载后直接安装。
   * 每一步打到终端，前缀“[更新自测]”。用法见 ARCHITECTURE.md 的“测试和调试”。
   */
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

  /** 更新状态变了：菜单蓝点 / 更新那一行、“关于”里的状态；下载进度和失败放在底部提示条 */
  private onUpdate = (s: UpdateState): void => {
    this.menu.setUpdate(s);
    this.about.setUpdate(s);
    const install = () => void this.updater.install();
    if (shouldAnnounce(s, announcedVersion()) && s.kind === 'available') {
      // 每个版本只弹一次；之后 ≡ 按钮上的蓝点和菜单顶上那一行一直在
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

  /** 换预览集之前：把还没写盘的修改存进当前预览集 */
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
    // 记下打开前的状态：点外面 / Esc 放弃时恢复（标题、系列名、归属、新建的系列）
    if (!this.ui.editing) {
      this.editSnapshot = snapshotEdit(this.lib);
      this.editDirty = false;
    }
    this.ui.editing = true;
    this.ui.touched = true;
    this.render(); // 先同步渲染出编辑态，输入框才能拿到焦点
    this.info.focusInput();
    this.controller.kick();
  };

  /**
   * 编辑卡里每改一下：重新判断有没有改动（“取消”按钮可不可点），稍后保存。
   * 保存走 800ms 防抖：作品库很大时整份保存要几百毫秒，不能每打一个字就存一次；
   * 点“完成” / 取消时会立刻保存。
   */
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
    window.clearTimeout(this.saveTimer); // 下面立刻保存，防抖的那次不用了
    this.saveTimer = 0;
    this.labelsVersion++; // 标题可能改了，时间轴刻度的读屏标签跟着刷新
    this.persist();
    this.render();
    // 焦点回到展示态的铅笔按钮，键盘用户不会丢失位置
    if (hadFocus) this.info.editButton.focus({ preventScroll: true });
    this.controller.kick();
  };

  /** “取消”按钮、点编辑卡外面、Esc：放弃这次的修改，恢复到打开编辑卡之前，然后关闭 */
  private cancelEdit = (): void => {
    if (!this.ui.editing) return;
    if (this.editSnapshot) {
      restoreEdit(this.lib, this.editSnapshot);
      this.indexSeries();
    }
    this.finishEdit();
  };

  // ───────────── 星级和按星筛选（2026-11-20） ─────────────

  /**
   * 给“目标那一幅”打星。点星星（fromKey = false）：点到已经是的那颗就清除；
   * 数字键（fromKey = true）：1–5 直接设成几星，0 清除。
   * 放大 / 全屏时信息卡看不见，底部提示条报一下
   */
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
    this.controller.kick();
  }

  /** 只看 min 星以上（0 = 不按星筛）。一幅够格的都没有就不切换，提示一下 */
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

  /**
   * 按颜色筛选（2026-11-20）：一个色系或任意颜色，null = 不按颜色筛。
   * 还有作品没分析过主色时先补算（底部提示条显示进度），算完再筛；一幅够格的都没有就不切换
   */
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

  /**
   * 菜单里的“任意颜色”（2026-11-21 起不用系统取色框）：弹和系列调色器同一个样子的取色器，全范围模式
   * （HSV 的浓淡、明暗都能拉到两头，没有色值输入）。点“完成”才按这个颜色筛；at 是弹出的位置，没给就放在菜单旁边
   */
  private pickFilterColor(at?: { x: number; y: number }): void {
    const cur = this.colorFilter?.kind === 'hex' ? this.colorFilter.hex : '#3E7BD6';
    this.colorPicker.open({ name: '', color: cur }, at?.x ?? 300, at?.y ?? 52, {
      preview: () => {},
      commit: (hex) => void this.setColorFilter({ kind: 'hex', hex }),
      cancel: () => {},
    }, { range: 'full', title: 'color.filterMenu' });
  }

  /** 色系的名字，或者色值；中日文句子里色值两边加空格（“带 #3E7BD6 的作品”） */
  private colorName(f: ColorFilter, inSentence = true): string {
    if (f.kind === 'family') return t(`colorf.${f.family}`);
    const hex = f.hex.toUpperCase();
    return inSentence && ['zh', 'zh-TW', 'ja'].includes(lang()) ? ` ${hex} ` : hex;
  }

  /** 换了筛选条件：停在原来那一幅（它被筛掉了就停在后面最近的一幅），镜头档位不变 */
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

  /** 算一幅的主色组成（补算用）：示例数据按色块算；桌面版没有缩略图的先生成 */
  private async analyzeColors(w: Work): Promise<Swatch[] | null> {
    if (!w.path) return w.shapes ? swatchesFromShapes(w.shapes, w.bg) : null;
    if (w.broken) return null;
    const svg = imageKind(w.path) === 'svg';
    const url = await this.ensureThumb(w);
    const px = svg ? await sampleSvg(url, 32) : await sampleImage(url, 32);
    return swatchesOf(px);
  }

  // ───────────── AI 搜图（2026-11-29，附加模块） ─────────────

  /** 把当前预览集的作品交给 AI 模块（建索引、搜索的范围）。示例数据、读不了的不交 */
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

  /** 命令面板里按画面搜的那一组（模块没装好就没有） */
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

  /**
   * 结果 → 命令面板里的一组：先截出“相关”的（engine/ai-pick.ts），第一行是对全部结果的操作（只看这些 / 全部加入情绪板），
   * 后面最多列 AI_LIST 幅（带小缩略图；AI 建索引时已经生成过，取的是缓存）
   */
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

  /** 右键作品“找相似的作品”：命令面板里先列相似的；输入文字照常搜 */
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

  /** 情绪板里右键照片“找相似的作品”：从当前预览集里找，点一幅加进情绪板 */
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
          // 已经在情绪板上的不列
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

  /** 时间轴上只看这些（AI 搜索或找相似的结果） */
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

  /**
   * AI 搜图自测（环境变量 PEEKIT_AI_PROBE=1）：没装就下载（PEEKIT_AI_BASE 可以换成本地地址），等当前预览集的索引建完，
   * 搜几个词、找一次相似，每一步打到终端，前缀“[AI 自测]”
   */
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

  /** 偏好设置里“删除 AI 搜图模块”（确认之后） */
  private removeAi(): void {
    if (this.aiFilter) this.refilter(() => (this.aiFilter = null));
    void this.ai.remove().then(
      () => this.toast.show(t('ai.removed')),
      (e) => this.toast.show(t('toast.actionFailed', { msg: String(e) })),
    );
  }

  // ───────────── 原图地址（对比、置顶小窗、导出共用） ─────────────

  /** 一幅作品的原图（TIFF / RAW 是显示用大图）；示例数据、读不了返回 null */
  private async originalUrl(w: Work): Promise<string | null> {
    if (!w.path || w.broken) return null;
    if (imageKind(w.path) === 'convert') {
      const { mtime, size } = this.service.fileInfo(w.id);
      return assetUrl(await makeDisplay(w.path, mtime, size, false));
    }
    return assetUrl(w.path);
  }

  // ───────────── 置顶参考小窗（2026-11-20） ─────────────

  /** 一幅画弹成置顶小窗：长边 560，按画的比例 */
  async openWorkReference(w: Work): Promise<void> {
    const src = (await this.originalUrl(w)) ?? '';
    if (!src && !this.service.desktop) {
      this.toast.show(t('ref.desktopOnly'));
      return;
    }
    const a = w.width && w.height ? w.width / w.height : 0.8;
    const long = 560;
    const width = a >= 1 ? long : long * a, height = a >= 1 ? long / a : long;
    const q = new URLSearchParams({ ref: 'work', src, title: displayTitle(w), w: String(w.width ?? 0), h: String(w.height ?? 0) });
    await openReferenceWindow(q.toString(), width, height, displayTitle(w)).catch((err) =>
      this.toast.show(t('toast.actionFailed', { msg: String(err) })),
    );
  }

  /** 全部情绪板（自检用） */
  boardList(): readonly Board[] {
    return this.boards.boards;
  }

  /** 一个情绪板弹成置顶小窗（只读，主窗口改了跟着刷新） */
  async openBoardReference(id: string): Promise<void> {
    const b = this.boards.byId(id);
    if (!b) return;
    // 小窗是从存档读的：先把没写盘的改动写进去（性能探针冻结保存时不写）
    await this.boards.flush();
    const q = new URLSearchParams({ ref: 'board', id, title: b.name });
    await openReferenceWindow(q.toString(), 720, 520, b.name).catch((err) =>
      this.toast.show(t('toast.actionFailed', { msg: String(err) })),
    );
  }

  // ───────────── 新旧对比（2026-11-20） ─────────────

  /** id → 作品（全部作品），作品列表换了才重建；每帧判断信息卡要不要显示“对比”按钮也用它 */
  private worksById(): Map<string, Work> {
    if (this.idMapFor !== this.full.works) {
      this.idMap = new Map(this.full.works.map((w) => [w.id, w]));
      this.idMapFor = this.full.works;
    }
    return this.idMap;
  }

  private idMap = new Map<string, Work>();
  private idMapFor: readonly Work[] | null = null;

  /** 这一幅的搭档 */
  private partner(w: Work): Work | null {
    return w.pair ? partnerOf(this.worksById(), w) : null;
  }

  private partnerCached(w: Work): boolean {
    return !!this.partner(w);
  }

  /** 有搭档就打开对比，没有就先挑一幅 */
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

  /**
   * 挑一幅来和 w 对比：用命令面板，没输入时先列同系列的（离 w 的日期最远的在前，多半是重画的那一版），
   * 输入后搜全部作品。挑好就配成一对、存下来、打开对比
   */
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

  // ───────────── 创作年历（2026-11-20） ─────────────

  openCalendar(): void {
    if (this.calendar.isOpen) return;
    if (this.exporter.isOpen) this.closeExport();
    if (this.boardView.isOpen) this.closeBoard();
    if (this.ui.editing) this.finishEdit();
    if (this.controller.fullscreen) this.controller.toggleFullscreen();
    if (this.controller.magnified) this.controller.magnify(false);
    this.root.classList.add('is-calendar');
    this.calendar.show();
  }

  private closeCalendar(): void {
    if (!this.calendar.isOpen) return;
    this.calendar.hide();
    this.root.classList.remove('is-calendar');
    const a = document.activeElement;
    if (!a || a === document.body) this.stage.section.focus({ preventScroll: true });
    this.controller.kick();
  }

  // ───────────── 导出（2026-11-21） ─────────────

  /** 打开导出页。board：直接导出这个情绪板；没给但情绪板开着，就导出开着的那个 */
  openExport(board?: string): void {
    if (this.exporter.isOpen) return;
    if (!board && this.boardView.isOpen) board = this.boardView.board?.id;
    if (this.boardView.isOpen) this.closeBoard();
    if (this.calendar.isOpen) this.closeCalendar();
    if (this.ui.editing) this.finishEdit();
    if (this.controller.fullscreen) this.controller.toggleFullscreen();
    if (this.controller.magnified) this.controller.magnify(false);
    this.root.classList.add('is-export');
    this.exporter.show({ board });
  }

  private closeExport(): void {
    if (!this.exporter.isOpen) return;
    this.exporter.hide();
    this.root.classList.remove('is-export');
    const a = document.activeElement;
    if (!a || a === document.body) this.stage.section.focus({ preventScroll: true });
    this.controller.kick();
  }

  /** 自检用：按当前导出设置（改掉 patch 里的几项）把这些作品画成文件，不保存 */
  exportBytes(works: readonly Work[], patch: Partial<ExportSaved>): Promise<Uint8Array> {
    return this.exporter.render(works, { ...this.exporter.settings, ...patch });
  }

  /** 一幅的缩略图地址，没有就生成（顺手记上主色，舞台上不用再生成一次） */
  private async ensureThumb(w: Work): Promise<string> {
    if (w.thumb) return w.thumb;
    const { mtime, size } = this.service.fileInfo(w.id);
    const r = await makeThumbnail(w.path!, mtime, size);
    const url = assetUrl(r.path);
    w.thumb = url;
    if (r.color) w.bg = r.color;
    return url;
  }

  /** 年度回顾导出成一张图 */
  private async exportYear(stats: YearStats, works: readonly Work[]): Promise<void> {
    try {
      this.toast.show(t('export.rendering'), true);
      const bytes = await drawYearPoster({ stats, works, setName: this.service.current.name });
      const name = `${stats.year} ${t('calendar.title')}.png`;
      const to = await saveExport(bytes, name);
      if (to) this.toast.show(t('toast.saved', { name: to.split(/[\\/]/).pop() ?? to }));
      else this.toast.hide();
    } catch (err) {
      this.toast.show(t('toast.actionFailed', { msg: String(err) }));
    }
  }

  // ───────────── 命令面板（2026-11-20，Ctrl+K） ─────────────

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
      // 作品第一次输入时才建（几万幅时也只建一次）
      all: () => [...actions.map((a) => a.item), ...this.paletteSeries(), ...sets, ...boards, ...this.paletteWorks()],
      extra: this.aiExtra(),
    });
  }

  /** 从命令面板跳到预览里的某处：情绪板开着先关掉，焦点交还舞台 */
  private paletteGo(fn: () => void): void {
    if (this.boardView.isOpen) this.closeBoard();
    fn();
    const a = document.activeElement;
    if (!a || a === document.body) this.stage.section.focus({ preventScroll: true });
  }

  /** 跳到某一幅（被星级 / 颜色筛选藏起来了就先显示全部） */
  private goToWork(w: Work, seriesView = false): void {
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

  /** 系列：跳到这个系列最新的一幅，拉远到系列视图 */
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

  /** 常用操作；featured 的在没输入时就列出来 */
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
    // 按颜色筛选（2026-11-20）：11 个色系、任意颜色、清除
    if (this.colorFilter) add(act(t('color.showAll'), () => void this.setColorFilter(null), { keywords: 'color colour filter' }), true);
    if (this.aiFilter) add(act(t('ai.showAll'), () => this.clearAiFilter(), { keywords: 'ai scene filter' }), true);
    for (const f of COLOR_FAMILIES) {
      const name = t(`colorf.${f.key}`);
      add(act(t('color.filterFamily', { name }), () => void this.setColorFilter({ kind: 'family', family: f.key }), {
        keywords: `color colour ${f.key} ${t(`colorf.${f.key}`, undefined, 'en')}`,
      }));
    }
    add(act(t('color.pickAny'), () => this.pickFilterColor(), { keywords: 'color colour picker filter' }));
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
    // 新旧对比（2026-11-20）：当前这一幅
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

  // ───────────── 画师自检（2026-11-20）：翻转 / 灰度 / 模糊 ─────────────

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

  /**
   * 效果都写在 CSS 里（styles.css 的“画师自检”一节），这里只在 .app 上挂类：
   * check-flip / check-gray / check-blur，有一项开着时再挂 has-checks（全屏时工具条常驻）
   */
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

  /**
   * 单键快捷键（数字打星、H / G / B 自检）能不能响应：没按修饰键、不在输入框里、
   * 情绪板 / 拖起阵列 / 菜单 / 对话框 / 命令面板都没开着
   */
  private shortcutAllowed(e: KeyboardEvent): boolean {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return false;
    const target = e.target as Element | null;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return false;
    if (target?.closest?.('.menu-panel, .ctx-menu, .about-dialog, .popover, .palette')) return false;
    if (this.blockKeys() || this.menu.isOpen || this.ui.editing) return false;
    return !this.loading && this.lib.works.length > 0;
  }

  // ───────────── 右键菜单：作品 / 系列（2026-11-17 改，原来在编辑卡里）；源文件都不动 ─────────────

  private openWorkMenu(index: number, x: number, y: number): void {
    const w = this.lib.works[index];
    if (!w) return;
    const file = this.service.desktop && w.path ? w.path : null;
    const items: CtxItem[] = [{ caption: displayTitle(w) }];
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
      // RAW + JPG 合并成一幅（2026-11-18）：另存为时也可以选同名的 RAW 原片
      if (w.raw) items.push({ label: t('ctx.saveRawAs'), icon: ICON_DOWNLOAD, run: saveAs(w.raw) });
      items.push({ label: t('ctx.reveal'), icon: ICON_FOLDER, run: () => void revealInFolder(file).catch(fail) }, 'divider');
    }
    // 置顶参考小窗、新旧对比（2026-11-20）
    items.push({ label: t('ref.open'), icon: ICON_PIN, run: () => void this.openWorkReference(w) });
    // AI 搜图（2026-11-29）：找相似的作品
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
    // “未归类”不能只删系列（作品本来就在这里），只能连同照片一起删
    if (seriesId !== UNSORTED_ID) {
      items.push({ label: t('ctx.deleteSeriesKeep'), icon: ICON_REMOVE, run: () => this.deleteSeriesById(seriesId, false) });
    }
    items.push({ label: t('ctx.deleteSeriesAll'), icon: ICON_TRASH, danger: true, run: () => this.deleteSeriesById(seriesId, true) });
    this.ctxMenu.show(items, x, y, t('ctx.label', { name }));
  }

  /**
   * 右键系列 → 修改名称 / 修改颜色（2026-11-17 新增）。
   * 编辑卡开着时，改动同时写进编辑卡的快照：之后在编辑卡里点“取消”不会把这次改的名字 / 颜色也恢复掉。
   */
  private patchEditSnapshot(id: string, patch: Partial<Series>): void {
    const s = this.editSnapshot?.series.find((x) => x.id === id);
    if (s) Object.assign(s, patch);
  }

  private renameSeriesAt(s: Series, x: number, y: number): void {
    this.renamePop.open({ name: displayName(s), color: s.color }, x, y, (name) => {
      renameSeries(this.lib, s.id, name);
      this.patchEditSnapshot(s.id, { name: s.name });
      this.info.refreshEditor(); // 编辑卡里的“系列标签”框换成新名字
      this.labelsVersion++;
      this.persist();
      this.controller.kick();
    });
  }

  private recolorSeriesAt(s: Series, x: number, y: number): void {
    const original = s.color;
    this.colorPicker.open({ name: displayName(s), color: s.color }, x, y, {
      // 拖动中界面里这个系列的圆点就跟着变（只改内存，不写盘）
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

  /** 删除前的快照（撤销用）；先把编辑卡里的修改保存掉，免得放弃编辑时把删掉的东西恢复回来 */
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

  /** 删除之后停在哪：原来那幅还在就停在它，否则停在原位置往后第一幅没被删的（没有就往前找）。old、返回值都是屏幕上那一份的下标 */
  private focusAfter(old: readonly Work[], focusId: string | undefined, gone: ReadonlySet<string>): number {
    const works = this.lib.works;
    if (!works.length) return 0;
    const at = Math.max(0, old.findIndex((w) => w.id === focusId));
    const keep = old.slice(at).find((w) => !gone.has(w.id)) ?? old.slice(0, at).reverse().find((w) => !gone.has(w.id));
    return keep ? Math.max(0, works.findIndex((w) => w.id === keep.id)) : 0;
  }

  /** 换掉作品列表后（删除、撤销）：镜头不变，焦点交还舞台 */
  private afterRemoval(focus: number): void {
    const hadFocus = this.root.contains(document.activeElement) && document.activeElement !== this.stage.section;
    this.showView(focus, true);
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
    // 按星筛选时也是整个系列（包括被筛掉的那些）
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

  /** 撤销最近一次右键删除：作品列表、归属、系列列表恢复原样，“已移除”的标记去掉 */
  private runUndo(snap: UndoSnapshot): void {
    if (this.undo !== snap) return;
    this.undo = null;
    if (this.ui.editing) this.finishEdit();
    this.full.works = snap.works;
    for (const w of this.full.works) w.series = snap.seriesOf.get(w.id) ?? w.series;
    this.full.series = snap.series.map((s) => ({ ...s }));
    // 按星筛选时重新筛一遍（期间可能换过筛选线）
    this.lib = this.viewOf(this.full);
    this.indexSeries();
    this.service.restoreWorks(snap.removed, this.full);
    const focus = Math.max(0, this.lib.works.findIndex((w) => w.id === snap.focusId));
    this.afterRemoval(focus);
    this.toast.show(t('toast.undone'));
  }

  // ───────────── 每帧渲染 ─────────────

  render(): void {
    const works = this.lib.works;
    const n = works.length;
    const m = this.m;
    const vw = window.innerWidth, vh = window.innerHeight;

    // 情绪板和拖起阵列；情绪板完全盖住舞台时，舞台和信息卡这些都不用画
    this.picker.render();
    this.boardView.render();
    const cover = this.boardView.covering;
    if (cover !== this.boardCover) {
      this.boardCover = cover;
      this.root.classList.toggle('is-board', cover);
    }
    if (cover) return;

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
      // HANDOFF §8 空状态：舞台只显示玻璃网格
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
    // 全屏时换了作品（左右切换、时间轴）：缩放回到适应屏幕
    if (cur !== this.fsCur) {
      this.fsCur = cur;
      if (m.fzT !== 1 || m.fpxT !== 0 || m.fpyT !== 0) this.controller.resetFsView();
    }
    // 同系列的所有作品（含当前，查表）；系列视图的缩略图按窗口能放下的数量分页
    const series = this.membersOf(wc.series);
    if (cur !== this.pageCur) {
      this.pageCur = cur;
      this.pageSel = null; // 换了作品：回到“当前那幅所在的页”
    }
    // 分页结果在系列、当前作品、每页容量、手动翻页都没变时沿用（不每帧重算，数组身份也不变）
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

    this.requestHiRes(wc);
    // 左上角计数圆环外圈的主题色：左右翻动中直接用每幅的主色（零开销，颜色跟着快速流动），
    // 停下后再抓完整的主题色（有缓存）
    const flipping = this.ui.axis === 'x' || Math.abs(m.pos - m.posT) > 0.002 || Math.abs(m.posV) > 0.05;
    this.palette.request(wc, flipping);
    // 缩略图队列：当前位置附近优先；系列视图里这一页的缩略图排最前（同系列的作品可能离得很远）
    if (this.thumbs && (cur !== this.loaderCur || works !== this.loaderWorks || page.items !== this.loaderPage)) {
      this.loaderCur = cur;
      this.loaderWorks = works;
      this.loaderPage = page.items;
      this.thumbs.update(works, cur, zc > 0.01 ? page.items : []);
    }
    // 这一帧哪些 GIF 用动图（中间、两侧、系列视图这一页，有数量上限）
    const anim = this.pickAnimated(works, cur, page.items, zc, mag);
    // 画面在动（拖动、甩动、推拉镜头、放大缩小、缩略图翻页入场）时，中间那幅以外的 GIF 先暂停：
    // 两侧的画作在磨砂玻璃后面，动图每换一帧都要重算滤镜和玻璃的背景模糊，和画面移动叠在一起就掉帧。
    // 循环停下前的最后一帧各个值都已吸附到位，这时恢复播放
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

    // 放大层：从舞台中间那张卡片的位置长出来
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
      // 全屏时的滚轮缩放 / 平移（只在全屏里有，其余时候是适应屏幕）
      view: { z: m.fz, px: m.fpx, py: m.fpy },
      animating:
        Math.abs(m.mag - m.magT) > 1e-3 || Math.abs(m.magV) > 1e-3 || Math.abs(m.fs - m.fsT) > 1e-3 || Math.abs(m.fsV) > 1e-3 ||
        Math.abs(m.fz - m.fzT) > 1e-3 || Math.abs(m.fzV) > 1e-3,
    });
    // 缩放倍率：100% = 原图一个像素对一个屏幕物理像素（和 Windows 照片查看器一样）
    if (this.zoomBadge.classList.contains('is-visible')) {
      const b = magnifyTargets(aspectOf(wc), vw, vh).full;
      this.zoomBadgeText.text(`${zoomPercent(m.fz, b.w, wc.width, window.devicePixelRatio || 1)}%`);
    }

    // 放大时信息卡、时间轴、提示、系列胶囊淡出，不挡画
    const uiOpacity = 1 - mag;
    // 放大着（含全屏）：画师自检的工具条浮出来（CSS 按这个类）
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
        // 和打开时比有没有改动：没有改动时“取消”按钮不可点
        dirty: this.editDirty,
      };
    }
    // 当前作品在系列里的序号（系列成员按时间先后排好的下标，二分查找）
    const index = Math.max(0, sortedIndexOf(series, cur)) + 1;
    this.info.render({
      work: wc, series: sc, count: series.length, index, frac, zoom: zc, edit, interactive: mag <= 0.5,
      paired: !!wc.pair && this.partnerCached(wc),
    });
    this.timeline.render({
      works, cur, pos: m.pos, vel: m.posV, labelsVersion: this.labelsVersion, members: series,
      // 同系列刻度用系列的主题色高亮；未归类保持原来的灰色（2026-11-18）
      seriesColor: wc.series === UNSORTED_ID ? null : sc.color,
    });

    if (cur !== this.announced) {
      // 首次渲染不播报，之后每次切换作品播报“标题，日期，系列名”
      if (this.announced >= 0) {
        this.hud.announce(
          t('announce', { title: displayTitle(wc), date: wc.date || t('date.unknown'), series: displayName(sc) }),
        );
      }
      this.announced = cur;
    }
  }
}
