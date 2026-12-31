// Tests for the counter ring palette loader

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PaletteLoader, fallbackPalette } from './palette-loader';
import { orbitStep, ORBIT_DEG, ORBIT_MAX_STEP } from '../view/counter';
import type { Work } from './types';

const work = (id: string, bg: string, thumb?: string): Work =>
  ({ id, title: id, date: '', series: 's', bg, path: thumb ? `${id}.png` : undefined, thumb }) as Work;

describe('主题色加载', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('翻动中每换一幅立刻给主色派生的颜色（快速过渡），不去抓图', () => {
    const calls: [string[], boolean][] = [];
    const p = new PaletteLoader((c, fast) => calls.push([c, fast]));
    const a = work('a', '#C27F4B', 'data:,'), b = work('b', '#4B7FC2', 'data:,');
    p.request(a, true);
    p.request(a, true);
    p.request(b, true);
    expect(calls.length).toBe(2);
    expect(calls[0]).toEqual([fallbackPalette(a), true]);
    expect(calls[1]).toEqual([fallbackPalette(b), true]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('停下后停留一会儿再抓完整的主题色（慢过渡），之后翻回来直接用缓存、不再抓', async () => {
    const calls: [string[], boolean][] = [];
    const p = new PaletteLoader((c, fast) => calls.push([c, fast]));
    const a = work('a', '#C27F4B', 'data:,'), b = work('b', '#4B7FC2', 'data:,');
    p.request(a, true);
    p.request(a, false);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    await vi.waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1][1]).toBe(false);
    p.request(b, true);
    p.request(a, true);
    expect(calls[calls.length - 1][0]).toEqual(calls[1][0]);
    p.request(a, false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('没有缩略图（示例数据、SVG）：停下也不抓', () => {
    const calls: [string[], boolean][] = [];
    const p = new PaletteLoader((c, fast) => calls.push([c, fast]));
    p.request(work('x', '#30A060'), false);
    expect(calls.length).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('外圈跟着翻动转', () => {
  it('每翻一幅转 ORBIT_DEG 度，方向跟着翻动方向；一帧最多转 ORBIT_MAX_STEP 度；第一帧不转', () => {
    expect(orbitStep(NaN, 3)).toBe(0);
    expect(orbitStep(3, 3.5)).toBeCloseTo(ORBIT_DEG / 2);
    expect(orbitStep(3.5, 3)).toBeCloseTo(-ORBIT_DEG / 2);
    expect(orbitStep(0, 5000)).toBe(ORBIT_MAX_STEP);
    expect(orbitStep(5000, 0)).toBe(-ORBIT_MAX_STEP);
  });
});

describe('SVG 也取主题色（2026-11-18）', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('SVG 有“缩略图”（就是矢量原图）：停下后也去取色；取不到（测试环境没有画布）退回主色派生', async () => {
    const calls: [string[], boolean][] = [];
    const p = new PaletteLoader((c, fast) => calls.push([c, fast]));
    const svg = { ...work('v', '#4A5A86', 'data:,'), path: 'v.svg' } as Work;
    p.request(svg, false);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    await vi.waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]).toEqual([fallbackPalette(svg), false]);
  });
});

it('samples a late thumbnail and cancels pending work on an empty selection', () => {
  vi.useFakeTimers();
  try {
    const loader = new PaletteLoader(vi.fn());
    const item = { ...work('a', '#abcd12'), path: 'a.png' };
    loader.request(item);
    item.thumb = 'data:,';
    loader.request(item);
    expect(vi.getTimerCount()).toBe(1);
    loader.request(undefined);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('discards stale pixels while continuing to provide the current palette', async () => {
  vi.useFakeTimers();
  let complete!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { complete = resolve; });
  const px = new Uint8ClampedArray(48 * 48 * 4).fill(255);
  vi.stubGlobal('fetch', vi.fn(() => pending));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close() {} })));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage() {}, getImageData() { return { data: px }; } }; }
  });
  try {
    const onPixels = vi.fn(), onPalette = vi.fn();
    const p = new PaletteLoader(onPalette, onPixels);
    const a = work('old', '#102030', 'old.png'), b = work('new', '#608090', 'new.png');
    p.request(a);
    await vi.advanceTimersByTimeAsync(150);
    p.request(b, true);
    complete({ ok: true, blob: async () => new Blob() } as Response);
    await vi.advanceTimersByTimeAsync(1);
    expect(onPixels).not.toHaveBeenCalled();
    expect(onPalette).toHaveBeenLastCalledWith(fallbackPalette(b), true);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
