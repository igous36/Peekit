// Year review poster export studio (mirrors ExportView's live preview + side panel)

import type { Work } from '../data/types';
import { t, type MessageKey } from '../i18n';
import { yearStats, type YearStats } from '../engine/calendar';
import {
  loadCalendarExportSettings, loadCalendarProfile, saveCalendarExportSettings, saveCalendarProfile,
  type CalendarExportSettings, type CalendarProfile, type PosterSpacing, type PosterThemeId,
  type ResolvedMonthShowcase,
} from '../engine/showcase';
import {
  drawYearPoster, loadDataImage, POSTER_THEMES, renderYearPosterCanvas, type LoadedPosterImage,
} from './year-poster';
import { el, svgIcon, ICON_CLOSE, ICON_PREV, ICON_USER } from './dom';

const THEMES: readonly PosterThemeId[] = ['paper', 'white', 'gray', 'ink'];
const THEME_KEYS: Record<PosterThemeId, MessageKey> = {
  paper: 'export.bg.paper',
  white: 'export.bg.white',
  gray: 'export.bg.gray',
  ink: 'export.bg.ink',
};
const PAD = 40;

export interface YearExportSession {
  year: number;
  works: readonly Work[];
  showcase: readonly ResolvedMonthShowcase[];
  rawActivity: Map<string, number> | null;
  ignoreBg: boolean;
}

export interface YearExportHost {
  series: (id: string) => { name: string; color: string };
  colorsOf: (w: Work, ignoreBg: boolean) => { hex: string; share: number }[] | null;
  loadWorkImage: (w: Work) => Promise<LoadedPosterImage | null>;
  loadFileImage: (file: { filePath: string; mtime?: number; size?: number }) => Promise<LoadedPosterImage | null>;
  pickAvatar: () => Promise<string | null>;
  save: (bytes: Uint8Array, fileName: string) => Promise<string | null>;
  toast: (msg: string, sticky?: boolean) => void;
  close: () => void;
}

const fmtNum = (n: number): string => n.toLocaleString();

export class YearExportView {
  readonly root: HTMLElement;
  private preview: HTMLElement;
  private stage: HTMLElement;
  private info: HTMLElement;
  private saveBtn: HTMLButtonElement;
  private saveLabel: HTMLElement;
  private nameInput: HTMLInputElement;
  private avatarBtn: HTMLButtonElement;
  private avatarClear: HTMLButtonElement;
  private syncers: (() => void)[] = [];

  private settings: CalendarExportSettings = loadCalendarExportSettings();
  private profile: CalendarProfile = loadCalendarProfile();
  private session: YearExportSession | null = null;
  private cachedPlates: (LoadedPosterImage | null)[] = [];
  private cachedAvatar: LoadedPosterImage | null = null;
  private open = false;
  private busy = false;
  private gen = 0;
  private renderTimer = 0;
  private returnFocus: HTMLElement | null = null;

  constructor(private host: YearExportHost) {
    const back = el('button', { type: 'button', class: 'board-back', 'data-i18n-title': 'calendar.backToCal', 'data-i18n-aria': 'calendar.backToCal' }, [
      svgIcon(ICON_PREV, 16),
      el('span', { 'data-i18n': 'calendar.title' }, [t('calendar.title')]),
    ]);
    back.addEventListener('click', () => this.host.close());
    const bar = el('div', { class: 'board-bar cal-bar' }, [
      back,
      el('span', { class: 'board-bar-sep', 'aria-hidden': 'true' }),
      el('h1', { class: 'cal-title', 'data-i18n': 'calendar.exportTitle' }, [t('calendar.exportTitle')]),
    ]);

    this.stage = el('div', { class: 'export-stage' });
    this.preview = el('div', { class: 'export-preview', role: 'img', 'data-i18n-aria': 'export.preview' }, [this.stage]);

    this.nameInput = el('input', {
      type: 'text',
      class: 'series-input export-input',
      maxlength: '40',
      autocomplete: 'off',
      spellcheck: 'false',
      'data-i18n-placeholder': 'calendar.profileNamePlaceholder',
      placeholder: t('calendar.profileNamePlaceholder'),
    });
    this.nameInput.addEventListener('input', () => {
      this.profile = { ...this.profile, name: this.nameInput.value.slice(0, 40) };
      saveCalendarProfile(this.profile);
      this.schedulePreview(120);
    });

    this.avatarBtn = el('button', {
      type: 'button',
      class: 'yex-avatar-btn',
      'data-i18n-title': 'calendar.profileAvatar',
      'data-i18n-aria': 'calendar.profileAvatar',
    });
    this.avatarBtn.addEventListener('click', () => {
      void this.host.pickAvatar().then(async (dataUrl) => {
        if (!dataUrl || !this.open) return;
        this.profile = { ...this.profile, avatar: dataUrl };
        saveCalendarProfile(this.profile);
        this.cachedAvatar?.close();
        this.cachedAvatar = await loadDataImage(dataUrl);
        this.syncAvatar();
        this.schedulePreview(0);
      });
    });

    this.avatarClear = el('button', {
      type: 'button',
      class: 'yex-avatar-clear',
      'data-i18n-title': 'calendar.profileAvatarClear',
      'data-i18n-aria': 'calendar.profileAvatarClear',
    }, [svgIcon(ICON_CLOSE, 12)]);
    this.avatarClear.addEventListener('click', () => {
      this.profile = { ...this.profile, avatar: '' };
      saveCalendarProfile(this.profile);
      this.cachedAvatar?.close();
      this.cachedAvatar = null;
      this.syncAvatar();
      this.schedulePreview(0);
    });

    this.info = el('p', { class: 'export-info' });
    this.saveLabel = el('span', { 'data-i18n': 'export.save' }, [t('export.save')]);
    this.saveBtn = el('button', { type: 'button', class: 'pop-btn pop-btn--primary export-save' }, [this.saveLabel]);
    this.saveBtn.addEventListener('click', () => void this.doSave());

    const scroll = el('div', { class: 'export-panel-scroll' }, this.controls());
    const panel = el('aside', { class: 'export-panel', 'data-i18n-aria': 'calendar.exportTitle' }, [
      scroll,
      el('div', { class: 'export-foot' }, [this.info, this.saveBtn]),
    ]);

    this.root = el('section', { class: 'export year-export', hidden: true, 'data-i18n-aria': 'calendar.exportTitle' }, [
      this.preview,
      el('div', { class: 'board-drag', 'data-tauri-drag-region': '' }),
      bar,
      panel,
    ]);

    document.addEventListener('keydown', (e) => {
      if (!this.open || e.defaultPrevented || e.key !== 'Escape') return;
      const tg = e.target as HTMLElement | null;
      if (tg?.closest?.('.menu-panel, .ctx-menu, .about-dialog, .palette')) return;
      e.preventDefault();
      e.stopPropagation();
      if (tg instanceof HTMLInputElement) tg.blur();
      else this.host.close();
    }, true);

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      if (!this.open) return;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => this.schedulePreview(0), 120);
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(session: YearExportSession): void {
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.disposeCache();
    this.session = session;
    this.settings = { ...loadCalendarExportSettings(), ignoreBg: session.ignoreBg };
    this.profile = loadCalendarProfile();
    this.nameInput.value = this.profile.name;
    this.syncAvatar();
    this.open = true;
    this.root.hidden = false;
    void this.root.offsetWidth;
    this.root.classList.add('is-open');
    this.sync();
    this.preview.scrollTop = 0;
    void this.preloadAndRender();
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.gen++;
    window.clearTimeout(this.renderTimer);
    this.root.classList.remove('is-open');
    this.root.hidden = true;
    this.stage.replaceChildren();
    this.disposeCache();
    this.session = null;
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
  }

  refresh(): void {
    if (!this.open) return;
    this.sync();
    this.schedulePreview(0);
  }

  private disposeCache(): void {
    this.cachedAvatar?.close();
    this.cachedAvatar = null;
    for (const p of this.cachedPlates) p?.close();
    this.cachedPlates = [];
  }

  private hasArtikitInYear(): boolean {
    const act = this.session?.rawActivity;
    if (!act || !act.size || !this.session) return false;
    const prefix = `${this.session.year}-`;
    for (const [k, v] of act) {
      if (k.startsWith(prefix) && v > 0) return true;
    }
    return false;
  }

  private computeStats(): YearStats | null {
    const s = this.session;
    if (!s) return null;
    const act = this.hasArtikitInYear() && this.settings.useArtikit ? s.rawActivity : null;
    return yearStats(
      s.works,
      s.year,
      (i) => this.host.colorsOf(s.works[i], this.settings.ignoreBg),
      act,
    );
  }

  private async preloadAndRender(): Promise<void> {
    const s = this.session;
    if (!s) return;
    const gen = ++this.gen;
    const [avatar, plates] = await Promise.all([
      loadDataImage(this.profile.avatar),
      Promise.all(s.showcase.map(async (slot) => {
        if (slot.kind === 'work' && slot.work && slot.work.path) {
          return this.host.loadWorkImage(slot.work).catch(() => null);
        }
        if (slot.kind === 'file' && slot.filePath) {
          return this.host.loadFileImage({ filePath: slot.filePath, mtime: slot.mtime, size: slot.size }).catch(() => null);
        }
        return null;
      })),
    ]);
    if (!this.open || gen !== this.gen) {
      avatar?.close();
      for (const p of plates) p?.close();
      return;
    }
    this.disposeCache();
    this.cachedAvatar = avatar;
    this.cachedPlates = plates;
    await this.renderPreviewNow(gen);
  }

  private schedulePreview(delay: number): void {
    window.clearTimeout(this.renderTimer);
    const gen = ++this.gen;
    if (delay <= 0) {
      void this.renderPreviewNow(gen);
      return;
    }
    this.renderTimer = window.setTimeout(() => void this.renderPreviewNow(gen), delay);
  }

  private async renderPreviewNow(gen: number): Promise<void> {
    const s = this.session;
    const stats = this.computeStats();
    if (!this.open || !s || !stats) return;
    const canvas = await renderYearPosterCanvas({
      stats,
      works: s.works,
      showcase: s.showcase,
      profile: this.profile,
      settings: this.settings,
      series: this.host.series,
      cachedPlates: this.cachedPlates,
      cachedAvatar: this.cachedAvatar,
    });
    if (!this.open || gen !== this.gen) {
      canvas.width = canvas.height = 0;
      return;
    }
    const pw = Math.max(240, this.preview.clientWidth - PAD * 2);
    const scale = Math.min(680, pw) / canvas.width;
    const dispW = Math.round(canvas.width * scale);
    const dispH = Math.round(canvas.height * scale);
    canvas.className = 'yex-canvas';
    canvas.style.width = `${dispW}px`;
    canvas.style.height = `${dispH}px`;
    const wrap = el('div', { class: 'export-sheet-wrap' }, [canvas]);
    wrap.style.width = `${dispW}px`;
    wrap.style.height = `${dispH}px`;
    this.stage.replaceChildren(wrap);
    this.info.textContent = `${this.settings.format.toUpperCase()}  ·  ${fmtNum(canvas.width)} × ${fmtNum(canvas.height)} px`;
  }

  private sync(): void {
    for (const f of this.syncers) f();
  }

  private syncAvatar(): void {
    const has = !!this.profile.avatar;
    this.avatarBtn.classList.toggle('has-img', has);
    this.avatarClear.hidden = !has;
    if (has) {
      this.avatarBtn.replaceChildren(el('img', { src: this.profile.avatar, alt: '', draggable: 'false' }));
    } else {
      this.avatarBtn.replaceChildren(svgIcon(ICON_USER, 18));
    }
  }

  private set<K extends keyof CalendarExportSettings>(k: K, v: CalendarExportSettings[K]): void {
    this.settings = { ...this.settings, [k]: v };
    saveCalendarExportSettings(this.settings);
    this.sync();
    this.schedulePreview(0);
  }

  private seg<T>(label: MessageKey, opts: readonly (readonly [T, MessageKey | string])[], get: () => T, set: (v: T) => void): HTMLElement {
    const btns = opts.map(([v, text]) => {
      const isKey = /^[a-z]+\.[\w.-]+$/.test(text);
      const b = el('button', {
        type: 'button',
        role: 'radio',
        class: 'export-seg-btn',
        ...(isKey ? { 'data-i18n': text } : {}),
      }, [isKey ? t(text as MessageKey) : text]);
      b.addEventListener('click', () => set(v));
      return [v, b] as const;
    });
    const group = el('div', { class: 'export-seg', role: 'radiogroup', 'data-i18n-aria': label, 'aria-label': t(label) }, btns.map(([, b]) => b));
    group.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const i = btns.findIndex(([v]) => v === get());
      const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length;
      set(btns[j][0]);
      btns[j][1].focus();
    });
    this.syncers.push(() => {
      for (const [v, b] of btns) {
        const on = v === get();
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      }
    });
    return group;
  }

  private row(label: MessageKey, control: HTMLElement): HTMLElement {
    return el('div', { class: 'export-row' }, [el('span', { class: 'export-label', 'data-i18n': label }, [t(label)]), control]);
  }

  private toggle(labelKey: MessageKey, get: () => boolean, set: (v: boolean) => void, visible?: () => boolean): HTMLElement {
    const text = el('span', { class: 'export-label', 'data-i18n': labelKey }, [t(labelKey)]);
    const knob = el('span', { class: 'toggle', 'aria-hidden': 'true' }, [el('span', { class: 'toggle-knob' })]);
    const b = el('button', { type: 'button', role: 'switch', class: 'export-switch' }, [text, knob]);
    b.addEventListener('click', () => set(!get()));
    this.syncers.push(() => {
      text.textContent = t(labelKey);
      b.setAttribute('aria-checked', String(get()));
      knob.classList.toggle('is-on', get());
      if (visible) b.hidden = !visible();
    });
    return b;
  }

  private controls(): HTMLElement[] {
    const dots = THEMES.map((k) => {
      const sw = el('span', { class: 'export-bg-fill' });
      sw.style.background = POSTER_THEMES[k].bg;
      const key = THEME_KEYS[k];
      const b = el('button', {
        type: 'button',
        role: 'radio',
        class: 'export-bg',
        'data-i18n-aria': key,
        'aria-label': t(key),
        'data-i18n-title': key,
        title: t(key),
      }, [sw]);
      b.addEventListener('click', () => this.set('theme', k));
      this.syncers.push(() => b.setAttribute('aria-checked', String(this.settings.theme === k)));
      return b;
    });
    const bgs = el('div', { class: 'export-bgs', role: 'radiogroup', 'data-i18n-aria': 'export.bg', 'aria-label': t('export.bg') }, dots);

    const margins: readonly (readonly [PosterSpacing, MessageKey])[] = [
      [0, 'export.small'],
      [1, 'export.medium'],
      [2, 'export.large'],
    ];
    const densities: readonly (readonly [PosterSpacing, MessageKey])[] = [
      [0, 'calendar.densityCompact'],
      [1, 'calendar.densityNormal'],
      [2, 'calendar.densityRelaxed'],
    ];

    const avatarRow = el('div', { class: 'yex-profile-row' }, [
      el('div', { class: 'yex-avatar-wrap' }, [this.avatarBtn, this.avatarClear]),
      this.nameInput,
    ]);

    return [
      el('h2', { class: 'export-h', 'data-i18n': 'calendar.exportProfile' }, [t('calendar.exportProfile')]),
      avatarRow,

      el('h2', { class: 'export-h', 'data-i18n': 'calendar.exportModules' }, [t('calendar.exportModules')]),
      this.toggle('calendar.modStats', () => this.settings.stats, (v) => this.set('stats', v)),
      this.toggle('calendar.heatTitle', () => this.settings.heatmap, (v) => this.set('heatmap', v)),
      this.toggle('calendar.monthsTitle', () => this.settings.months, (v) => this.set('months', v)),
      this.toggle('calendar.colorsTitle', () => this.settings.colors, (v) => this.set('colors', v)),
      this.toggle('calendar.ignoreBg', () => this.settings.ignoreBg, (v) => this.set('ignoreBg', v), () => this.settings.colors),
      this.toggle('calendar.showcaseTitle', () => this.settings.showcase, (v) => this.set('showcase', v)),
      this.toggle('calendar.seriesTitle', () => this.settings.series, (v) => this.set('series', v)),
      this.toggle('calendar.modArtikit', () => this.settings.useArtikit, (v) => this.set('useArtikit', v), () => this.hasArtikitInYear()),

      el('h2', { class: 'export-h', 'data-i18n': 'export.look' }, [t('export.look')]),
      this.row('export.bg', bgs),
      this.row('export.margin', this.seg('export.margin', margins, () => this.settings.margin, (v) => this.set('margin', v))),
      this.row('calendar.exportDensity', this.seg('calendar.exportDensity', densities, () => this.settings.density, (v) => this.set('density', v))),
      this.toggle('calendar.exportWatermark', () => this.settings.watermark, (v) => this.set('watermark', v)),

      el('h2', { class: 'export-h', 'data-i18n': 'export.output' }, [t('export.output')]),
      this.row('export.format', this.seg('export.format', [['png', 'PNG'], ['jpg', 'JPG']] as const, () => this.settings.format, (v) => this.set('format', v))),
    ];
  }

  private async doSave(): Promise<void> {
    if (this.busy || !this.session) return;
    const stats = this.computeStats();
    if (!stats) return;
    this.busy = true;
    this.root.classList.add('is-busy');
    this.saveBtn.disabled = true;
    this.saveLabel.textContent = t('export.rendering');
    try {
      const bytes = await drawYearPoster({
        stats,
        works: this.session.works,
        showcase: this.session.showcase,
        profile: this.profile,
        settings: this.settings,
        series: this.host.series,
        cachedPlates: this.cachedPlates,
        cachedAvatar: this.cachedAvatar,
      });
      this.saveLabel.textContent = t('export.saving');
      const ext = this.settings.format;
      const fileName = `${stats.year} ${t('calendar.title')}.${ext}`;
      const to = await this.host.save(bytes, fileName);
      if (to) this.host.toast(t('toast.saved', { name: to.split(/[\\/]/).pop() ?? to }));
    } catch (err) {
      this.host.toast(t('toast.actionFailed', { msg: String(err) }));
    } finally {
      this.busy = false;
      this.root.classList.remove('is-busy');
      this.saveBtn.disabled = false;
      this.saveLabel.textContent = t('export.save');
    }
  }
}
