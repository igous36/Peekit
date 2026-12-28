// Year review poster export

import type { Work } from '../data/types';
import { lang, langTag, t } from '../i18n';
import { monthLabel } from '../engine/months';
import { activityHeatLevel, firstDayOfWeek, yearGrid, type YearStats } from '../engine/calendar';
import type { CalendarModules, CalendarProfile, ResolvedMonthShowcase } from '../engine/showcase';
import { color, CORNER_K, cornerScale, font, sansByLang } from '../tokens';
import { mixColors } from '../engine/barcode';
import { PEEKIT } from './wordmark';
import { drawShapes } from './export-render';

const W = 1600;
const P = 104;
const BG = '#F6F5F1';
const INK = '#161616';
const SUB = '#6B6B68';
const FAINT = '#A3A29E';
const LINE = '#E3E1DB';
const EMPTY = '#E7E5DF';
const PLATE_EMPTY = '#EFECE5';
const PLATE_NUM_EMPTY = '#CAC7BE';
const DISPLAY_FONT = '"Artikit Grid Display"';
const YEAR_FONT = '"Peekit Year Script"';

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
  modules: CalendarModules;
  series: (id: string) => { name: string; color: string };
  loadWorkImage: (w: Work) => Promise<LoadedPosterImage | null>;
  loadFileImage: (file: { filePath: string; mtime?: number; size?: number }) => Promise<LoadedPosterImage | null>;
}

function heatColors(): string[] {
  const a = color['color-accent'];
  const mix = (k: number) => mixColors([...Array(Math.round(k * 10)).fill(a), ...Array(10 - Math.round(k * 10)).fill(BG)]) ?? a;
  return [EMPTY, mix(0.3), mix(0.55), mix(0.8), a];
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
  // Top-right corner
  for (let i = 1; i <= steps; i++) {
    const t = halfPi * (1 - i / steps);
    const dx = rEff * Math.pow(Math.max(0, Math.cos(t)), exp);
    const dy = rEff * Math.pow(Math.max(0, Math.sin(t)), exp);
    g.lineTo(x + w - rEff + dx, y + rEff - dy);
  }
  g.lineTo(x + w, y + h - rEff);
  // Bottom-right corner
  for (let i = 1; i <= steps; i++) {
    const t = halfPi * (i / steps);
    const dx = rEff * Math.pow(Math.max(0, Math.cos(t)), exp);
    const dy = rEff * Math.pow(Math.max(0, Math.sin(t)), exp);
    g.lineTo(x + w - rEff + dx, y + h - rEff + dy);
  }
  g.lineTo(x + rEff, y + h);
  // Bottom-left corner
  for (let i = 1; i <= steps; i++) {
    const t = halfPi * (1 - i / steps);
    const dx = rEff * Math.pow(Math.max(0, Math.cos(t)), exp);
    const dy = rEff * Math.pow(Math.max(0, Math.sin(t)), exp);
    g.lineTo(x + rEff - dx, y + h - rEff + dy);
  }
  g.lineTo(x, y + rEff);
  // Top-left corner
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

async function loadDataImage(dataUrl: string): Promise<LoadedPosterImage | null> {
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

export async function drawYearPoster({
  stats, showcase, profile, modules, series, loadWorkImage, loadFileImage,
}: PosterInput): Promise<Uint8Array> {
  const L = lang();
  const family = sansByLang[langTag(L)] ?? font['font-family-sans'];
  const F = (weight: number, px: number) => `${weight} ${px}px ${family}`;
  try {
    await Promise.all([
      document.fonts.load(F(600, 64)),
      document.fonts.load(F(500, 24)),
      document.fonts.load(F(400, 24)),
      document.fonts.load(`900 64px ${DISPLAY_FONT}`),
      document.fonts.load(`900 20px ${DISPLAY_FONT}`),
      document.fonts.load(`400 184px ${YEAR_FONT}`, String(stats.year)),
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

  // Folio Plate constants (strict 3.10:1 art frame, matching interactive CalendarView)
  const SHOW_COL_GAP = 48;
  const SHOW_ROW_GAP = 22;
  const TILE_W = (inner - SHOW_COL_GAP) / 2; // 672
  const RAIL_W = 96;
  const ART_W = TILE_W - RAIL_W; // 576
  const ART_H = 186;
  const SHOW_GRID_H = 6 * ART_H + 5 * SHOW_ROW_GAP; // 1226

  const showRow = modules.months || modules.colors;
  const topSeries = modules.series ? stats.series.slice(0, 5) : [];

  // Pre-compute dynamic layout coordinates
  const yTop = P;
  const yYear = yTop + 62;
  const ySub = yYear + 196;
  let curY = ySub + 58;

  let yRuleStats = 0, yStats = 0;
  if (modules.stats) {
    yRuleStats = curY;
    yStats = curY + 54;
    curY = yStats + 148;
  }

  let yRuleHeat = 0, yHeatTitle = 0, yHeat = 0;
  if (modules.heatmap) {
    yRuleHeat = curY;
    yHeatTitle = curY + 62;
    yHeat = yHeatTitle + 64;
    curY = yHeat + heatH + 72;
  }

  let yRuleLower = 0, yLower = 0;
  const lowerH = 300;
  if (showRow) {
    yRuleLower = curY;
    yLower = curY + 64;
    curY = yLower + lowerH + 64;
  }

  let yRuleShow = 0, yShowTitle = 0, yShowGrid = 0;
  if (modules.showcase) {
    yRuleShow = curY;
    yShowTitle = curY + 64;
    yShowGrid = yShowTitle + 46;
    curY = yShowGrid + SHOW_GRID_H + 64;
  }

  let yRuleSeries = 0, ySeriesTitle = 0, ySeriesRows = 0;
  if (topSeries.length) {
    yRuleSeries = curY;
    ySeriesTitle = curY + 62;
    ySeriesRows = ySeriesTitle + 38;
    curY = ySeriesRows + topSeries.length * 48 + 44;
  }

  const yRuleFoot = curY;
  const H = yRuleFoot + 108;

  // Preload images (avatar + showcase plates) before painting
  const avatarImg = await loadDataImage(profile.avatar);
  const plateImgs: (LoadedPosterImage | null)[] = modules.showcase
    ? await Promise.all(showcase.map(async (slot) => {
      if (slot.kind === 'work' && slot.work && slot.work.path) {
        return loadWorkImage(slot.work).catch(() => null);
      }
      if (slot.kind === 'file' && slot.filePath) {
        return loadFileImage({ filePath: slot.filePath, mtime: slot.mtime, size: slot.size }).catch(() => null);
      }
      return null;
    }))
    : [];

  try {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('no 2d context');
    g.fillStyle = BG;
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
      g.fillStyle = LINE;
      g.fillRect(P, y, inner, 2);
    };

    // ── Header: handwritten PEEKIT wordmark · 创作年历 + Year + Subtitle + optional Profile ──
    const topMarkH = 42;
    const topMarkW = drawWordmark(g, P, yTop, topMarkH, SUB);
    text(`·  ${t('calendar.title')}`, P + topMarkW + 14, yTop + 37, F(600, 27), SUB);

    text(String(stats.year), P - 4, yYear + 158, `400 184px ${YEAR_FONT}, ${family}`, INK);
    text(t('calendar.subtitle', { n: fmt.format(stats.total) }), P, ySub + 8, F(400, 32), SUB);

    const profileName = profile.name.trim();
    if (avatarImg || profileName) {
      const avSize = 96;
      const avCx = W - P - avSize / 2;
      const avCy = yYear + 114;
      if (avatarImg) {
        g.save();
        g.beginPath();
        g.arc(avCx, avCy, avSize / 2, 0, Math.PI * 2);
        g.clip();
        drawCover(g, avatarImg.img, avatarImg.width, avatarImg.height, avCx - avSize / 2, avCy - avSize / 2, avSize, avSize, 0.5, 0.5);
        g.restore();
        g.strokeStyle = 'rgba(22, 22, 22, 0.1)';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(avCx, avCy, avSize / 2 - 1, 0, Math.PI * 2);
        g.stroke();
      }
      if (profileName) {
        const nameX = avatarImg ? W - P - avSize - 24 : W - P;
        g.font = F(600, 34);
        const fitted = fitText(g, profileName, 440);
        text(fitted, nameX, avCy + 11, F(600, 34), INK, 'right');
      }
    }

    const levels = heatColors();

    // ── Section 1: Stats ──
    if (modules.stats) {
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
        text(v, x, yStats + 56, F(600, 64), INK);
        text(label, x, yStats + 100, F(400, 24), SUB);
        if (sub) text(sub, x, yStats + 132, F(400, 21), FAINT);
        if (i > 0) {
          g.fillStyle = LINE;
          g.fillRect(x - 28, yStats - 6, 2, 134);
        }
      });
    }

    // ── Section 2: Annual Heatmap ──
    if (modules.heatmap) {
      rule(yRuleHeat);
      text(t('calendar.heatTitle'), P, yHeatTitle, F(600, 28), INK);
      const maxWorks = stats.busiestDay?.count ?? 0;
      const x0 = P + labelW;
      let lastCol = -9;
      grid.monthCols.forEach((col, m) => {
        if (col - lastCol < 3) return;
        lastCol = col;
        text(monthLabel(m + 1, L), x0 + col * step, yHeat - 18, F(400, 20), FAINT);
      });
      const wd = new Intl.DateTimeFormat(langTag(L), { weekday: 'short', timeZone: 'UTC' });
      for (const row of [0, 2, 4]) {
        const iso = ((first - 1 + row) % 7) + 1;
        text(wd.format(new Date(Date.UTC(2024, 0, iso))), P, yHeat + row * step + cell * 0.75, F(400, 18), FAINT);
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
      const both = modules.months && modules.colors;
      const half = (inner - 96) / 2;

      if (modules.months) {
        const mx0 = P;
        const mw = both ? half : inner;
        text(t('calendar.monthsTitle'), mx0, yLower, F(600, 28), INK);
        const mMax = Math.max(1, ...stats.months);
        const barTop = yLower + 56;
        const barBottom = yLower + lowerH - 36;
        const mStep = mw / 12;
        const bw = Math.min(both ? 28 : 42, mStep * 0.56);
        stats.months.forEach((n, m) => {
          const cx = mx0 + mStep * (m + 0.5);
          const h = Math.max(n ? 6 : 2, ((barBottom - barTop - 28) * n) / mMax);
          g.fillStyle = n ? (m === stats.busiestMonth ? color['color-accent'] : levels[2]) : EMPTY;
          g.beginPath();
          g.roundRect(cx - bw / 2, barBottom - h, bw, h, Math.min(6, bw / 2));
          g.fill();
          if (n) text(String(n), cx, barBottom - h - 10, F(500, 18), SUB, 'center');
          text(monthLabel(m + 1, L), cx, barBottom + 30, F(400, 17), FAINT, 'center');
        });
      }

      if (modules.colors) {
        const cx0 = both ? P + half + 96 : P;
        const cw = both ? half : inner;
        text(t('calendar.colorsTitle'), cx0, yLower, F(600, 28), INK);
        if (stats.colors.length) {
          const by = yLower + 56;
          const bh = 64;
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
          g.strokeStyle = 'rgba(0,0,0,0.08)';
          g.lineWidth = 2;
          g.beginPath();
          g.roundRect(cx0 + 1, by + 1, cw - 2, bh - 2, 13);
          g.stroke();
          const cols = both ? 2 : 4;
          stats.colors.slice(0, 8).forEach((c, i) => {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const x = cx0 + col * (cw / cols);
            const y = by + bh + 44 + row * 38;
            g.fillStyle = c.hex;
            g.beginPath();
            g.arc(x + 9, y - 7, 9, 0, Math.PI * 2);
            g.fill();
            g.strokeStyle = 'rgba(0,0,0,0.12)';
            g.lineWidth = 1.5;
            g.stroke();
            text(c.hex, x + 28, y, F(500, 20), SUB);
            text(`${Math.round(c.share * 100)}%`, x + 140, y, F(400, 20), FAINT);
          });
        } else {
          text(t('calendar.colorsNone'), cx0, yLower + 80, F(400, 22), FAINT);
        }
      }
    }

    // ── Section 4: Monthly Representative Showcase (Folio Plate 01–12) ──
    if (modules.showcase) {
      rule(yRuleShow);
      text(t('calendar.showcaseTitle'), P, yShowTitle, F(600, 28), INK);
      text(`${stats.year}.01-12`, W - P, yShowTitle - 2, `900 20px ${DISPLAY_FONT}, sans-serif`, FAINT, 'right');

      const numSize = 64;
      const digitGap = 3;
      const pitch = numSize + digitGap; // 67
      const totalNumW = numSize + pitch; // 131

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

        // Rail metadata (top-outer corner)
        const railEdgeX = right ? tx + TILE_W : tx;
        const railAlign: CanvasTextAlign = right ? 'right' : 'left';
        const mText = monthLabel(slot.month, L);
        text(mText, railEdgeX, ty + 24, F(600, 20), empty ? FAINT : INK, railAlign);
        if (busiest) {
          g.font = F(600, 20);
          const mw = g.measureText(mText).width;
          const dotX = right ? railEdgeX - mw - 10 : railEdgeX + mw + 10;
          g.fillStyle = color['color-accent'];
          g.beginPath();
          g.arc(dotX, ty + 17, 4.5, 0, Math.PI * 2);
          g.fill();
        }
        const countStr = slot.count > 0 ? t('pill.count', { n: slot.count }) : '–';
        text(countStr, railEdgeX, ty + 52, F(400, 17), empty ? FAINT : SUB, railAlign);
        if (!empty && slot.accentColor) {
          const swW = 24;
          const swH = 5;
          const swX = right ? railEdgeX - swW : railEdgeX;
          g.fillStyle = slot.accentColor;
          g.beginPath();
          g.roundRect(swX, ty + 66, swW, swH, 2.5);
          g.fill();
          g.strokeStyle = 'rgba(22,22,22,0.22)';
          g.lineWidth = 1.5;
          g.stroke();
        }

        // Artwork superellipse frame
        if (empty) {
          superellipsePath(g, artX, artY, ART_W, ART_H, 22);
          g.fillStyle = PLATE_EMPTY;
          g.fill();
          g.strokeStyle = LINE;
          g.lineWidth = 1.5;
          g.stroke();
          g.fillStyle = '#CCC9C0';
          g.fillRect(artX + ART_W / 2 - 14, artY + ART_H / 2 - 1, 28, 2);
        } else {
          g.save();
          superellipsePath(g, artX, artY, ART_W, ART_H, 22);
          g.clip();
          g.fillStyle = slot.accentColor ?? EMPTY;
          g.fillRect(artX, artY, ART_W, ART_H);
          const loaded = plateImgs[i];
          if (slot.kind === 'work' && slot.work && !slot.work.path && slot.work.shapes) {
            drawShapes(g, slot.work.shapes, artX, artY, ART_W, ART_H);
          } else if (loaded) {
            drawCover(g, loaded.img, loaded.width, loaded.height, artX, artY, ART_W, ART_H, slot.focalX, slot.focalY);
          }
          g.restore();

          superellipsePath(g, artX + 0.75, artY + 0.75, ART_W - 1.5, ART_H - 1.5, 21.5);
          g.strokeStyle = 'rgba(22, 22, 22, 0.08)';
          g.lineWidth = 1.5;
          g.stroke();
        }

        // Oversized Artikit Grid Display numeral with paper-cut collar
        const digits = String(slot.month).padStart(2, '0');
        const numX0 = right ? tx + TILE_W - totalNumW : tx;
        const numX1 = numX0 + pitch;
        const numY = ty + ART_H;

        g.save();
        g.font = `900 ${numSize}px ${DISPLAY_FONT}, sans-serif`;
        g.textAlign = 'left';
        g.textBaseline = 'alphabetic';
        g.lineJoin = 'round';
        g.lineCap = 'round';
        g.miterLimit = 2;
        g.strokeStyle = BG;
        g.lineWidth = 14;
        g.strokeText(digits[0], numX0, numY);
        g.strokeText(digits[1], numX1, numY);
        g.fillStyle = empty ? PLATE_NUM_EMPTY : INK;
        g.fillText(digits[0], numX0, numY);
        g.fillText(digits[1], numX1, numY);
        g.restore();
      }
    }

    // ── Section 5: Top Series ──
    if (topSeries.length) {
      rule(yRuleSeries);
      text(t('calendar.seriesTitle'), P, ySeriesTitle, F(600, 28), INK);
      const maxS = topSeries[0]?.count ?? 1;
      const nameW = 280;
      const countW = 110;
      const trackX = P + nameW + 24;
      const trackW = inner - nameW - countW - 48;
      topSeries.forEach((s, idx) => {
        const info = series(s.id);
        const cy = ySeriesRows + idx * 48 + 20;
        g.fillStyle = info.color;
        g.beginPath();
        g.arc(P + 7, cy - 5, 6, 0, Math.PI * 2);
        g.fill();
        g.font = F(500, 22);
        const fitted = fitText(g, info.name, nameW - 26);
        text(fitted, P + 24, cy + 2, F(500, 22), INK);
        g.fillStyle = EMPTY;
        g.beginPath();
        g.roundRect(trackX, cy - 11, trackW, 12, 6);
        g.fill();
        const fw = Math.max(12, Math.round((s.count / maxS) * trackW));
        g.fillStyle = info.color;
        g.beginPath();
        g.roundRect(trackX, cy - 11, fw, 12, 6);
        g.fill();
        text(t('pill.count', { n: s.count }), W - P, cy + 2, F(400, 20), SUB, 'right');
      });
    }

    // ── Footer: Made with [PEEKIT] + Artikit Display date ──
    rule(yRuleFoot);
    const yFoot = yRuleFoot + 62;
    const madePrefix = 'Made with';
    g.font = F(500, 22);
    const madeW = g.measureText(madePrefix).width;
    text(madePrefix, P, yFoot, F(500, 22), FAINT);
    drawWordmark(g, P + madeW + 11, yFoot - 27, 30, SUB);

    const today = new Date();
    const p2 = (n: number) => String(n).padStart(2, '0');
    text(
      `${today.getFullYear()}.${p2(today.getMonth() + 1)}.${p2(today.getDate())}`,
      W - P,
      yFoot,
      `900 18px ${DISPLAY_FONT}, sans-serif`,
      FAINT,
      'right',
    );

    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) throw new Error('canvas.toBlob failed');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    avatarImg?.close();
    for (const p of plateImgs) p?.close();
  }
}
