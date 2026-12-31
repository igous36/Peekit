// Creation calendar statistics by year

import type { Work } from '../data/types';
import { colorDistance, rgbOf } from './swatches';

const hex2 = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
const toHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`.toUpperCase();

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export function workDay(w: Pick<Work, 'date' | 'ts'>): Ymd | null {
  const m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/.exec(w.date ?? '');
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  if (w.ts && w.ts > 0) {
    const t = new Date(w.ts);
    return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() };
  }
  return null;
}

const p2 = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Ymd): string => `${d.y}-${p2(d.m)}-${p2(d.d)}`;

export function yearsOf(works: readonly Pick<Work, 'date' | 'ts'>[]): number[] {
  const ys = new Set<number>();
  for (const w of works) {
    const d = workDay(w);
    if (d) ys.add(d.y);
  }
  return [...ys].sort((a, b) => b - a);
}

export interface YearStats {
  year: number;
  total: number;
  days: Map<string, number[]>;
  activity: Map<string, number>;
  hasActivity: boolean;
  totalMinutes: number;
  maxActivity: number;
  months: number[];
  activeDays: number;
  streak: { days: number; from: string; to: string } | null;
  busiestMonth: number;
  busiestDay: { key: string; count: number } | null;
  colors: { hex: string; share: number }[];
  series: { id: string; count: number }[];
}

const COLOR_MERGE = 0.09;
const MAX_COLORS = 8;

export function yearStats(
  works: readonly Pick<Work, 'date' | 'ts' | 'series'>[],
  year: number,
  colorsOf: (i: number) => { hex: string; share: number }[] | null = () => null,
  activityDays: ReadonlyMap<string, number> | null = null,
): YearStats {
  const days = new Map<string, number[]>();
  const activity = new Map<string, number>();
  const months = new Array<number>(12).fill(0);
  const series = new Map<string, number>();
  const acc: { hex: string; w: number; sr: number; sg: number; sb: number }[] = [];
  let total = 0;
  works.forEach((w, i) => {
    const d = workDay(w);
    if (!d || d.y !== year) return;
    total++;
    const k = dayKey(d);
    const list = days.get(k);
    if (list) list.push(i);
    else days.set(k, [i]);
    months[d.m - 1]++;
    series.set(w.series, (series.get(w.series) ?? 0) + 1);
    for (const c of colorsOf(i) ?? []) {
      const [r, g, b] = rgbOf(c.hex);
      const hit = acc.find((a) => colorDistance(a.hex, c.hex) < COLOR_MERGE);
      if (hit) {
        hit.w += c.share;
        hit.sr += r * c.share;
        hit.sg += g * c.share;
        hit.sb += b * c.share;
        hit.hex = toHex(hit.sr / hit.w, hit.sg / hit.w, hit.sb / hit.w);
      } else {
        acc.push({ hex: c.hex, w: c.share, sr: r * c.share, sg: g * c.share, sb: b * c.share });
      }
    }
  });

  const prefix = `${year}-`;
  let totalMinutes = 0;
  let maxActivity = 0;
  if (activityDays) {
    for (const [k, mins] of activityDays) {
      if (!k.startsWith(prefix) || mins <= 0) continue;
      activity.set(k, mins);
      totalMinutes += mins;
      if (mins > maxActivity) maxActivity = mins;
    }
  }
  const hasActivity = activity.size > 0;
  const activeKeySet = new Set<string>([...days.keys(), ...activity.keys()]);
  const keys = [...activeKeySet].sort();
  let streak: YearStats['streak'] = null;
  let runFrom = 0;
  for (let i = 0; i < keys.length; i++) {
    if (i > 0 && dayDiff(keys[i - 1], keys[i]) !== 1) runFrom = i;
    const len = i - runFrom + 1;
    if (!streak || len > streak.days) streak = { days: len, from: keys[runFrom], to: keys[i] };
  }

  let busiestMonth = -1;
  months.forEach((n, i) => {
    if (n > 0 && (busiestMonth < 0 || n > months[busiestMonth])) busiestMonth = i;
  });
  let busiestDay: YearStats['busiestDay'] = null;
  for (const [key, list] of days) {
    if (!busiestDay || list.length > busiestDay.count || (list.length === busiestDay.count && key < busiestDay.key)) {
      busiestDay = { key, count: list.length };
    }
  }
  const top = acc.sort((a, b) => b.w - a.w).slice(0, MAX_COLORS);
  const wsum = top.reduce((a, c) => a + c.w, 0) || 1;
  const colors = top.map((c) => ({ hex: c.hex, share: c.w / wsum }));

  return {
    year, total, days, activity, hasActivity, totalMinutes, maxActivity, months, activeDays: activeKeySet.size,
    streak, busiestMonth, busiestDay, colors,
    series: [...series.entries()].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count),
  };
}

export function activityHeatLevel(
  minutes: number,
  workCount: number,
  maxMinutes: number,
  maxWorks: number,
  hasActivity: boolean,
): number {
  if (!hasActivity) return heatLevel(workCount, maxWorks);
  if (minutes > 0) {
    const cap = Math.max(60, Math.min(240, maxMinutes));
    return heatLevel(minutes, cap);
  }
  return workCount > 0 ? 1 : 0;
}

export function dayDiff(a: string, b: string): number {
  const t = (k: string) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
  return Math.round((t(b) - t(a)) / 86_400_000);
}

export function heatLevel(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.max(1, Math.min(4, Math.ceil((count / max) * 4)));
}

export interface GridCell {
  key: string;
  col: number;
  row: number;
  month: number;
}

export function yearGrid(year: number, firstDay = 1): { cells: GridCell[]; cols: number; monthCols: number[] } {
  const cells: GridCell[] = [];
  const monthCols = new Array<number>(12).fill(0);
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const iso = (dt: Date) => ((dt.getUTCDay() + 6) % 7) + 1;
  const lead = (iso(jan1) - firstDay + 7) % 7;
  let cols = 0;
  for (let dt = jan1; dt.getUTCFullYear() === year; dt = new Date(dt.getTime() + 86_400_000)) {
    const doy = Math.round((dt.getTime() - jan1.getTime()) / 86_400_000);
    const col = Math.floor((doy + lead) / 7);
    const row = (doy + lead) % 7;
    const month = dt.getUTCMonth();
    if (dt.getUTCDate() === 1) monthCols[month] = col;
    cells.push({ key: dayKey({ y: year, m: month + 1, d: dt.getUTCDate() }), col, row, month });
    cols = col + 1;
  }
  return { cells, cols, monthCols };
}

export function firstDayOfWeek(locale: string): number {
  try {
    const loc = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const weekInfo = loc.getWeekInfo?.() ?? loc.weekInfo;
    if (weekInfo && weekInfo.firstDay >= 1 && weekInfo.firstDay <= 7) return weekInfo.firstDay;
  } catch {
  }
  return 1;
}
