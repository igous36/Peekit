// Aggregates Artikit (Lapsit + Tickit) daily creation activity

import type { ArtikitActivityRaw } from '../data/tauri-io';

const p2 = (n: number) => String(n).padStart(2, '0');

export function localDayKey(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/**
 * 将 Artikit 共享的 Lapsit 绘画时段与 Tickit 专注记录合并为按本地自然日统计的活跃分钟数。
 * 同一天内同时存在 Lapsit 与 Tickit 时取两者较大值，避免同步开启计时与录屏导致时长翻倍。
 */
export function aggregateArtikitDays(raw: ArtikitActivityRaw | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!raw) return out;

  const lapsit = new Map<string, number>();
  for (const [hourIdx, secs] of raw.lapsitHours ?? []) {
    if (!secs || secs <= 0) continue;
    const key = localDayKey(hourIdx * 3_600_000);
    if (key) lapsit.set(key, (lapsit.get(key) ?? 0) + Math.min(3600, secs));
  }
  if (!lapsit.size) {
    for (const [startMs, activeMs] of raw.lapsitSessions ?? []) {
      if (!activeMs || activeMs <= 0) continue;
      const key = localDayKey(startMs);
      if (key) lapsit.set(key, (lapsit.get(key) ?? 0) + activeMs / 1000);
    }
  }

  const tickit = new Map<string, number>();
  for (const [startMs, actualMs] of raw.tickitSessions ?? []) {
    if (!actualMs || actualMs <= 0) continue;
    const key = localDayKey(startMs);
    if (key) tickit.set(key, (tickit.get(key) ?? 0) + actualMs / 1000);
  }

  const allDays = new Set<string>([...lapsit.keys(), ...tickit.keys()]);
  for (const key of allDays) {
    const secs = Math.max(lapsit.get(key) ?? 0, tickit.get(key) ?? 0);
    if (secs > 0) out.set(key, Math.max(1, Math.round(secs / 60)));
  }
  return out;
}
