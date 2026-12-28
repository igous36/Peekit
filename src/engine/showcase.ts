// Monthly representative work selection, overrides, and calendar preferences

import type { Work } from '../data/types';
import { clampRating } from './rating';
import { dayKey, workDay } from './calendar';

export interface MonthShowcaseOverride {
  kind: 'work' | 'file' | 'empty';
  workId?: string;
  filePath?: string;
  fileName?: string;
  mtime?: number;
  size?: number;
  width?: number;
  height?: number;
  color?: string;
  focalX?: number;
  focalY?: number;
}

export interface ResolvedMonthShowcase {
  month: number; // 1..12
  count: number;
  overridden: boolean;
  kind: 'work' | 'file' | 'empty';
  work?: Work;
  filePath?: string;
  fileName?: string;
  mtime?: number;
  size?: number;
  width?: number;
  height?: number;
  color?: string;
  focalX: number;
  focalY: number;
  accentColor?: string;
}

export interface CalendarProfile {
  name: string;
  avatar: string; // data URL or empty string
}

export interface CalendarModules {
  stats: boolean;
  heatmap: boolean;
  months: boolean;
  colors: boolean;
  showcase: boolean;
  series: boolean;
  useArtikit: boolean;
  ignoreBg: boolean;
}

export const DEFAULT_CALENDAR_MODULES: CalendarModules = {
  stats: true,
  heatmap: true,
  months: true,
  colors: true,
  showcase: true,
  series: true,
  useArtikit: true,
  ignoreBg: true,
};

export type PosterThemeId = 'paper' | 'white' | 'gray' | 'ink';
export type PosterSpacing = 0 | 1 | 2;

export const ARTIKIT_YEAR_SCRIPT = 'Artikit Year Script';
export const ARTIKIT_GRID_DISPLAY = 'Artikit Grid Display';
export const DEFAULT_UI_FONT = '__default__';

export interface TypeStyle {
  font: string; // ARTIKIT_YEAR_SCRIPT | ARTIKIT_GRID_DISPLAY | DEFAULT_UI_FONT | local font family
  size: number; // percentage 60..140 (default 100)
  offsetX: number; // poster px -48..+48 (default 0; mirrored inward on bilateral month plates)
  offsetY: number; // poster px -48..+48 (default 0)
  weight: 400 | 600 | 800; // used for local/default fonts; ignored for fixed-weight Artikit fonts
}

export const DEFAULT_YEAR_TYPE: TypeStyle = {
  font: ARTIKIT_YEAR_SCRIPT,
  size: 100,
  offsetX: 0,
  offsetY: 0,
  weight: 600,
};

export const DEFAULT_MONTH_NUM_TYPE: TypeStyle = {
  font: ARTIKIT_GRID_DISPLAY,
  size: 100,
  offsetX: 0,
  offsetY: 0,
  weight: 800,
};

export interface CalendarExportSettings extends CalendarModules {
  theme: PosterThemeId;
  margin: PosterSpacing;
  density: PosterSpacing;
  watermark: boolean;
  format: 'png' | 'jpg';
  yearType: TypeStyle;
  monthNumType: TypeStyle;
}

export const DEFAULT_CALENDAR_EXPORT: CalendarExportSettings = {
  ...DEFAULT_CALENDAR_MODULES,
  theme: 'paper',
  margin: 1,
  density: 1,
  watermark: true,
  format: 'png',
  yearType: { ...DEFAULT_YEAR_TYPE },
  monthNumType: { ...DEFAULT_MONTH_NUM_TYPE },
};

export function isArtikitFont(font: string): boolean {
  return font === ARTIKIT_YEAR_SCRIPT || font === ARTIKIT_GRID_DISPLAY;
}

export function cssFontFamily(font: string, fallback: string): string {
  if (!font || font === DEFAULT_UI_FONT) return fallback;
  const escaped = font.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}", ${fallback}`;
}

export function resolveTypeWeight(t: TypeStyle): number {
  if (t.font === ARTIKIT_YEAR_SCRIPT) return 400;
  if (t.font === ARTIKIT_GRID_DISPLAY) return 900;
  return t.weight;
}

export function isDefaultTypeStyle(a: TypeStyle, def: TypeStyle): boolean {
  return a.size === def.size && a.offsetX === def.offsetX && a.offsetY === def.offsetY && (isArtikitFont(a.font) || a.weight === def.weight);
}

const PROFILE_KEY = 'peekit:calendarProfile';
const MODULES_KEY = 'peekit:calendarModules';
const EXPORT_KEY = 'peekit:calendarExport';

const p2 = (n: number) => String(n).padStart(2, '0');
export const showcaseKey = (year: number, month: number): string => `${year}-${p2(month)}`;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** 面向 3.05:1 宽画幅条带的默认垂直裁切重心：竖图立绘自动偏上保人脸 */
export function defaultFocalY(w?: number, h?: number): number {
  if (!w || !h || w <= 0 || h <= 0) return 0.36;
  const ratio = w / h;
  if (ratio < 0.87) return 0.28;
  if (ratio <= 1.15) return 0.36;
  return 0.5;
}

export function pickAutoWork(works: readonly Work[], year: number, month: number): Work | undefined {
  const candidates = works.filter((w) => {
    if (w.broken) return false;
    const d = workDay(w);
    return !!d && d.y === year && d.m === month;
  });
  if (!candidates.length) return undefined;
  candidates.sort((a, b) => {
    const r = clampRating(b.rating) - clampRating(a.rating);
    if (r) return r;
    const da = workDay(a)!;
    const db = workDay(b)!;
    const ka = dayKey(da);
    const kb = dayKey(db);
    if (ka !== kb) return kb < ka ? -1 : 1;
    const ta = a.ts ?? a.mtime ?? 0;
    const tb = b.ts ?? b.mtime ?? 0;
    if (ta !== tb) return tb - ta;
    const aa = (a.width ?? 0) * (a.height ?? 0);
    const ab = (b.width ?? 0) * (b.height ?? 0);
    if (aa !== ab) return ab - aa;
    return a.id.localeCompare(b.id);
  });
  return candidates[0];
}

function accentOfWork(w: Work): string | undefined {
  return w.subjectSwatches?.[0]?.hex ?? w.swatches?.[0]?.hex ?? (w.bg || undefined);
}

export function resolveYearShowcase(
  works: readonly Work[],
  year: number,
  overrides: Readonly<Record<string, MonthShowcaseOverride>> = {},
): ResolvedMonthShowcase[] {
  const byId = new Map<string, Work>();
  const counts = new Array<number>(12).fill(0);
  for (const w of works) {
    byId.set(w.id, w);
    const d = workDay(w);
    if (d && d.y === year && d.m >= 1 && d.m <= 12) counts[d.m - 1]++;
  }

  const out: ResolvedMonthShowcase[] = [];
  for (let m = 1; m <= 12; m++) {
    const key = showcaseKey(year, m);
    const ov = overrides[key];
    const count = counts[m - 1];
    if (ov) {
      if (ov.kind === 'empty') {
        out.push({ month: m, count, overridden: true, kind: 'empty', focalX: 0.5, focalY: 0.5 });
        continue;
      }
      if (ov.kind === 'file' && ov.filePath) {
        out.push({
          month: m,
          count,
          overridden: true,
          kind: 'file',
          filePath: ov.filePath,
          fileName: ov.fileName,
          mtime: ov.mtime,
          size: ov.size,
          width: ov.width,
          height: ov.height,
          color: ov.color,
          focalX: ov.focalX !== undefined ? clamp01(ov.focalX) : 0.5,
          focalY: ov.focalY !== undefined ? clamp01(ov.focalY) : defaultFocalY(ov.width, ov.height),
          accentColor: ov.color,
        });
        continue;
      }
      if (ov.kind === 'work' && ov.workId) {
        const hit = byId.get(ov.workId);
        if (hit && !hit.broken) {
          out.push({
            month: m,
            count,
            overridden: true,
            kind: 'work',
            work: hit,
            focalX: ov.focalX !== undefined ? clamp01(ov.focalX) : 0.5,
            focalY: ov.focalY !== undefined ? clamp01(ov.focalY) : defaultFocalY(hit.width, hit.height),
            accentColor: accentOfWork(hit),
          });
          continue;
        }
      }
    }

    const auto = pickAutoWork(works, year, m);
    if (auto) {
      out.push({
        month: m,
        count,
        overridden: false,
        kind: 'work',
        work: auto,
        focalX: 0.5,
        focalY: defaultFocalY(auto.width, auto.height),
        accentColor: accentOfWork(auto),
      });
    } else {
      out.push({ month: m, count, overridden: false, kind: 'empty', focalX: 0.5, focalY: 0.5 });
    }
  }
  return out;
}

export function sanitizeOverride(raw: unknown): MonthShowcaseOverride | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.kind !== 'work' && o.kind !== 'file' && o.kind !== 'empty') return null;
  const out: MonthShowcaseOverride = { kind: o.kind };
  if (o.kind === 'work') {
    if (typeof o.workId !== 'string' || !o.workId) return null;
    out.workId = o.workId;
  } else if (o.kind === 'file') {
    if (typeof o.filePath !== 'string' || !o.filePath) return null;
    out.filePath = o.filePath;
    if (typeof o.fileName === 'string') out.fileName = o.fileName;
    if (typeof o.mtime === 'number' && Number.isFinite(o.mtime)) out.mtime = o.mtime;
    if (typeof o.size === 'number' && Number.isFinite(o.size)) out.size = o.size;
    if (typeof o.width === 'number' && o.width > 0) out.width = o.width;
    if (typeof o.height === 'number' && o.height > 0) out.height = o.height;
    if (typeof o.color === 'string') out.color = o.color;
  }
  if (typeof o.focalX === 'number' && Number.isFinite(o.focalX)) out.focalX = clamp01(o.focalX);
  if (typeof o.focalY === 'number' && Number.isFinite(o.focalY)) out.focalY = clamp01(o.focalY);
  return out;
}

export function loadCalendarProfile(): CalendarProfile {
  try {
    const raw = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      return {
        name: typeof raw.name === 'string' ? raw.name.slice(0, 40) : '',
        avatar: typeof raw.avatar === 'string' ? raw.avatar : '',
      };
    }
  } catch {
  }
  return { name: '', avatar: '' };
}

export function saveCalendarProfile(p: CalendarProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: p.name.slice(0, 40), avatar: p.avatar }));
  } catch {
  }
}

export function loadCalendarModules(): CalendarModules {
  try {
    const raw = JSON.parse(localStorage.getItem(MODULES_KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      const next = { ...DEFAULT_CALENDAR_MODULES };
      for (const k of Object.keys(DEFAULT_CALENDAR_MODULES) as (keyof CalendarModules)[]) {
        if (typeof raw[k] === 'boolean') next[k] = raw[k];
      }
      return next;
    }
  } catch {
  }
  return { ...DEFAULT_CALENDAR_MODULES };
}

export function saveCalendarModules(m: CalendarModules): void {
  try {
    localStorage.setItem(MODULES_KEY, JSON.stringify(m));
  } catch {
  }
}

const VALID_THEMES: readonly PosterThemeId[] = ['paper', 'white', 'gray', 'ink'];
const VALID_SPACINGS: readonly PosterSpacing[] = [0, 1, 2];
const VALID_WEIGHTS: readonly TypeStyle['weight'][] = [400, 600, 800];

const clampInt = (v: unknown, min: number, max: number, def: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def;

function sanitizeTypeStyle(raw: unknown, def: TypeStyle): TypeStyle {
  if (!raw || typeof raw !== 'object') return { ...def };
  const r = raw as Record<string, unknown>;
  let font = typeof r.font === 'string' && r.font.trim() ? r.font.trim().slice(0, 120) : def.font;
  // 旧名迁移：Peekit Year Script -> Artikit Year Script
  if (font === 'Peekit Year Script') font = ARTIKIT_YEAR_SCRIPT;
  return {
    font,
    size: clampInt(r.size, 60, 140, def.size),
    offsetX: clampInt(r.offsetX, -48, 48, def.offsetX),
    offsetY: clampInt(r.offsetY, -48, 48, def.offsetY),
    weight: VALID_WEIGHTS.includes(r.weight as TypeStyle['weight']) ? (r.weight as TypeStyle['weight']) : def.weight,
  };
}

export function loadCalendarExportSettings(): CalendarExportSettings {
  const base: CalendarExportSettings = {
    ...DEFAULT_CALENDAR_EXPORT,
    yearType: { ...DEFAULT_YEAR_TYPE },
    monthNumType: { ...DEFAULT_MONTH_NUM_TYPE },
  };
  try {
    const raw = JSON.parse(localStorage.getItem(EXPORT_KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(DEFAULT_CALENDAR_MODULES) as (keyof CalendarModules)[]) {
        if (typeof raw[k] === 'boolean') base[k] = raw[k];
      }
      if (VALID_THEMES.includes(raw.theme)) base.theme = raw.theme;
      if (VALID_SPACINGS.includes(raw.margin)) base.margin = raw.margin;
      if (VALID_SPACINGS.includes(raw.density)) base.density = raw.density;
      if (typeof raw.watermark === 'boolean') base.watermark = raw.watermark;
      if (raw.format === 'png' || raw.format === 'jpg') base.format = raw.format;
      base.yearType = sanitizeTypeStyle(raw.yearType, DEFAULT_YEAR_TYPE);
      base.monthNumType = sanitizeTypeStyle(raw.monthNumType, DEFAULT_MONTH_NUM_TYPE);
    }
  } catch {
  }
  return base;
}

export function saveCalendarExportSettings(s: CalendarExportSettings): void {
  try {
    localStorage.setItem(EXPORT_KEY, JSON.stringify(s));
  } catch {
  }
}
