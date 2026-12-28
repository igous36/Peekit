import { describe, expect, it } from 'vitest';
import type { Work } from '../data/types';
import {
  ARTIKIT_GRID_DISPLAY, ARTIKIT_YEAR_SCRIPT, cssFontFamily, DEFAULT_UI_FONT, DEFAULT_YEAR_TYPE,
  defaultFocalY, isDefaultTypeStyle, pickAutoWork, resolveTypeWeight, resolveYearShowcase, sanitizeOverride, showcaseKey,
} from './showcase';

const mkWork = (id: string, date: string, extra: Partial<Work> = {}): Work => ({
  id,
  title: id,
  date,
  series: 's1',
  bg: '#336699',
  ...extra,
});

describe('showcase engine', () => {
  it('chooses smart default focalY by aspect ratio', () => {
    expect(defaultFocalY(800, 1200)).toBe(0.28); // portrait -> upper bias
    expect(defaultFocalY(1000, 1000)).toBe(0.36); // square
    expect(defaultFocalY(1920, 1080)).toBe(0.5); // landscape -> centered
    expect(defaultFocalY(undefined, undefined)).toBe(0.36);
  });

  it('auto-picks highest rated, then newest, skipping broken works', () => {
    const works: Work[] = [
      mkWork('a', '2026.03.05', { rating: 3 }),
      mkWork('b', '2026.03.10', { rating: 5, broken: true }),
      mkWork('c', '2026.03.01', { rating: 4 }),
      mkWork('d', '2026.03.20', { rating: 4 }),
    ];
    expect(pickAutoWork(works, 2026, 3)?.id).toBe('d');
  });

  it('resolves all 12 months with work, file, empty overrides and auto fallback', () => {
    const works: Work[] = [
      mkWork('jan1', '2026.01.12', { width: 900, height: 1400, rating: 4 }),
      mkWork('feb1', '2026.02.08', { width: 1600, height: 900 }),
      mkWork('old', '2025.11.01', { width: 1200, height: 1200 }),
    ];
    const resolved = resolveYearShowcase(works, 2026, {
      [showcaseKey(2026, 2)]: { kind: 'empty' },
      [showcaseKey(2026, 5)]: { kind: 'work', workId: 'old', focalX: 0.4, focalY: 0.25 },
      [showcaseKey(2026, 8)]: { kind: 'file', filePath: 'D:/art/custom.png', fileName: 'custom.png', width: 1000, height: 1500 },
      [showcaseKey(2026, 1)]: { kind: 'work', workId: 'missing-id' }, // falls back to auto
    });

    expect(resolved).toHaveLength(12);
    // Jan fell back to auto since missing-id doesn't exist
    expect(resolved[0]).toMatchObject({ month: 1, kind: 'work', overridden: false, count: 1, focalY: 0.28 });
    expect(resolved[0].work?.id).toBe('jan1');
    // Feb explicitly cleared to empty
    expect(resolved[1]).toMatchObject({ month: 2, kind: 'empty', overridden: true, count: 1 });
    // May overridden with a work from another year
    expect(resolved[4]).toMatchObject({ month: 5, kind: 'work', overridden: true, count: 0, focalX: 0.4, focalY: 0.25 });
    expect(resolved[4].work?.id).toBe('old');
    // Aug overridden with an external file
    expect(resolved[7]).toMatchObject({
      month: 8, kind: 'file', overridden: true, filePath: 'D:/art/custom.png', fileName: 'custom.png', focalY: 0.28,
    });
    // Dec has no works and no override
    expect(resolved[11]).toMatchObject({ month: 12, kind: 'empty', overridden: false, count: 0 });
  });

  it('sanitizes persisted overrides safely', () => {
    expect(sanitizeOverride(null)).toBeNull();
    expect(sanitizeOverride({ kind: 'work' })).toBeNull();
    expect(sanitizeOverride({ kind: 'file' })).toBeNull();
    expect(sanitizeOverride({ kind: 'empty' })).toEqual({ kind: 'empty' });
    expect(sanitizeOverride({ kind: 'work', workId: 'w1', focalX: 2.5, focalY: -0.2 })).toEqual({
      kind: 'work', workId: 'w1', focalX: 1, focalY: 0,
    });
  });

  it('formats font stacks and resolves fixed Artikit weights vs local weights', () => {
    expect(cssFontFamily(DEFAULT_UI_FONT, 'Inter, sans-serif')).toBe('Inter, sans-serif');
    expect(cssFontFamily(ARTIKIT_YEAR_SCRIPT, 'Inter')).toBe('"Artikit Year Script", Inter');
    expect(resolveTypeWeight({ ...DEFAULT_YEAR_TYPE, font: ARTIKIT_YEAR_SCRIPT, weight: 800 })).toBe(400);
    expect(resolveTypeWeight({ ...DEFAULT_YEAR_TYPE, font: ARTIKIT_GRID_DISPLAY, weight: 400 })).toBe(900);
    expect(resolveTypeWeight({ ...DEFAULT_YEAR_TYPE, font: 'Georgia', weight: 800 })).toBe(800);
    expect(isDefaultTypeStyle({ ...DEFAULT_YEAR_TYPE, font: ARTIKIT_YEAR_SCRIPT, weight: 800 }, DEFAULT_YEAR_TYPE)).toBe(true);
    expect(isDefaultTypeStyle({ ...DEFAULT_YEAR_TYPE, offsetY: 6 }, DEFAULT_YEAR_TYPE)).toBe(false);
  });
});
