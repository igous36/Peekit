import { describe, expect, it } from 'vitest';
import { aggregateArtikitDays, localDayKey } from './artikit-activity';

describe('aggregateArtikitDays', () => {
  it('converts UTC hour indices and Tickit focus records into local active minutes', () => {
    const noon = new Date(2026, 2, 10, 12, 0, 0).getTime();
    const hourIdx = Math.floor(noon / 3_600_000);
    const key = localDayKey(noon)!;

    const out = aggregateArtikitDays({
      lapsitHours: [
        [hourIdx, 3600], // 60m from Lapsit (seconds)
      ],
      lapsitSessions: [],
      tickitSessions: [
        [noon, 1_800_000], // 30m from Tickit same day (ms) -> dedup takes max(60, 30) = 60m
      ],
    });
    expect(out.get(key)).toBe(60);
  });

  it('uses Tickit focus minutes when greater than Lapsit on the same day', () => {
    const morning = new Date(2026, 4, 3, 9, 0, 0).getTime();
    const key = localDayKey(morning)!;
    const hourIdx = Math.floor(morning / 3_600_000);

    const out = aggregateArtikitDays({
      lapsitHours: [[hourIdx, 900]], // 15m
      lapsitSessions: [],
      tickitSessions: [
        [morning, 1_500_000],
        [morning + 3_600_000, 1_500_000], // 50m total Tickit
      ],
    });
    expect(out.get(key)).toBe(50);
  });

  it('falls back to local Lapsit sessions when feed hours are empty', () => {
    const ts = new Date(2026, 7, 15, 14, 30, 0).getTime();
    const key = localDayKey(ts)!;
    const out = aggregateArtikitDays({
      lapsitHours: [],
      lapsitSessions: [[ts, 2_700_000]], // 45m (ms)
      tickitSessions: [],
    });
    expect(out.get(key)).toBe(45);
  });

  it('ignores non-positive durations', () => {
    const ts = new Date(2026, 1, 1, 10, 0, 0).getTime();
    const out = aggregateArtikitDays({
      lapsitHours: [[Math.floor(ts / 3_600_000), 0]],
      lapsitSessions: [[ts, -10]],
      tickitSessions: [[ts, 0]],
    });
    expect(out.size).toBe(0);
  });
});
