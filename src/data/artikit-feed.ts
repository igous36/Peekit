// Builds the work summary for Artikit home widgets

import type { Library, Work } from './types';
import type { Board } from './boards';
import { dayDiff, workDay, yearStats } from '../engine/calendar';

const enc = new TextEncoder();

export function fnv1a64(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (const b of enc.encode(text)) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

export const feedWorkId = (workId: string): string => fnv1a64(workId);

export function miniThumbName(path: string, mtime: number, size: number): string {
  return `${fnv1a64(`${path}\u0000${Math.max(0, Math.trunc(mtime))}\u0000${size}`)}-384.webp`;
}

export interface FeedThumbSource {
  name: string;
  path: string;
  mtime: number;
  size: number;
}

export interface FeedBuild {
  feed: Record<string, unknown>;
  thumbs: FeedThumbSource[];
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const safeId = (id: string) => (SAFE_ID.test(id) ? id : fnv1a64(id));
const HEX = /^#[0-9A-Fa-f]{6}$/;
const dateKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function buildFeed(
  lib: Library,
  boards: readonly Board[],
  fileInfo: (id: string) => { mtime: number; size: number },
  now = new Date(),
): FeedBuild {
  const thumbs = new Map<string, FeedThumbSource>();
  const thumbFor = (path: string | undefined, info: { mtime: number; size: number }) => {
    if (!path || /\.svg$/i.test(path)) return undefined;
    const name = miniThumbName(path, info.mtime, info.size);
    thumbs.set(name, { name, path, ...info });
    return name;
  };

  const dated = lib.works.filter((w) => workDay(w));
  const byNew = [...dated].sort((a, b) => (b.date === a.date ? (b.ts ?? 0) - (a.ts ?? 0) : b.date < a.date ? -1 : 1));
  const entry = (w: Work) => {
    const colors = (w.swatches?.length ? [...w.swatches].sort((a, b) => b.share - a.share).map((s) => s.hex) : [w.bg]).filter((c) => HEX.test(c)).slice(0, 6);
    const thumb = thumbFor(w.path, fileInfo(w.id));
    return {
      id: feedWorkId(w.id),
      title: (w.customTitle || w.title).slice(0, 40),
      date: w.date,
      ...(w.series ? { series: safeId(w.series) } : {}),
      stars: w.rating ?? 0,
      ...(thumb ? { thumb } : {}),
      colors,
    };
  };

  const today = dateKey(now);
  const onThisDay = byNew
    .filter((w) => {
      const d = workDay(w)!;
      if (d.y >= now.getFullYear()) return false;
      const same = `${now.getFullYear()}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
      return Math.abs(dayDiff(today, same)) <= 3;
    })
    .slice(0, 6);

  const from = new Date(now);
  from.setDate(from.getDate() - 371);
  const fromKey = dateKey(from);
  const days: Record<string, number> = {};
  for (const w of dated) {
    const d = workDay(w)!;
    const k = `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    if (k >= fromKey && k <= today) days[k] = (days[k] ?? 0) + 1;
  }
  let streak = 0;
  const cur = new Date(now);
  if (!days[today]) cur.setDate(cur.getDate() - 1);
  while (days[dateKey(cur)]) {
    streak++;
    cur.setDate(cur.getDate() - 1);
  }
  const year = now.getFullYear();
  const ys = yearStats(dated, year);
  const prev = yearStats(dated, year - 1);

  const feed = {
    version: 1,
    updatedAt: now.getTime(),
    total: lib.works.length,
    works: byNew.slice(0, 60).map(entry),
    starred: byNew.filter((w) => (w.rating ?? 0) >= 5).slice(0, 24).map(entry),
    onThisDay: onThisDay.map(entry),
    series: lib.series.map((s) => ({ id: safeId(s.id), name: s.name.slice(0, 24), color: HEX.test(s.color) ? s.color : '#A8A8A6' })),
    boards: boards.slice(0, 64).map((b) => ({
      id: safeId(b.id),
      name: b.name.slice(0, 24),
      count: b.items.length,
      thumbs: b.items
        .map((it) => thumbFor(it.path, { mtime: it.mtime ?? 0, size: it.size ?? 0 }))
        .filter((n): n is string => !!n)
        .slice(0, 6),
      colors: [...new Set(b.items.map((it) => it.color).filter((c): c is string => !!c && HEX.test(c)))].slice(0, 8),
    })),
    calendar: {
      year,
      days,
      months: ys.months,
      total: ys.total,
      prevTotal: prev.total,
      streak,
      ...(ys.series[0]?.id ? { topSeries: safeId(ys.series[0].id) } : {}),
    },
  };
  return { feed, thumbs: [...thumbs.values()] };
}

export function findFeedWork(works: readonly Work[], feedId: string): Work | undefined {
  return works.find((w) => feedWorkId(w.id) === feedId);
}

export function findFeedBoard(boards: readonly Board[], feedId: string): Board | undefined {
  return boards.find((b) => safeId(b.id) === feedId);
}
