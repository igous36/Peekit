// Creation calendar page

import type { Work } from '../data/types';
import { lang, langTag, t } from '../i18n';
import { monthLabel } from '../engine/months';
import {
  activityHeatLevel, dayKey, firstDayOfWeek, workDay, yearGrid, yearStats, yearsOf, type YearStats,
} from '../engine/calendar';
import {
  loadCalendarModules, loadCalendarProfile, resolveYearShowcase, saveCalendarModules, saveCalendarProfile, showcaseKey,
  type CalendarModules, type CalendarProfile, type MonthShowcaseOverride, type ResolvedMonthShowcase,
} from '../engine/showcase';
import { fillArt } from './art';
import { ShowcasePicker, type ExternalImagePick } from './showcase-picker';
import {
  el, svgIcon, ICON_CLOSE, ICON_DOWNLOAD, ICON_NEXT, ICON_PLUS, ICON_PREV, ICON_REFRESH, ICON_USER,
} from './dom';

const SVG_NS = 'http://www.w3.org/2000/svg';
const p2 = (n: number) => String(n).padStart(2, '0');

export interface CalendarExportPayload {
  stats: YearStats;
  works: readonly Work[];
  showcase: readonly ResolvedMonthShowcase[];
  profile: CalendarProfile;
  modules: CalendarModules;
}

export interface CalendarHost {
  works: () => readonly Work[];
  series: (id: string) => { name: string; color: string };
  colorsOf: (w: Work, ignoreBg: boolean) => { hex: string; share: number }[] | null;
  missingColors: (works: readonly Work[]) => number;
  analyzeColors: (works: readonly Work[]) => Promise<void>;
  activity: () => Promise<Map<string, number> | null>;
  showcaseOverrides: () => Readonly<Record<string, MonthShowcaseOverride>>;
  setShowcaseOverride: (key: string, ov: MonthShowcaseOverride | null) => void;
  clearYearShowcase: (year: number) => void;
  thumbOf: (w: Work) => Promise<string | null>;
  fileThumbOf: (file: { filePath: string; mtime?: number; size?: number }) => Promise<string | null>;
  pickExternalImage: () => Promise<ExternalImagePick | null>;
  pickAvatar: () => Promise<string | null>;
  go: (w: Work) => void;
  close: () => void;
  exportYear: (payload: CalendarExportPayload) => void;
}

function formatHours(totalMinutes: number): string {
  const h = Math.max(0.1, Math.round((totalMinutes / 60) * 10) / 10);
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

function plateNumeralSvg(month: number, right: boolean): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'cal-plate-num');
  svg.setAttribute('viewBox', '-8 -8 104 58');
  svg.setAttribute('width', '104');
  svg.setAttribute('height', '58');
  svg.setAttribute('aria-hidden', 'true');
  const txt = document.createElementNS(SVG_NS, 'text');
  txt.setAttribute('x', right ? '88' : '0');
  txt.setAttribute('y', '42');
  txt.setAttribute('text-anchor', right ? 'end' : 'start');
  txt.setAttribute('paint-order', 'stroke fill');
  txt.setAttribute('stroke-linejoin', 'round');
  txt.setAttribute('stroke-linecap', 'round');
  txt.textContent = p2(month);
  svg.append(txt);
  return svg;
}

export class CalendarView {
  readonly root: HTMLElement;
  private scroll: HTMLElement;
  private yearLabel: HTMLElement;
  private prevYear: HTMLButtonElement;
  private nextYear: HTMLButtonElement;
  private tip: HTMLElement;
  private picker: ShowcasePicker;
  private year = 0;
  private years: number[] = [];
  private stats: YearStats | null = null;
  private works: readonly Work[] = [];
  private showcase: ResolvedMonthShowcase[] = [];
  private rawActivity: Map<string, number> | null = null;
  private activityToken = 0;
  private showcaseSeq = 0;
  private showcaseCardEl: HTMLElement | null = null;
  private open = false;
  private profile: CalendarProfile = loadCalendarProfile();
  private modules: CalendarModules = loadCalendarModules();
  private returnFocus: HTMLElement | null = null;

  constructor(private host: CalendarHost) {
    const back = el('button', { type: 'button', class: 'board-back', 'data-i18n-title': 'board.back', 'data-i18n-aria': 'board.back' }, [
      svgIcon(ICON_PREV, 16), el('span', { 'data-i18n': 'board.backShort' }),
    ]);
    back.addEventListener('click', () => this.host.close());
    this.prevYear = el('button', { type: 'button', class: 'icon-btn cal-year-btn', 'data-i18n-aria': 'calendar.prevYear' }, [svgIcon(ICON_PREV, 16)]);
    this.nextYear = el('button', { type: 'button', class: 'icon-btn cal-year-btn', 'data-i18n-aria': 'calendar.nextYear' }, [svgIcon(ICON_NEXT, 16)]);
    this.yearLabel = el('span', { class: 'cal-year-label' });
    this.prevYear.addEventListener('click', () => this.stepYear(-1));
    this.nextYear.addEventListener('click', () => this.stepYear(1));
    const exportBtn = el('button', { type: 'button', class: 'cal-export' }, [svgIcon(ICON_DOWNLOAD, 16), el('span', { 'data-i18n': 'calendar.export' })]);
    exportBtn.addEventListener('click', () => {
      if (!this.stats) return;
      this.host.exportYear({
        stats: this.stats,
        works: this.works,
        showcase: this.showcase,
        profile: { ...this.profile },
        modules: { ...this.modules },
      });
    });
    const bar = el('div', { class: 'board-bar cal-bar' }, [
      back,
      el('span', { class: 'board-bar-sep', 'aria-hidden': 'true' }),
      el('h1', { class: 'cal-title', 'data-i18n': 'calendar.title' }),
      el('span', { class: 'cal-year' }, [this.prevYear, this.yearLabel, this.nextYear]),
    ]);
    this.scroll = el('div', { class: 'cal-scroll' });
    this.tip = el('div', { class: 'cal-tip', 'aria-hidden': 'true' });
    this.picker = new ShowcasePicker({
      works: () => this.works,
      thumbOf: (w) => this.host.thumbOf(w),
      fileThumbOf: (f) => this.host.fileThumbOf(f),
      pickExternalImage: () => this.host.pickExternalImage(),
      onChange: (year, month, ov) => {
        this.host.setShowcaseOverride(showcaseKey(year, month), ov);
        this.showcase = resolveYearShowcase(this.works, this.year, this.host.showcaseOverrides());
        this.rebuildShowcaseInPlace();
        return this.showcase[month - 1];
      },
    });
    this.root = el('section', { class: 'calendar', hidden: true, 'data-i18n-aria': 'calendar.title' }, [
      this.scroll,
      el('div', { class: 'board-drag', 'data-tauri-drag-region': '' }),
      bar,
      exportBtn,
      this.tip,
      this.picker.root,
    ]);
    document.addEventListener('keydown', (e) => {
      if (!this.open || e.defaultPrevented || this.picker.isOpen) return;
      const tg = e.target as HTMLElement | null;
      if (tg instanceof HTMLInputElement || tg?.closest?.('.menu-panel, .ctx-menu, .about-dialog, .palette, .popover')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.host.close();
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !tg?.closest?.('.cal-heat')) {
        e.preventDefault();
        e.stopPropagation();
        this.stepYear(e.key === 'ArrowLeft' ? -1 : 1);
      }
    }, true);
    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      if (!this.open) return;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => this.build(), 120);
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.works = this.host.works();
    this.years = yearsOf(this.works);
    this.year = this.years[0] ?? new Date().getFullYear();
    this.open = true;
    this.root.hidden = false;
    void this.root.offsetWidth;
    this.root.classList.add('is-open');
    this.build();
    this.scroll.scrollTop = 0;
    this.prevYear.focus({ preventScroll: true });
    const token = ++this.activityToken;
    void this.host.activity().then((map) => {
      if (!this.open || token !== this.activityToken) return;
      this.rawActivity = map;
      this.build();
    }).catch(() => {});
  }

  hide(): void {
    if (!this.open) return;
    this.picker.close();
    this.open = false;
    this.root.classList.remove('is-open');
    this.root.hidden = true;
    this.tip.classList.remove('is-shown');
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
  }

  refresh(): void {
    if (!this.open) return;
    this.works = this.host.works();
    this.years = yearsOf(this.works);
    if (!this.years.includes(this.year) && this.years.length) this.year = this.years[0];
    this.build();
  }

  private stepYear(dir: -1 | 1): void {
    const i = this.years.indexOf(this.year);
    const j = i - dir;
    if (i < 0 || j < 0 || j >= this.years.length) return;
    this.picker.close();
    this.year = this.years[j];
    this.build();
  }

  private hasArtikitInYear(): boolean {
    if (!this.rawActivity || !this.rawActivity.size) return false;
    const prefix = `${this.year}-`;
    for (const [k, v] of this.rawActivity) {
      if (k.startsWith(prefix) && v > 0) return true;
    }
    return false;
  }

  private setModule<K extends keyof CalendarModules>(key: K, value: CalendarModules[K]): void {
    this.modules = { ...this.modules, [key]: value };
    saveCalendarModules(this.modules);
    this.build();
  }

  private build(): void {
    const works = this.works;
    const hasArtikit = this.hasArtikitInYear();
    const activity = hasArtikit && this.modules.useArtikit ? this.rawActivity : null;
    const stats = (this.stats = yearStats(
      works,
      this.year,
      (i) => this.host.colorsOf(works[i], this.modules.ignoreBg),
      activity,
    ));
    this.showcase = resolveYearShowcase(works, this.year, this.host.showcaseOverrides());
    const i = this.years.indexOf(this.year);
    this.yearLabel.textContent = String(this.year);
    this.prevYear.disabled = i < 0 || i >= this.years.length - 1;
    this.nextYear.disabled = i <= 0;
    const L = lang();
    const fmt = new Intl.NumberFormat(langTag(L));

    if (!stats.total) {
      this.showcaseCardEl = null;
      this.scroll.replaceChildren(el('div', { class: 'cal-empty' }, [t('calendar.empty')]));
      return;
    }

    const hero = this.heroBlock(stats, fmt);
    const modulesBar = this.modulesBar(hasArtikit);
    const blocks: HTMLElement[] = [hero, modulesBar];

    if (this.modules.stats) blocks.push(this.statsBlock(stats, fmt, L));
    if (this.modules.heatmap) blocks.push(this.heatCard(stats));

    const rowCards: HTMLElement[] = [];
    if (this.modules.months) rowCards.push(this.monthsCard(stats));
    if (this.modules.colors) rowCards.push(this.colorsCard(stats));
    if (rowCards.length) {
      blocks.push(el('div', { class: `cal-row${rowCards.length === 1 ? ' is-single' : ''}` }, rowCards));
    }

    if (this.modules.showcase) {
      this.showcaseCardEl = this.showcaseCard(stats, this.showcase);
      blocks.push(this.showcaseCardEl);
    } else {
      this.showcaseCardEl = null;
    }

    if (this.modules.series && stats.series.length) {
      blocks.push(this.seriesCard(stats));
    }

    this.scroll.replaceChildren(el('div', { class: 'cal-page' }, blocks));
  }

  private rebuildShowcaseInPlace(): void {
    if (!this.stats || !this.modules.showcase || !this.showcaseCardEl || !this.showcaseCardEl.parentElement) return;
    const next = this.showcaseCard(this.stats, this.showcase);
    this.showcaseCardEl.replaceWith(next);
    this.showcaseCardEl = next;
  }

  private heroBlock(stats: YearStats, fmt: Intl.NumberFormat): HTMLElement {
    const main = el('div', { class: 'cal-hero-main' }, [
      el('p', { class: 'cal-hero-year' }, [String(this.year)]),
      el('p', { class: 'cal-hero-sub' }, [t('calendar.subtitle', { n: fmt.format(stats.total) })]),
    ]);

    const nameInput = el('input', {
      type: 'text',
      class: 'cal-profile-name',
      value: this.profile.name,
      maxlength: '40',
      placeholder: t('calendar.profileNamePlaceholder'),
      'aria-label': t('calendar.profileNamePlaceholder'),
      autocomplete: 'off',
      spellcheck: 'false',
    });
    nameInput.addEventListener('input', () => {
      this.profile = { ...this.profile, name: nameInput.value.slice(0, 40) };
      saveCalendarProfile(this.profile);
    });

    const avatarBtn = el('button', {
      type: 'button',
      class: 'cal-avatar',
      title: t('calendar.profileAvatar'),
      'aria-label': t('calendar.profileAvatar'),
    });
    const clearBtn = el('button', {
      type: 'button',
      class: 'cal-avatar-clear',
      title: t('calendar.profileAvatarClear'),
      'aria-label': t('calendar.profileAvatarClear'),
    }, [svgIcon(ICON_CLOSE, 11)]);

    const syncAvatar = () => {
      const has = !!this.profile.avatar;
      avatarBtn.classList.toggle('has-img', has);
      clearBtn.hidden = !has;
      if (has) {
        const img = el('img', { src: this.profile.avatar, alt: '', draggable: 'false' });
        avatarBtn.replaceChildren(img);
      } else {
        avatarBtn.replaceChildren(svgIcon(ICON_USER, 22));
      }
    };
    syncAvatar();

    avatarBtn.addEventListener('click', () => {
      void this.host.pickAvatar().then((dataUrl) => {
        if (!dataUrl) return;
        this.profile = { ...this.profile, avatar: dataUrl };
        saveCalendarProfile(this.profile);
        syncAvatar();
      });
    });
    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.profile = { ...this.profile, avatar: '' };
      saveCalendarProfile(this.profile);
      syncAvatar();
    });

    const avatarWrap = el('div', { class: 'cal-avatar-wrap' }, [avatarBtn, clearBtn]);
    const profile = el('div', { class: 'cal-profile' }, [nameInput, avatarWrap]);

    return el('div', { class: 'cal-hero' }, [main, profile]);
  }

  private modulesBar(hasArtikit: boolean): HTMLElement {
    const pill = (key: keyof CalendarModules, label: string, accent = false) => {
      const on = this.modules[key];
      const b = el('button', {
        type: 'button',
        class: `cal-mod-pill${on ? ' is-on' : ''}${accent ? ' is-accent' : ''}`,
        role: 'switch',
        'aria-checked': String(on),
      }, [
        el('span', { class: 'cal-mod-dot', 'aria-hidden': 'true' }),
        el('span', {}, [label]),
      ]);
      b.addEventListener('click', () => this.setModule(key, !this.modules[key]));
      return b;
    };

    const items: HTMLElement[] = [
      pill('stats', t('calendar.modStats')),
      pill('heatmap', t('calendar.heatTitle')),
      pill('months', t('calendar.monthsTitle')),
      pill('colors', t('calendar.colorsTitle')),
      pill('showcase', t('calendar.showcaseTitle')),
      pill('series', t('calendar.seriesTitle')),
    ];
    if (hasArtikit) {
      items.push(el('span', { class: 'cal-mod-sep', 'aria-hidden': 'true' }));
      items.push(pill('useArtikit', t('calendar.modArtikit'), true));
    }
    return el('div', { class: 'cal-modules' }, items);
  }

  private statsBlock(stats: YearStats, fmt: Intl.NumberFormat, L: ReturnType<typeof lang>): HTMLElement {
    const tile = (value: string, label: string, sub = '') =>
      el('div', { class: 'cal-stat' }, [
        el('p', { class: 'cal-stat-value' }, [value]),
        el('p', { class: 'cal-stat-label' }, [label]),
        ...(sub ? [el('p', { class: 'cal-stat-sub' }, [sub])] : []),
      ]);
    const fmtDay = (k: string) => k.replace(/-/g, '.');
    const daysSub = stats.hasActivity && stats.totalMinutes > 0
      ? t('calendar.artikitHours', { h: formatHours(stats.totalMinutes) })
      : '';
    return el('div', { class: 'cal-stats' }, [
      tile(fmt.format(stats.total), t('calendar.statWorks')),
      tile(fmt.format(stats.activeDays), t('calendar.statDays'), daysSub),
      tile(
        t('calendar.days', { n: stats.streak?.days ?? 0 }),
        t('calendar.statStreak'),
        stats.streak && stats.streak.days > 1 ? `${fmtDay(stats.streak.from)} – ${fmtDay(stats.streak.to)}` : '',
      ),
      tile(
        stats.busiestMonth >= 0 ? monthLabel(stats.busiestMonth + 1, L) : '–',
        t('calendar.statMonth'),
        stats.busiestMonth >= 0 ? t('pill.count', { n: stats.months[stats.busiestMonth] }) : '',
      ),
    ]);
  }

  private heatCard(stats: YearStats): HTMLElement {
    const L = lang();
    const first = firstDayOfWeek(langTag(L));
    const grid = yearGrid(this.year, first);
    const avail = Math.min(944, window.innerWidth - 96) - 48 - 36;
    const gap = 3;
    const cell = Math.max(9, Math.min(17, Math.floor(avail / grid.cols) - gap));
    const step = cell + gap;
    const maxWorks = stats.busiestDay?.count ?? 0;

    const cells = el('div', { class: 'cal-heat-cells' });
    cells.style.width = `${grid.cols * step - gap}px`;
    cells.style.height = `${7 * step - gap}px`;
    for (const c of grid.cells) {
      const n = stats.days.get(c.key)?.length ?? 0;
      const mins = stats.activity.get(c.key) ?? 0;
      const lv = activityHeatLevel(mins, n, stats.maxActivity, maxWorks, stats.hasActivity);
      const d = el('span', { class: `cal-cell lv-${lv}`, 'data-key': c.key });
      d.style.left = `${c.col * step}px`;
      d.style.top = `${c.row * step}px`;
      d.style.width = d.style.height = `${cell}px`;
      cells.append(d);
    }
    const months = el('div', { class: 'cal-heat-months', 'aria-hidden': 'true' });
    months.style.width = cells.style.width;
    let lastCol = -9;
    grid.monthCols.forEach((col, m) => {
      if (col - lastCol < 3) return;
      lastCol = col;
      const s = el('span', {}, [monthLabel(m + 1, L)]);
      s.style.left = `${col * step}px`;
      months.append(s);
    });
    const wd = new Intl.DateTimeFormat(langTag(L), { weekday: 'short', timeZone: 'UTC' });
    const weekdays = el('div', { class: 'cal-heat-weekdays', 'aria-hidden': 'true' });
    for (const row of [0, 2, 4]) {
      const iso = ((first - 1 + row) % 7) + 1;
      const s = el('span', {}, [wd.format(new Date(Date.UTC(2024, 0, iso)))]);
      s.style.top = `${row * step}px`;
      s.style.height = `${cell}px`;
      weekdays.append(s);
    }
    const legend = el('div', { class: 'cal-legend', 'aria-hidden': 'true' }, [
      el('span', {}, [t('calendar.less')]),
      ...[0, 1, 2, 3, 4].map((lv) => el('i', { class: `cal-cell lv-${lv}` })),
      el('span', {}, [t('calendar.more')]),
    ]);
    const heat = el('div', { class: 'cal-heat', role: 'img', 'aria-label': t('calendar.heatAria', { n: stats.activeDays }) }, [
      months, el('div', { class: 'cal-heat-body' }, [weekdays, cells]),
    ]);
    cells.addEventListener('pointerover', (e) => this.cellTip(e, stats));
    cells.addEventListener('pointerleave', () => this.tip.classList.remove('is-shown'));
    cells.addEventListener('click', (e) => {
      const key = (e.target as HTMLElement).dataset?.key;
      const list = key ? stats.days.get(key) : undefined;
      if (list?.length) this.host.go(this.works[list[0]]);
    });
    return el('section', { class: 'cal-card' }, [
      el('div', { class: 'cal-card-head' }, [el('h2', { class: 'cal-card-title' }, [t('calendar.heatTitle')]), legend]),
      heat,
    ]);
  }

  private cellTip(e: PointerEvent, stats: YearStats): void {
    const target = e.target as HTMLElement;
    const key = target.dataset?.key;
    if (!key) return;
    const list = stats.days.get(key) ?? [];
    const mins = Math.round(stats.activity.get(key) ?? 0);
    const date = key.replace(/-/g, '.');
    const first = list[0] !== undefined ? this.works[list[0]] : null;
    const parts: string[] = [date];
    if (list.length) parts.push(t('pill.count', { n: list.length }));
    if (mins > 0) parts.push(t('calendar.artikitDayMins', { m: mins }));
    if (first) parts.push(first.customTitle?.trim() || first.title);
    if (!list.length && mins <= 0) parts.push(t('calendar.none'));
    this.tip.textContent = parts.join(' · ');
    const r = target.getBoundingClientRect();
    const hr = this.root.getBoundingClientRect();
    this.tip.style.left = `${Math.round(r.left + r.width / 2 - hr.left)}px`;
    this.tip.style.top = `${Math.round(r.top - hr.top - 8)}px`;
    this.tip.classList.add('is-shown');
    target.style.cursor = list.length ? 'pointer' : 'default';
  }

  private monthsCard(stats: YearStats): HTMLElement {
    const L = lang();
    const max = Math.max(1, ...stats.months);
    const bars = stats.months.map((n, m) => {
      const bar = el('span', { class: 'cal-month-bar' });
      bar.style.height = `${Math.round((n / max) * 100)}%`;
      return el('div', { class: `cal-month${m === stats.busiestMonth ? ' is-top' : ''}` }, [
        el('span', { class: 'cal-month-n' }, [n ? String(n) : '']),
        el('span', { class: 'cal-month-track' }, [bar]),
        el('span', { class: 'cal-month-label' }, [monthLabel(m + 1, L)]),
      ]);
    });
    return el('section', { class: 'cal-card cal-card--months' }, [
      el('h2', { class: 'cal-card-title' }, [t('calendar.monthsTitle')]),
      el('div', { class: 'cal-months' }, bars),
    ]);
  }

  private colorsCard(stats: YearStats): HTMLElement {
    const yearWorks = [...stats.days.values()].flat().map((i) => this.works[i]);
    const missing = this.host.missingColors(yearWorks);
    const ignoreBg = this.modules.ignoreBg;
    const toggle = el('button', {
      type: 'button',
      class: `cal-bg-toggle${ignoreBg ? ' is-on' : ''}`,
      role: 'switch',
      'aria-checked': String(ignoreBg),
      title: t('calendar.ignoreBgHint'),
    }, [
      el('span', { class: 'cal-bg-toggle-dot', 'aria-hidden': 'true' }),
      el('span', {}, [t('calendar.ignoreBg')]),
    ]);
    toggle.addEventListener('click', () => this.setModule('ignoreBg', !this.modules.ignoreBg));
    const head = el('div', { class: 'cal-card-head cal-colors-head' }, [
      el('h2', { class: 'cal-card-title' }, [t('calendar.colorsTitle')]),
      toggle,
    ]);
    const children: HTMLElement[] = [head];
    if (stats.colors.length) {
      const bar = el('div', { class: 'cal-colors-bar' });
      for (const c of stats.colors) {
        const seg = el('span', { title: c.hex });
        seg.style.background = c.hex;
        seg.style.flexGrow = String(Math.max(0.02, c.share));
        bar.append(seg);
      }
      const list = el('div', { class: 'cal-colors-list' }, stats.colors.map((c) => {
        const dot = el('i');
        dot.style.background = c.hex;
        return el('span', { class: 'cal-color' }, [dot, el('span', {}, [c.hex]), el('span', { class: 'cal-color-pct' }, [`${Math.round(c.share * 100)}%`])]);
      }));
      children.push(bar, list);
    } else if (missing === 0) {
      children.push(el('p', { class: 'cal-note' }, [t('calendar.colorsNone')]));
    }
    if (missing > 0) {
      const btn = el('button', { type: 'button', class: 'cal-analyze' }, [t('calendar.analyze', { n: missing })]);
      btn.addEventListener('click', () => {
        btn.disabled = true;
        btn.textContent = t('calendar.analyzing');
        void this.host.analyzeColors(yearWorks).then(() => this.refresh());
      });
      children.push(el('p', { class: 'cal-note' }, [t('calendar.colorsPartial')]), btn);
    }
    return el('section', { class: 'cal-card cal-card--colors' }, children);
  }

  private showcaseCard(stats: YearStats, slots: readonly ResolvedMonthShowcase[]): HTMLElement {
    const token = ++this.showcaseSeq;
    const L = lang();
    const hasOverrides = slots.some((s) => s.overridden);

    const tools: HTMLElement[] = [];
    if (hasOverrides) {
      const resetAll = el('button', { type: 'button', class: 'cal-showcase-reset' }, [
        svgIcon(ICON_REFRESH, 12),
        el('span', {}, [t('calendar.showcaseResetAll')]),
      ]);
      resetAll.addEventListener('click', () => {
        this.picker.close();
        this.host.clearYearShowcase(this.year);
        this.showcase = resolveYearShowcase(this.works, this.year, this.host.showcaseOverrides());
        this.rebuildShowcaseInPlace();
      });
      tools.push(resetAll);
    }
    tools.push(el('span', { class: 'cal-showcase-stamp', 'aria-hidden': 'true' }, [`${this.year}.01-12`]));

    const head = el('div', { class: 'cal-card-head cal-showcase-head' }, [
      el('h2', { class: 'cal-card-title' }, [t('calendar.showcaseTitle')]),
      el('div', { class: 'cal-showcase-tools' }, tools),
    ]);

    const makePlate = (slot: ResolvedMonthShowcase, right: boolean) => {
      const busiest = stats.busiestMonth === slot.month - 1;
      const empty = slot.kind === 'empty';
      const classes = [
        'cal-plate',
        right ? 'is-right' : '',
        empty ? 'is-empty' : '',
        busiest ? 'is-busiest' : '',
        slot.overridden ? 'is-custom' : '',
      ].filter(Boolean).join(' ');

      const labelNodes: (Node | string)[] = [el('span', { class: 'cal-plate-month' }, [monthLabel(slot.month, L)])];
      if (busiest) labelNodes.push(el('i', { class: 'cal-plate-peak', 'aria-hidden': 'true' }));

      const metaChildren: HTMLElement[] = [
        el('span', { class: 'cal-plate-month-row' }, labelNodes),
        el('span', { class: 'cal-plate-count' }, [slot.count > 0 ? t('pill.count', { n: slot.count }) : '–']),
      ];
      if (!empty && slot.accentColor) {
        const sw = el('span', { class: 'cal-plate-swatch', 'aria-hidden': 'true' });
        sw.style.background = slot.accentColor;
        metaChildren.push(sw);
      }
      const rail = el('div', { class: 'cal-plate-rail' }, metaChildren);

      const art = el('div', { class: 'cal-plate-art' });
      if (empty) {
        art.append(
          el('span', { class: 'cal-plate-empty-cue' }, [
            svgIcon(ICON_PLUS, 16),
            el('span', { class: 'cal-plate-empty-text' }, [t('calendar.showcaseHint')]),
          ]),
        );
      } else {
        if (slot.accentColor) art.style.background = slot.accentColor;
        if (slot.kind === 'work' && slot.work && !slot.work.path && slot.work.shapes) {
          const canvas = el('div', { class: 'art-canvas cal-plate-sample' });
          fillArt(canvas, slot.work, undefined);
          art.append(canvas);
        } else {
          const img = el('img', { class: 'cal-plate-img', alt: '', loading: 'lazy', draggable: 'false' });
          img.style.objectPosition = `${Math.round(slot.focalX * 100)}% ${Math.round(slot.focalY * 100)}%`;
          art.append(img);
          const load = slot.kind === 'work' && slot.work
            ? this.host.thumbOf(slot.work)
            : slot.filePath
              ? this.host.fileThumbOf({ filePath: slot.filePath, mtime: slot.mtime, size: slot.size })
              : Promise.resolve(null);
          void load.then((url) => {
            if (this.showcaseSeq !== token || !url) return;
            img.src = url;
          });
        }
        const caption = slot.kind === 'work' && slot.work
          ? (slot.work.customTitle?.trim() || slot.work.title)
          : (slot.fileName ?? '');
        const hoverNodes: HTMLElement[] = [];
        if (caption) hoverNodes.push(el('span', { class: 'cal-plate-caption' }, [caption]));
        if (slot.kind === 'work' && slot.work) {
          const w = slot.work;
          const goBtn = el('button', { type: 'button', class: 'cal-plate-go' }, [t('calendar.showcaseViewWork')]);
          goBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.picker.close();
            this.host.go(w);
          });
          hoverNodes.push(goBtn);
        }
        if (hoverNodes.length) art.append(el('div', { class: 'cal-plate-hover' }, hoverNodes));
      }

      const num = plateNumeralSvg(slot.month, right);
      const plate = el('div', {
        class: classes,
        role: 'button',
        tabindex: '0',
        'aria-label': t('calendar.showcasePickTitle', { month: monthLabel(slot.month, L) }),
      }, right ? [art, rail, num] : [rail, art, num]);

      const openPicker = (e?: MouseEvent) => {
        const r = plate.getBoundingClientRect();
        const x = e ? e.clientX : right ? r.left : r.right;
        const y = e ? e.clientY : r.top + r.height / 2;
        this.picker.open(this.year, slot.month, slot, x, y);
      };
      plate.addEventListener('click', (e) => openPicker(e));
      plate.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openPicker();
        }
      });
      return plate;
    };

    const leftCol = el('div', { class: 'cal-showcase-col' }, slots.slice(0, 6).map((s) => makePlate(s, false)));
    const rightCol = el('div', { class: 'cal-showcase-col' }, slots.slice(6, 12).map((s) => makePlate(s, true)));

    return el('section', { class: 'cal-card cal-card--showcase' }, [
      head,
      el('div', { class: 'cal-showcase-grid' }, [leftCol, rightCol]),
    ]);
  }

  private seriesCard(stats: YearStats): HTMLElement {
    const top = stats.series.slice(0, 5);
    const max = top[0]?.count ?? 1;
    const rows = top.map((s) => {
      const info = this.host.series(s.id);
      const dot = el('i', { class: 'dot' });
      dot.style.background = info.color;
      const fill = el('span', { class: 'cal-series-fill' });
      fill.style.width = `${Math.round((s.count / max) * 100)}%`;
      fill.style.background = info.color;
      return el('div', { class: 'cal-series' }, [
        el('span', { class: 'cal-series-name' }, [dot, el('span', {}, [info.name])]),
        el('span', { class: 'cal-series-track' }, [fill]),
        el('span', { class: 'cal-series-n' }, [t('pill.count', { n: s.count })]),
      ]);
    });
    return el('section', { class: 'cal-card' }, [el('h2', { class: 'cal-card-title' }, [t('calendar.seriesTitle')]), ...rows]);
  }
}

export function worksOn(works: readonly Work[], key: string): Work[] {
  return works.filter((w) => {
    const d = workDay(w);
    return !!d && dayKey(d) === key;
  });
}
