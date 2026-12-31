// Waterfall wall engine tests

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WALL, WALL_LEVELS, WALL_TOP, anchorScroll, centerItem, parseWallSettings, railAt, railMarks, railScroll, railSegments,
  railThumb, rangeBetween, rubberScroll, shuffled, springAt, springFrame, springSettle, stepLevel, visibleItems, wallColumns, wallGroups,
  wallLayout, wallNeighbor, type WallWork,
} from './wall';
import { spring } from '../tokens';

const works: WallWork[] = [
  { date: '2025.01.04', series: 'a', rating: 3 },
  { date: '2025.01.20', series: 'b' },
  { date: '2025.02.11', series: 'a', rating: 5 },
  { date: '2025.04.02', series: 'c', rating: 3 },
  { date: '2025.12.30', series: 'b', rating: 1 },
  { date: '2026.01.05', series: 'a' },
  { date: '2026.03.09', series: 'c', rating: 5 },
];

describe('wall settings', () => {
  it('falls back to defaults on bad input', () => {
    expect(parseWallSettings(null)).toEqual(DEFAULT_WALL);
    expect(parseWallSettings({ order: 'sideways', level: 'x', monthHeads: 1 })).toEqual(DEFAULT_WALL);
  });

  it('keeps valid values and clamps the level', () => {
    expect(parseWallSettings({ order: 'rating', level: 99, monthHeads: true })).toEqual({
      order: 'rating', level: WALL_LEVELS.length - 1, monthHeads: true,
    });
  });
});

describe('wall columns', () => {
  it('uses more columns for smaller levels', () => {
    const a = wallColumns(1440, 0), b = wallColumns(1440, 4), c = wallColumns(1440, 7);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(wallColumns(200, 0)).toBe(1);
  });

  it('steps to the next level that changes the column count', () => {
    const l = stepLevel(2, 1, 1440);
    expect(wallColumns(1440, l)).toBeGreaterThan(wallColumns(1440, 2));
    expect(stepLevel(0, -1, 1440)).toBe(0);
    expect(stepLevel(WALL_LEVELS.length - 1, 1, 1440)).toBe(WALL_LEVELS.length - 1);
  });
});

describe('wall groups', () => {
  it('keeps timeline order or reverses it', () => {
    expect(wallGroups(works, 'time', false, 1)).toEqual([{ key: 'all', kind: 'all', items: [0, 1, 2, 3, 4, 5, 6] }]);
    expect(wallGroups(works, 'timeDesc', false, 1)[0].items).toEqual([6, 5, 4, 3, 2, 1, 0]);
  });

  it('splits by month when headers are on', () => {
    const g = wallGroups(works, 'time', true, 1);
    expect(g.map((x) => x.month)).toEqual(['2025.01', '2025.02', '2025.04', '2025.12', '2026.01', '2026.03']);
    expect(g[0].items).toEqual([0, 1]);
  });

  it('groups by series in library order, then the rest', () => {
    const g = wallGroups(works, 'series', false, 1, ['c', 'a']);
    expect(g.map((x) => x.series)).toEqual(['c', 'a', 'b']);
    expect(g[1].items).toEqual([0, 2, 5]);
  });

  it('groups by rating from five stars down to unrated', () => {
    const g = wallGroups(works, 'rating', false, 1);
    expect(g.map((x) => x.rating)).toEqual([5, 3, 1, 0]);
    expect(g[0].items).toEqual([2, 6]);
    expect(g[3].items).toEqual([1, 5]);
  });

  it('shuffles reproducibly by seed', () => {
    const a = shuffled(20, 7), b = shuffled(20, 7), c = shuffled(20, 8);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect([...a].sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it('非法评分归入未评分，不能让作品从布局中消失', () => {
    const bad = [NaN, Infinity, -1, 6].map((rating) => ({ date: '', series: 'a', rating }));
    expect(wallGroups(bad, 'rating', false, 1)).toMatchObject([{ rating: 0, items: [0, 1, 2, 3] }]);
  });
});

describe('wall layout', () => {
  const groups = wallGroups(works, 'time', false, 1);
  const aspect = (i: number) => [0.8, 1.5, 0.5, 1, 0.1, 9, NaN][i];

  it('places every work once, in the shortest column', () => {
    const l = wallLayout(groups, aspect, 1000, 2);
    expect(l.boxes.size).toBe(works.length);
    expect(l.order).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const b of l.boxes.values()) expect(b.w).toBeCloseTo(l.colW);
    const first = [...l.boxes.values()].slice(0, l.cols);
    first.forEach((b, c) => {
      expect(b.col).toBe(c);
      expect(b.y).toBe(WALL_TOP);
    });
  });

  it('clamps very tall and very wide works', () => {
    const l = wallLayout(groups, aspect, 1000, 2);
    expect(l.boxes.get(4)!.h / l.colW).toBeCloseTo(2);
    expect(l.boxes.get(5)!.h / l.colW).toBeCloseTo(0.42);
    expect(l.boxes.get(6)!.h / l.colW).toBeCloseTo(1.25);
  });

  it('adds a header per group when grouped', () => {
    const g = wallGroups(works, 'rating', false, 1);
    const l = wallLayout(g, () => 1, 1000, 2);
    expect(l.heads.length).toBe(g.length);
    expect(l.spans.length).toBe(g.length);
    for (let k = 1; k < l.heads.length; k++) expect(l.heads[k].y).toBeGreaterThan(l.heads[k - 1].y);
    const firstBox = l.boxes.get(g[0].items[0])!;
    expect(firstBox.y).toBeGreaterThan(l.heads[0].y);
  });

  it('keeps an anchor at the same screen position after relayout', () => {
    const big = wallGroups(Array.from({ length: 80 }, () => ({ date: '', series: 'a' })), 'time', false, 1);
    const a = wallLayout(big, (i) => 0.6 + (i % 5) * 0.2, 1000, 2), b = wallLayout(big, (i) => 0.6 + (i % 5) * 0.2, 1000, 6);
    const s0 = a.boxes.get(40)!.y - 300;
    const s = anchorScroll(a.boxes.get(40)!, s0, b.boxes.get(40)!, 1e6);
    const before = a.boxes.get(40)!.y + a.boxes.get(40)!.h / 2 - s0;
    const after = b.boxes.get(40)!.y + b.boxes.get(40)!.h / 2 - s;
    expect(after).toBeCloseTo(before);
    expect(anchorScroll(a.boxes.get(0)!, 0, b.boxes.get(0)!, 1e6)).toBe(0);
  });

  it('finds visible, centered and neighboring works', () => {
    const l = wallLayout(groups, () => 1, 1000, 2);
    expect(visibleItems(l, 0, 300).length).toBeGreaterThan(0);
    expect(visibleItems(l, 1e6, 300)).toEqual([]);
    expect(centerItem(l, 0, 600)).not.toBeNull();
    const top = l.order[0];
    const below = wallNeighbor(l, top, 'ArrowDown');
    expect(below).not.toBeNull();
    expect(l.boxes.get(below!)!.col).toBe(l.boxes.get(top)!.col);
    expect(wallNeighbor(l, top, 'ArrowLeft')).toBeNull();
    expect(l.boxes.get(wallNeighbor(l, top, 'ArrowRight')!)!.col).toBe(1);
    expect(rangeBetween(l, 4, 1)).toEqual([1, 2, 3, 4]);
  });

  it('861 幅的多列视口查询与逐个检查一致，包含跨过上边界的高图和列高相近的图', () => {
    const many = Array.from({ length: 861 }, (_, i) => works[i % works.length]);
    for (const order of ['time', 'timeDesc', 'series', 'rating', 'random'] as const) {
      const g = wallGroups(many, order, order === 'timeDesc', 73);
      const l = wallLayout(g, (i) => [2.8, 0.4, 1.001, 1, 1.002, 0.78][i % 6], 1493, 3);
      expect(l.boxes.size).toBe(many.length);
      const last = l.boxes.get(l.order[l.order.length - 1])!;
      for (const y of [-40, 0, 92, 357, 1000, l.height / 2, last.y, last.y + last.h, l.height]) {
        for (const margin of [0, 540]) {
          const expected = l.order.filter((i) => {
            const b = l.boxes.get(i)!;
            return b.y + b.h >= y - margin && b.y <= y + 900 + margin;
          });
          expect(visibleItems(l, y, 900, margin)).toEqual(expected);
        }
      }
    }
  });
});

describe('scroll and rail', () => {
  it('rubber-bands past the ends', () => {
    expect(rubberScroll(50, 100, 800)).toBe(50);
    const over = rubberScroll(300, 100, 800);
    expect(over).toBeGreaterThan(100);
    expect(over).toBeLessThan(300);
    expect(rubberScroll(-200, 100, 800)).toBeLessThan(0);
    expect(rubberScroll(-200, 100, 800)).toBeGreaterThan(-200);
  });

  it('maps the thumb linearly to the scroll position', () => {
    const g0 = railThumb(800, 900, 5400, 0), g1 = railThumb(800, 900, 5400, 4500);
    expect(g0.size).toBeCloseTo((800 * 900) / 5400);
    expect(g0.top).toBe(0);
    expect(g1.top + g1.size).toBeCloseTo(800);
    for (const s of [0, 500, 1234, 4500]) {
      expect(railScroll(railThumb(800, 900, 5400, s).top, 800, 900, 5400)).toBeCloseTo(s);
    }
    const a = railScroll(100, 800, 900, 5400), b = railScroll(110, 800, 900, 5400), c = railScroll(120, 800, 900, 5400);
    expect(b - a).toBeCloseTo(c - b);
  });

  it('keeps a minimum thumb size and handles short content', () => {
    expect(railThumb(800, 900, 900000, 0).size).toBe(36);
    expect(railThumb(800, 900, 600, 0)).toEqual({ size: 800, top: 0 });
    expect(railScroll(300, 800, 900, 600)).toBe(0);
  });

  it('places marks where the thumb centre shows that content', () => {
    const y = 3000, at = railAt(y, 800, 900, 5400);
    const g = railThumb(800, 900, 5400, y - 450);
    expect(g.top + g.size / 2).toBeCloseTo(at);
  });

  it('labels years and quarters for time order without overlap', () => {
    const many: WallWork[] = [];
    for (let m = 0; m < 24; m++) for (let k = 0; k < 4; k++) many.push({ date: `${2025 + Math.floor(m / 12)}.${String((m % 12) + 1).padStart(2, '0')}.0${k + 1}`, series: 'a' });
    const g = wallGroups(many, 'time', false, 1);
    const l = wallLayout(g, () => 1, 1000, 2);
    const marks = railMarks(l, g, many, 'time', 800, 900);
    expect(marks.filter((m) => m.kind === 'year').map((m) => m.text)).toEqual(['2025', '2026']);
    expect(marks.some((m) => m.kind === 'month')).toBe(true);
    for (let k = 1; k < marks.length; k++) expect(marks[k].at - marks[k - 1].at).toBeGreaterThanOrEqual(24);
  });

  it('covers the whole track with group segments', () => {
    const g = wallGroups(works, 'series', false, 1, ['a', 'b', 'c']);
    const l = wallLayout(g, () => 1, 600, 0);
    const segs = railSegments(l, g, 500, 300);
    expect(segs[0].from).toBe(0);
    expect(segs[segs.length - 1].to).toBe(500);
    for (let k = 1; k < segs.length; k++) expect(segs[k].from).toBeCloseTo(segs[k - 1].to);
    expect(railMarks(l, g, works, 'series', 500, 300).every((m) => m.kind === 'group')).toBe(true);
  });
});

describe('spring timing', () => {
  it('切换排列时最后一帧直接归位，不依赖滚动后再渲染', () => {
    for (const s of [spring.settleStandard, spring.magnify, spring.reducedMotion]) {
      const end = springSettle(s, 0.004);
      expect(springFrame(s, -0.01)).toEqual({ progress: 0, done: false });
      expect(springFrame(s, end / 2)).toEqual({ progress: springAt(s, end / 2), done: false });
      expect(springFrame(s, end)).toEqual({ progress: 1, done: true });
      expect(springFrame(s, end + 1 / 60)).toEqual({ progress: 1, done: true });
    }
  });

  it('starts at 0 and settles at 1', () => {
    for (const s of [spring.settleStandard, spring.magnify, spring.reducedMotion, [100, 40] as const, [100, 20] as const]) {
      expect(springAt(s, 0)).toBe(0);
      expect(springAt(s, springSettle(s))).toBeCloseTo(1, 2);
      expect(springAt(s, 0.02)).toBeGreaterThan(0);
    }
  });

  it('matches the per-frame integration the stage uses', () => {
    const [k, c] = spring.settleStandard;
    let x = 0, v = 0;
    const dt = 1 / 240;
    for (let i = 0; i < 48; i++) {
      v += (-k * (x - 1) - c * v) * dt;
      x += v * dt;
    }
    expect(springAt(spring.settleStandard, 48 * dt)).toBeCloseTo(x, 1);
  });
});

it('matches a full scan of uneven columns including exact viewport edges', () => {
  const items = Array.from({ length: 5000 }, (_, i) => 4999 - i);
  const layout = wallLayout([{ kind: 'all', key: 'all', items }], i => i % 9 / 3, 1260, 3);
  for (const index of [0, 11, 2000, 4999]) {
    const box = layout.boxes.get(index)!;
    for (const top of [box.y, box.y + box.h, box.y + box.h + 1]) {
      const expected = items.filter(i => {
        const b = layout.boxes.get(i)!;
        return b.y + b.h >= top && b.y <= top + 600;
      });
      expect(visibleItems(layout, top + 50, 500, 50)).toEqual(expected);
    }
  }
});
