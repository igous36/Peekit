// Year review poster export & live canvas renderer

import type { Work } from '../data/types';
import { lang, langTag, t } from '../i18n';
import { monthLabel } from '../engine/months';
import { activityHeatLevel, firstDayOfWeek, yearGrid, type YearStats } from '../engine/calendar';
import {
  ARTIKIT_GRID_DISPLAY, ARTIKIT_YEAR_SCRIPT, cssFontFamily, resolveTypeWeight,
  type CalendarExportSettings, type CalendarProfile, type PosterSpacing, type PosterThemeId,
  type ResolvedMonthShowcase,
} from '../engine/showcase';
import { color, CORNER_K, cornerScale, font, sansByLang } from '../tokens';
import { mixColors } from '../engine/barcode';
import { PEEKIT } from './wordmark';
import { drawShapes } from './export-render';

const W = 1600;
const DISPLAY_FONT = `"${ARTIKIT_GRID_DISPLAY}"`;
const YEAR_SCRIPT_FONT = `"${ARTIKIT_YEAR_SCRIPT}"`;

export interface PosterTheme {
  bg: string;
  ink: string;
  sub: string;
  faint: string;
  line: string;
  empty: string;
  plateEmpty: string;
  plateNumEmpty: string;
  plateDash: string;
  frameStroke: string;
  dotStroke: string;
  numBusiest: string;
  dark: boolean;
}

export const POSTER_THEMES: Record<PosterThemeId, PosterTheme> = {
  paper: {
    bg: '#F6F5F1',
    ink: '#161616',
    sub: '#6B6B68',
    faint: '#A3A29E',
    line: '#E3E1DB',
    empty: '#E7E5DF',
    plateEmpty: '#EFECE5',
    plateNumEmpty: '#CAC7BE',
    plateDash: '#CCC9C0',
    frameStroke: 'rgba(22, 22, 22, 0.08)',
    dotStroke: 'rgba(22, 22, 22, 0.18)',
    numBusiest: '#161616',
    dark: false,
  },
  white: {
    bg: '#FFFFFF',
    ink: '#161616',
    sub: '#6B6B68',
    faint: '#A3A29E',
    line: '#E8E7E3',
    empty: '#EFEFED',
    plateEmpty: '#F5F5F3',
    plateNumEmpty: '#D2D1CC',
    plateDash: '#CECDC8',
    frameStroke: 'rgba(22, 22, 22, 0.08)',
    dotStroke: 'rgba(22, 22, 22, 0.18)',
    numBusiest: '#161616',
    dark: false,
  },
  gray: {
    bg: '#E8E8E6',
    ink: '#161616',
    sub: '#5E5E5B',
    faint: '#8B8B87',
    line: '#D4D4D0',
    empty: '#DCDCD8',
    plateEmpty: '#DFDFDC',
    plateNumEmpty: '#B6B6B1',
    plateDash: '#B2B2AD',
    frameStroke: 'rgba(22, 22, 22, 0.09)',
    dotStroke: 'rgba(22, 22, 22, 0.2)',
    numBusiest: '#161616',
    dark: false,
  },
  ink: {
    bg: '#161618',
    ink: '#F2F2EF',
    sub: '#A3A39E',
    faint: '#6F6F6B',
    line: '#2B2B30',
    empty: '#242428',
    plateEmpty: '#1F1F23',
    plateNumEmpty: '#3E3E45',
    plateDash: '#4A4A52',
    frameStroke: 'rgba(255, 255, 255, 0.1)',
    dotStroke: 'rgba(255, 255, 255, 0.22)',
    numBusiest: '#F2D000',
    dark: true,
  },
};

const MARGINS: Record<PosterSpacing, number> = { 0: 68, 1: 104, 2: 148 };

interface DensitySpec {
  secPad: number;
  titleGap: number;
  statsH: number;
  heatBottom: number;
  lowerH: number;
  colGap: number;
  rowGap: number;
  seriesRowH: number;
  seriesBottom: number;
  footH: number;
  subGap: number;
}

const DENSITIES: Record<PosterSpacing, DensitySpec> = {
  0: {
    secPad: 44, titleGap: 54, statsH: 146, heatBottom: 48, lowerH: 268,
    colGap: 32, rowGap: 14, seriesRowH: 40, seriesBottom: 34, footH: 88, subGap: 42,
  },
  1: {
    secPad: 58, titleGap: 62, statsH: 158, heatBottom: 64, lowerH: 298,
    colGap: 44, rowGap: 22, seriesRowH: 46, seriesBottom: 42, footH: 104, subGap: 54,
  },
  2: {
    secPad: 76, titleGap: 76, statsH: 176, heatBottom: 82, lowerH: 332,
    colGap: 56, rowGap: 30, seriesRowH: 54, seriesBottom: 56, footH: 120, subGap: 68,
  },
};

export interface LoadedPosterImage {
  img: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

export interface PosterInput {
  stats: YearStats;
  works: readonly Work[];
  showcase: readonly ResolvedMonthShowcase[];
  profile: CalendarProfile;
  settings: CalendarExportSettings;
  series: (id: string) => { name: string; color: string };
  loadWorkImage?: (w: Work) => Promise<LoadedPosterImage | null>;
  loadFileImage?: (file: { filePath: string; mtime?: number; size?: number }) => Promise<LoadedPosterImage | null>;
  /** 预览场景可传入已缓存图片，避免每次调开关重复解码 */
  cachedPlates?: readonly (LoadedPosterImage | null)[];
  cachedAvatar?: LoadedPosterImage | null;
}

function heatColors(theme: PosterTheme): string[] {
  const a = color['color-accent'];
  const base = theme.dark ? theme.empty : theme.bg;
  const mix = (k: number) => mixColors([...Array(Math.round(k * 10)).fill(a), ...Array(10 - Math.round(k * 10)).fill(base)]) ?? a;
  return [theme.empty, mix(0.3), mix(0.55), mix(0.8), a];
}

function formatHours(totalMinutes: number): string {
  const h = Math.max(0.1, Math.round((totalMinutes / 60) * 10) / 10);
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

function drawWordmark(g: CanvasRenderingContext2D, x: number, y: number, height: number, strokeColor: string): number {
  const v = PEEKIT.viewBox;
  const k = height / v.h;
  const w = (height * v.w) / v.h;
  g.save();
  g.translate(x - v.x * k, y - v.y * k);
  g.scale(k, k);
  g.strokeStyle = strokeColor;
  g.fillStyle = strokeColor;
  g.lineWidth = PEEKIT.stroke;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const st of PEEKIT.strokes) g.stroke(new Path2D(st.d));
  if (PEEKIT.dot) {
    g.beginPath();
    g.arc(PEEKIT.dot.cx, PEEKIT.dot.cy, PEEKIT.stroke * PEEKIT.dot.k, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  return w;
}

function superellipsePath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, k = CORNER_K): void {
  const p = 2 ** k;
  const exp = 2 / p;
  const rEff = Math.min(r * cornerScale(k), w / 2, h / 2);
  const steps = 16;
  const halfPi = Math.PI / 2;

  g.beginPath();
  g.moveTo(x + rEff, y);
  g.lineTo(x + w - rEff, y);
  for (let i = 1; i <= steps; i++) {
    const t = halfPi * (1 - i / steps);
    const dx = rEff * Math.pow(Math.max(0, Math.cos(t)), exp);
    const dy = rEff * Math.pow(Math.max(0, Math.sin(t)), exp);
    g.lineTo(x + w - rEff + dx, y + rEff - dy);
  }
  g.lineTo(x + w, y + h - rEff);
  for (let i = 1; i <= steps; i++) {
    const t = halfPi * (i / steps);
    const dx = rEff * Math.pow(Math.max(0, Math.cos(t)), exp);
    const dy = rEff * Math.pow(Math.max(0, Math.sin(t)), exp);
    g.lineTo(x + w - rEff + dx, y + h - rEff + dy);
  }
  g.lineTo(x + rEff, y + h);
  for (let i = 1; i <= steps; i++) {
    const t = halfPi * (1 - i / steps);
    const dx = rEff * Math.pow(Math.max(0, Math.cos(t)), exp);
    const dy = rEff * Math.pow(Math.max(0, Math.sin(t)), exp);
    g.lineTo(x + rEff - dx, y + h - rEff + dy);
  }
  g.lineTo(x, y + rEff);
  for (let i = 1; i <= steps; i++) {
    const t = halfPi * (i / steps);
    const dx = rEff * Math.pow(Math.max(0, Math.cos(t)), exp);
    const dy = rEff * Math.pow(Math.max(0, Math.sin(t)), exp);
    g.lineTo(x + rEff - dx, y + rEff - dy);
  }
  g.closePath();
}

function drawCover(
  g: CanvasRenderingContext2D,
  img: CanvasImageSource,
  iw: number,
  ih: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  fx: number,
  fy: number,
): void {
  if (iw <= 0 || ih <= 0) return;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = Math.max(0, (iw - sw) * fx);
  const sy = Math.max(0, (ih - sh) * fy);
  g.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function fitText(g: CanvasRenderingContext2D, s: string, maxW: number): string {
  if (g.measureText(s).width <= maxW) return s;
  const chars = Array.from(s);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.measureText(chars.slice(0, mid).join('') + '…').width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo ? chars.slice(0, lo).join('') + '…' : '';
}

export async function loadDataImage(dataUrl: string): Promise<LoadedPosterImage | null> {
  if (!dataUrl) return null;
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = dataUrl;
    await img.decode();
    return { img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } catch {
    return null;
  }
}

export async function renderYearPosterCanvas(input: PosterInput): Promise<HTMLCanvasElement> {
  const { stats, showcase, profile, settings, series, loadWorkImage, loadFileImage, cachedPlates, cachedAvatar } = input;
  const theme = POSTER_THEMES[settings.theme] ?? POSTER_THEMES.paper;
  const P = MARGINS[settings.margin] ?? MARGINS[1];
  const D = DENSITIES[settings.density] ?? DENSITIES[1];

  const L = lang();
  const family = sansByLang[langTag(L)] ?? font['font-family-sans'];
  const F = (weight: number, px: number) => `${weight} ${px}px ${family}`;

  const yt = settings.yearType;
  const mt = settings.monthNumType;
  const yearBasePx = yt.font === ARTIKIT_YEAR_SCRIPT ? 184 : yt.font === ARTIKIT_GRID_DISPLAY ? 140 : 168;
  const yearFontSize = Math.round((yearBasePx * yt.size) / 100);
  const yearWeight = resolveTypeWeight(yt);
  const yearFamily = cssFontFamily(yt.font, family);
  const yearCanvasFont = `${yearWeight} ${yearFontSize}px ${yearFamily}`;

  try {
    await Promise.all([
      document.fonts.load(F(600, 64)),
      document.fonts.load(F(500, 24)),
      document.fonts.load(F(400, 24)),
      document.fonts.load(`900 94px ${DISPLAY_FONT}`, '.0123456789'),
      document.fonts.load(`400 ${yearFontSize}px ${YEAR_SCRIPT_FONT}`, `${stats.year}0123456789`),
      document.fonts.load(yearCanvasFont, String(stats.year)),
    ]);
  } catch {
  }

  const fmt = new Intl.NumberFormat(langTag(L));
  const first = firstDayOfWeek(langTag(L));
  const grid = yearGrid(stats.year, first);
  const inner = W - 2 * P;
  const labelW = 64;
  const gap = 5;
  const cell = Math.floor((inner - labelW) / grid.cols) - gap;
  const step = cell + gap;
  const heatH = 7 * step - gap;

  // Folio Plate constants (strict 3.10:1 art frame across all margin/density settings)
  const SHOW_COL_GAP = D.colGap;
  const SHOW_ROW_GAP = D.rowGap;
  const TILE_W = (inner - SHOW_COL_GAP) / 2;
  const RAIL_W = settings.margin === 2 ? 90 : 96;
  const ART_W = TILE_W - RAIL_W;
  const ART_H = Math.round(ART_W / 3.1);
  const SHOW_GRID_H = 6 * ART_H + 5 * SHOW_ROW_GAP;

  const showRow = settings.months || settings.colors;
  const topSeries = settings.series ? stats.series.slice(0, 5) : [];

  // Measure actual visual height of chosen year title so avatar diameter matches 1:1
  const probe = document.createElement('canvas').getContext('2d');
  let yearAsc = Math.round(yearFontSize * (yt.font === ARTIKIT_YEAR_SCRIPT ? 0.884 : yt.font === ARTIKIT_GRID_DISPLAY ? 0.96 : 0.74));
  let yearDesc = Math.round(yearFontSize * (yt.font === ARTIKIT_YEAR_SCRIPT ? 0.08 : 0.02));
  let yearWidth = Math.round(yearFontSize * 2.7);
  if (probe) {
    probe.font = yearCanvasFont;
    const ym = probe.measureText(String(stats.year));
    if (ym.actualBoundingBoxAscent > 20) yearAsc = Math.ceil(ym.actualBoundingBoxAscent);
    if (ym.actualBoundingBoxDescent >= 0) yearDesc = Math.ceil(ym.actualBoundingBoxDescent);
    if (ym.width > 40) yearWidth = ym.width;
  }
  const yearVisualH = yearAsc + yearDesc;

  // Pre-compute dynamic layout coordinates
  const yTop = P;
  const yYearTop = yTop + (settings.watermark ? 64 : 52);
  const yYearBase = yYearTop + yearAsc;
  const ySub = yYearTop + yearVisualH + 56;
  let curY = ySub + D.subGap;

  let yRuleStats = 0, yStats = 0;
  if (settings.stats) {
    yRuleStats = curY;
    yStats = curY + Math.round(D.secPad * 0.9);
    curY = yStats + D.statsH;
  }

  let yRuleHeat = 0, yHeatTitle = 0, yHeat = 0;
  if (settings.heatmap) {
    yRuleHeat = curY;
    yHeatTitle = curY + D.secPad;
    yHeat = yHeatTitle + D.titleGap;
    curY = yHeat + heatH + D.heatBottom;
  }

  let yRuleLower = 0, yLower = 0;
  const lowerH = D.lowerH;
  if (showRow) {
    yRuleLower = curY;
    yLower = curY + D.secPad;
    curY = yLower + lowerH + D.secPad;
  }

  let yRuleShow = 0, yShowTitle = 0, yShowGrid = 0;
  if (settings.showcase) {
    yRuleShow = curY;
    yShowTitle = curY + D.secPad;
    yShowGrid = yShowTitle + Math.round(D.titleGap * 0.78);
    curY = yShowGrid + SHOW_GRID_H + D.secPad;
  }

  let yRuleSeries = 0, ySeriesTitle = 0, ySeriesRows = 0;
  if (topSeries.length) {
    yRuleSeries = curY;
    ySeriesTitle = curY + D.secPad;
    ySeriesRows = ySeriesTitle + Math.round(D.titleGap * 0.65);
    curY = ySeriesRows + topSeries.length * D.seriesRowH + D.seriesBottom;
  }

  const yRuleFoot = curY;
  const H = settings.watermark ? yRuleFoot + D.footH : curY + Math.max(48, P - Math.round(D.secPad * 0.4));

  // Preload images only when caller didn't supply cached handles
  const ownsAvatar = cachedAvatar === undefined;
  const avatarImg = ownsAvatar ? await loadDataImage(profile.avatar) : cachedAvatar;
  const ownsPlates = cachedPlates === undefined;
  const plateImgs: (LoadedPosterImage | null)[] = settings.showcase
    ? ownsPlates
      ? await Promise.all(showcase.map(async (slot) => {
        if (slot.kind === 'work' && slot.work && slot.work.path && loadWorkImage) {
          return loadWorkImage(slot.work).catch(() => null);
        }
        if (slot.kind === 'file' && slot.filePath && loadFileImage) {
          return loadFileImage({ filePath: slot.filePath, mtime: slot.mtime, size: slot.size }).catch(() => null);
        }
        return null;
      }))
      : [...cachedPlates]
    : [];

  try {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('no 2d context');
    g.fillStyle = theme.bg;
    g.fillRect(0, 0, W, H);
    g.textBaseline = 'alphabetic';
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';

    const text = (s: string, x: number, y: number, f: string, c: string, align: CanvasTextAlign = 'left') => {
      g.font = f;
      g.fillStyle = c;
      g.textAlign = align;
      g.fillText(s, x, y);
    };
    const rule = (y: number) => {
      g.fillStyle = theme.line;
      g.fillRect(P, y, inner, 2);
    };

    // ── Header: optional handwritten PEEKIT · 创作年历 + Year Title + Subtitle + right Profile ──
    if (settings.watermark) {
      const topMarkH = 42;
      const topMarkW = drawWordmark(g, P, yTop, topMarkH, theme.sub);
      text(`·  ${t('calendar.title')}`, P + topMarkW + 14, yTop + 37, F(600, 27), theme.sub);
    } else {
      text(t('calendar.title'), P, yTop + 26, F(600, 26), theme.sub);
    }

    const yearDrawX = P - 4 + yt.offsetX;
    const yearDrawY = yYearBase + yt.offsetY;
    if (yt.font === ARTIKIT_GRID_DISPLAY) {
      // Square grid numerals look crisper with a modest 4px architectural gap
      const yStr = String(stats.year);
      const stepX = yearFontSize + Math.round(yearFontSize * 0.04);
      g.font = yearCanvasFont;
      g.fillStyle = theme.ink;
      g.textAlign = 'left';
      for (let ci = 0; ci < yStr.length; ci++) {
        g.fillText(yStr[ci], yearDrawX + ci * stepX, yearDrawY);
      }
      yearWidth = stepX * yStr.length;
    } else {
      text(String(stats.year), yearDrawX, yearDrawY, yearCanvasFont, theme.ink);
    }
    text(t('calendar.subtitle', { n: fmt.format(stats.total) }), P, ySub, F(400, 32), theme.sub);

    // Profile on right: avatar diameter matches rendered year hero height
    const profileName = profile.name.trim();
    if (avatarImg || profileName) {
      const avSize = Math.max(92, Math.min(220, yearVisualH));
      const yearCenterY = yYearTop + yearVisualH / 2;
      const avCx = W - P - avSize / 2;
      const avCy = yearCenterY;
      if (avatarImg) {
        g.save();
        g.beginPath();
        g.arc(avCx, avCy, avSize / 2, 0, Math.PI * 2);
        g.clip();
        drawCover(g, avatarImg.img, avatarImg.width, avatarImg.height, avCx - avSize / 2, avCy - avSize / 2, avSize, avSize, 0.5, 0.5);
        g.restore();
        g.strokeStyle = theme.frameStroke;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(avCx, avCy, avSize / 2 - 1, 0, Math.PI * 2);
        g.stroke();
      }
      if (profileName) {
        const nameRightX = avatarImg ? W - P - avSize - 28 : W - P;
        const maxNameW = Math.max(160, nameRightX - (Math.max(P, yearDrawX) + yearWidth + 36));
        let nameSize = 46;
        for (const sz of [46, 40, 34, 30]) {
          g.font = F(600, sz);
          nameSize = sz;
          if (g.measureText(profileName).width <= maxNameW) break;
        }
        g.font = F(600, nameSize);
        const fitted = fitText(g, profileName, maxNameW);
        const nm = g.measureText(fitted);
        const nameBaseY = nm.actualBoundingBoxAscent > 0
          ? yearCenterY + (nm.actualBoundingBoxAscent - nm.actualBoundingBoxDescent) / 2
          : yearCenterY + nameSize * 0.35;
        text(fitted, nameRightX, nameBaseY, F(600, nameSize), theme.ink, 'right');
      }
    }

    const levels = heatColors(theme);

    // ── Section 1: Stats ──
    if (settings.stats) {
      rule(yRuleStats);
      const fmtDay = (k: string) => k.replace(/-/g, '.');
      const daysSub = stats.hasActivity && stats.totalMinutes > 0
        ? t('calendar.artikitHours', { h: formatHours(stats.totalMinutes) })
        : '';
      const streakSub = stats.streak && stats.streak.days > 1
        ? `${fmtDay(stats.streak.from)} – ${fmtDay(stats.streak.to)}`
        : '';
      const tiles: [string, string, string][] = [
        [fmt.format(stats.total), t('calendar.statWorks'), ''],
        [fmt.format(stats.activeDays), t('calendar.statDays'), daysSub],
        [t('calendar.days', { n: stats.streak?.days ?? 0 }), t('calendar.statStreak'), streakSub],
        [
          stats.busiestMonth >= 0 ? monthLabel(stats.busiestMonth + 1, L) : '–',
          t('calendar.statMonth'),
          stats.busiestMonth >= 0 ? t('pill.count', { n: stats.months[stats.busiestMonth] }) : '',
        ],
      ];
      const colW = inner / 4;
      tiles.forEach(([v, label, sub], i) => {
        const x = P + i * colW;
        text(v, x, yStats + 54, F(600, 62), theme.ink);
        text(label, x, yStats + 96, F(400, 24), theme.sub);
        if (sub) text(sub, x, yStats + 126, F(400, 20), theme.faint);
        if (i > 0) {
          g.fillStyle = theme.line;
          g.fillRect(x - 28, yStats - 4, 2, Math.min(126, D.statsH - 16));
        }
      });
    }

    // ── Section 2: Annual Heatmap ──
    if (settings.heatmap) {
      rule(yRuleHeat);
      text(t('calendar.heatTitle'), P, yHeatTitle, F(600, 28), theme.ink);
      const maxWorks = stats.busiestDay?.count ?? 0;
      const x0 = P + labelW;
      let lastCol = -9;
      grid.monthCols.forEach((col, m) => {
        if (col - lastCol < 3) return;
        lastCol = col;
        text(monthLabel(m + 1, L), x0 + col * step, yHeat - 18, F(400, 20), theme.faint);
      });
      const wd = new Intl.DateTimeFormat(langTag(L), { weekday: 'short', timeZone: 'UTC' });
      for (const row of [0, 2, 4]) {
        const iso = ((first - 1 + row) % 7) + 1;
        text(wd.format(new Date(Date.UTC(2024, 0, iso))), P, yHeat + row * step + cell * 0.75, F(400, 18), theme.faint);
      }
      const r = Math.max(3, cell * 0.22);
      for (const c of grid.cells) {
        const n = stats.days.get(c.key)?.length ?? 0;
        const mins = stats.activity.get(c.key) ?? 0;
        const lv = activityHeatLevel(mins, n, stats.maxActivity, maxWorks, stats.hasActivity);
        g.fillStyle = levels[lv];
        g.beginPath();
        g.roundRect(x0 + c.col * step, yHeat + c.row * step, cell, cell, r);
        g.fill();
      }
    }

    // ── Section 3: Months & Colors ──
    if (showRow) {
      rule(yRuleLower);
      const both = settings.months && settings.colors;
      const colGapLower = Math.round(D.colGap * 1.9);
      const half = (inner - colGapLower) / 2;

      if (settings.months) {
        const mx0 = P;
        const mw = both ? half : inner;
        text(t('calendar.monthsTitle'), mx0, yLower, F(600, 28), theme.ink);
        const mMax = Math.max(1, ...stats.months);
        const barTop = yLower + 52;
        const barBottom = yLower + lowerH - 34;
        const mStep = mw / 12;
        const bw = Math.min(both ? 28 : 42, mStep * 0.56);
        stats.months.forEach((n, m) => {
          const cx = mx0 + mStep * (m + 0.5);
          const h = Math.max(n ? 6 : 2, ((barBottom - barTop - 28) * n) / mMax);
          g.fillStyle = n ? (m === stats.busiestMonth ? color['color-accent'] : levels[2]) : theme.empty;
          g.beginPath();
          g.roundRect(cx - bw / 2, barBottom - h, bw, h, Math.min(6, bw / 2));
          g.fill();
          if (n) text(String(n), cx, barBottom - h - 10, F(500, 18), theme.sub, 'center');
          text(monthLabel(m + 1, L), cx, barBottom + 28, F(400, 17), theme.faint, 'center');
        });
      }

      if (settings.colors) {
        const cx0 = both ? P + half + colGapLower : P;
        const cw = both ? half : inner;
        text(t('calendar.colorsTitle'), cx0, yLower, F(600, 28), theme.ink);
        if (stats.colors.length) {
          const by = yLower + 52;
          const bh = 62;
          g.save();
          g.beginPath();
          g.roundRect(cx0, by, cw, bh, 14);
          g.clip();
          let x = cx0;
          const total = stats.colors.reduce((a, c) => a + c.share, 0) || 1;
          for (const c of stats.colors) {
            const w = (c.share / total) * cw;
            g.fillStyle = c.hex;
            g.fillRect(x, by, w + 1, bh);
            x += w;
          }
          g.restore();
          g.strokeStyle = theme.frameStroke;
          g.lineWidth = 2;
          g.beginPath();
          g.roundRect(cx0 + 1, by + 1, cw - 2, bh - 2, 13);
          g.stroke();
          const cols = both ? 2 : 4;
          const rowStep = Math.round((lowerH - 134) / 4);
          stats.colors.slice(0, 8).forEach((c, i) => {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const x = cx0 + col * (cw / cols);
            const y = by + bh + 42 + row * Math.max(34, rowStep);
            g.fillStyle = c.hex;
            g.beginPath();
            g.arc(x + 9, y - 7, 9, 0, Math.PI * 2);
            g.fill();
            g.strokeStyle = theme.dotStroke;
            g.lineWidth = 1.5;
            g.stroke();
            text(c.hex, x + 28, y, F(500, 20), theme.sub);
            text(`${Math.round(c.share * 100)}%`, x + 140, y, F(400, 20), theme.faint);
          });
        } else {
          text(t('calendar.colorsNone'), cx0, yLower + 80, F(400, 22), theme.faint);
        }
      }
    }

    // ── Section 4: Monthly Representative Showcase (Folio Plate 01–12) ──
    if (settings.showcase) {
      rule(yRuleShow);
      text(t('calendar.showcaseTitle'), P, yShowTitle, F(600, 28), theme.ink);
      // Date range uses Peekit's original default font
      text(`${stats.year}.01-12`, W - P, yShowTitle, F(400, 20), theme.faint, 'right');

      const numBaseRatio = mt.font === ARTIKIT_YEAR_SCRIPT ? 0.44 : mt.font === ARTIKIT_GRID_DISPLAY ? 0.345 : 0.37;
      const numBase = Math.round(Math.min(mt.font === ARTIKIT_YEAR_SCRIPT ? 86 : 70, Math.max(52, ART_H * numBaseRatio)));
      const numSize = Math.round((numBase * mt.size) / 100);
      const numWeight = resolveTypeWeight(mt);
      const numFamily = cssFontFamily(mt.font, family);
      const numCanvasFont = `${numWeight} ${numSize}px ${numFamily}`;
      const numCollar = Math.max(8, Math.round(numSize * 0.22));
      const digitGap = Math.max(2, Math.round(numSize * 0.048));
      const pitch = numSize + digitGap;
      const totalNumW = numSize + pitch;

      // Artikit '.' glyph is 0.22x em square (220/1000 UPM) -> ~94px font = ~21px crisp square gem
      const dotFontSize = Math.round(Math.min(96, Math.max(82, ART_H * 0.5)));
      const dotVisual = Math.round(dotFontSize * 0.22);

      for (let i = 0; i < 12; i++) {
        const slot = showcase[i];
        if (!slot) continue;
        const right = i >= 6;
        const row = right ? i - 6 : i;
        const tx = right ? P + TILE_W + SHOW_COL_GAP : P;
        const ty = yShowGrid + row * (ART_H + SHOW_ROW_GAP);
        const artX = right ? tx : tx + RAIL_W;
        const artY = ty;
        const empty = slot.kind === 'empty';
        const busiest = stats.busiestMonth === i;

        // Rail metadata: localized month label + Artikit '.' theme-colored symbol
        const railEdgeX = right ? tx + TILE_W : tx;
        const railAlign: CanvasTextAlign = right ? 'right' : 'left';
        const mText = monthLabel(slot.month, L);
        text(mText, railEdgeX, ty + 23, F(600, 20), empty ? theme.faint : theme.ink, railAlign);
        if (busiest) {
          g.font = F(600, 20);
          const mw = g.measureText(mText).width;
          const dotX = right ? railEdgeX - mw - 10 : railEdgeX + mw + 10;
          g.fillStyle = color['color-accent'];
          g.beginPath();
          g.arc(dotX, ty + 16, 4.5, 0, Math.PI * 2);
          g.fill();
        }

        const dotBaseY = ty + 40 + dotVisual;
        const dotColor = !empty && slot.accentColor ? slot.accentColor : theme.plateNumEmpty;
        g.save();
        g.font = `900 ${dotFontSize}px ${DISPLAY_FONT}, sans-serif`;
        g.textAlign = railAlign;
        g.textBaseline = 'alphabetic';
        if (!empty && slot.accentColor) {
          g.lineJoin = 'round';
          g.lineWidth = 2.5;
          g.strokeStyle = theme.dotStroke;
          g.strokeText('.', railEdgeX, dotBaseY);
        }
        g.fillStyle = dotColor;
        g.fillText('.', railEdgeX, dotBaseY);
        g.restore();

        // Artwork superellipse frame
        if (empty) {
          superellipsePath(g, artX, artY, ART_W, ART_H, 22);
          g.fillStyle = theme.plateEmpty;
          g.fill();
          g.strokeStyle = theme.line;
          g.lineWidth = 1.5;
          g.stroke();
          g.fillStyle = theme.plateDash;
          g.fillRect(artX + ART_W / 2 - 14, artY + ART_H / 2 - 1, 28, 2);
        } else {
          g.save();
          superellipsePath(g, artX, artY, ART_W, ART_H, 22);
          g.clip();
          g.fillStyle = slot.accentColor ?? theme.empty;
          g.fillRect(artX, artY, ART_W, ART_H);
          const loaded = plateImgs[i];
          if (slot.kind === 'work' && slot.work && !slot.work.path && slot.work.shapes) {
            drawShapes(g, slot.work.shapes, artX, artY, ART_W, ART_H);
          } else if (loaded) {
            drawCover(g, loaded.img, loaded.width, loaded.height, artX, artY, ART_W, ART_H, slot.focalX, slot.focalY);
          }
          g.restore();

          superellipsePath(g, artX + 0.75, artY + 0.75, ART_W - 1.5, ART_H - 1.5, 21.5);
          g.strokeStyle = theme.frameStroke;
          g.lineWidth = 1.5;
          g.stroke();
        }

        // Oversized customizable month numeral with paper-cut collar
        // offsetX is mirrored symmetrically inward (+offsetX = deeper into artwork on both sides)
        const digits = String(slot.month).padStart(2, '0');
        const numY = ty + ART_H + mt.offsetY;
        const fillCol = empty ? theme.plateNumEmpty : (busiest ? theme.numBusiest : theme.ink);

        g.save();
        g.font = numCanvasFont;
        g.textBaseline = 'alphabetic';
        g.lineJoin = 'round';
        g.lineCap = 'round';
        g.miterLimit = 2;
        g.strokeStyle = theme.bg;
        g.lineWidth = numCollar;
        g.fillStyle = fillCol;

        if (mt.font === ARTIKIT_GRID_DISPLAY) {
          g.textAlign = 'left';
          const numX0 = right ? tx + TILE_W - totalNumW - mt.offsetX : tx + mt.offsetX;
          const numX1 = numX0 + pitch;
          g.strokeText(digits[0], numX0, numY);
          g.strokeText(digits[1], numX1, numY);
          g.fillText(digits[0], numX0, numY);
          g.fillText(digits[1], numX1, numY);
        } else {
          // Contiguous string preserves OpenType calt cursive joins & proportional kerning
          const numX = right ? tx + TILE_W - mt.offsetX : tx + mt.offsetX;
          g.textAlign = right ? 'right' : 'left';
          g.strokeText(digits, numX, numY);
          g.fillText(digits, numX, numY);
        }
        g.restore();
      }
    }

    // ── Section 5: Top Series ──
    if (topSeries.length) {
      rule(yRuleSeries);
      text(t('calendar.seriesTitle'), P, ySeriesTitle, F(600, 28), theme.ink);
      const maxS = topSeries[0]?.count ?? 1;
      const nameW = 280;
      const countW = 110;
      const trackX = P + nameW + 24;
      const trackW = inner - nameW - countW - 48;
      topSeries.forEach((s, idx) => {
        const info = series(s.id);
        const cy = ySeriesRows + idx * D.seriesRowH + Math.round(D.seriesRowH * 0.42);
        g.fillStyle = info.color;
        g.beginPath();
        g.arc(P + 7, cy - 5, 6, 0, Math.PI * 2);
        g.fill();
        g.font = F(500, 22);
        const fitted = fitText(g, info.name, nameW - 26);
        text(fitted, P + 24, cy + 2, F(500, 22), theme.ink);
        g.fillStyle = theme.empty;
        g.beginPath();
        g.roundRect(trackX, cy - 11, trackW, 12, 6);
        g.fill();
        const fw = Math.max(12, Math.round((s.count / maxS) * trackW));
        g.fillStyle = info.color;
        g.beginPath();
        g.roundRect(trackX, cy - 11, fw, 12, 6);
        g.fill();
        text(t('pill.count', { n: s.count }), W - P, cy + 2, F(400, 20), theme.sub, 'right');
      });
    }

    // ── Footer: Made with [PEEKIT] + default-font date (when watermark is enabled) ──
    if (settings.watermark) {
      rule(yRuleFoot);
      const yFoot = yRuleFoot + Math.round(D.footH * 0.58);
      const madePrefix = 'Made with';
      g.font = F(500, 22);
      const madeW = g.measureText(madePrefix).width;
      text(madePrefix, P, yFoot, F(500, 22), theme.faint);
      drawWordmark(g, P + madeW + 11, yFoot - 27, 30, theme.sub);

      const today = new Date();
      const p2 = (n: number) => String(n).padStart(2, '0');
      text(
        `${today.getFullYear()}.${p2(today.getMonth() + 1)}.${p2(today.getDate())}`,
        W - P,
        yFoot,
        F(400, 22),
        theme.faint,
        'right',
      );
    }

    return canvas;
  } finally {
    if (ownsAvatar) avatarImg?.close();
    if (ownsPlates) {
      for (const p of plateImgs) p?.close();
    }
  }
}

export async function drawYearPoster(input: PosterInput): Promise<Uint8Array> {
  const canvas = await renderYearPosterCanvas(input);
  try {
    const mime = input.settings.format === 'jpg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, mime, 0.93));
    if (!blob) throw new Error('canvas.toBlob failed');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    canvas.width = canvas.height = 0;
  }
}
