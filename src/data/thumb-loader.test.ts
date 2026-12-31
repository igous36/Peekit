// Tests for the thumbnail queue

import { describe, it, expect, vi } from 'vitest';
import { ThumbLoader } from './thumb-loader';
import type { Work } from './types';

const work = (i: number): Work => ({ id: `p${i}`, path: `p${i}`, title: `t${i}`, date: '', series: 's', bg: '#000' });

describe('缩略图队列', () => {
  it('重扫后同路径的新对象不被旧请求跳过，也不继承失败状态', async () => {
    const old = work(0), fresh = work(0);
    const settled: Work[] = [];
    let fail!: (reason: Error) => void;
    const pending = new Promise<never>((_, reject) => { fail = reject; });
    const loader = new ThumbLoader(
      async (w) => w === old ? pending : { url: 'new', color: null },
      (w) => settled.push(w), 2,
    );
    loader.update([old], 0);
    loader.update([fresh], 0);
    expect(loader.busy).toBe(1);
    fail(new Error('旧文件已替换'));
    await vi.waitFor(() => expect(loader.busy).toBe(0));
    expect(old.broken).toBe(true);
    expect(fresh.thumb).toBe('new');
    expect(settled).toEqual([fresh]);
  });

  it('861 幅中优先生成随机视口里的图，队列清空前无需再次触发滚动', async () => {
    const works = Array.from({ length: 861 }, (_, i) => work(i));
    const priority = [860, 54, 231, 789, 332, 8, 127, 116];
    const order: string[] = [];
    const loader = new ThumbLoader(async (w) => {
      order.push(w.id);
      return { url: 'url:' + w.id, color: null };
    }, () => {});
    loader.update(works, 430, priority);
    await vi.waitFor(() => expect(loader.busy).toBe(0));
    expect(order.slice(0, priority.length)).toEqual(priority.map((i) => works[i].id));
    expect(new Set(order).size).toBe(works.length);
    expect(works.every((w) => w.thumb)).toBe(true);
  });

  it('离当前作品越近越先生成，最多同时 3 张，最后全部生成完', async () => {
    const works = Array.from({ length: 10 }, (_, i) => work(i));
    const order: string[] = [];
    let maxInflight = 0;
    let inflight = 0;
    const loader = new ThumbLoader(
      async (w) => {
        order.push(w.id);
        inflight++;
        maxInflight = Math.max(maxInflight, inflight);
        await new Promise((r) => setTimeout(r, 1));
        inflight--;
        return { url: `url:${w.id}`, color: '#123456' };
      },
      () => {},
    );
    loader.update(works, 5);
    expect(order.slice(0, 3).sort()).toEqual(['p4', 'p5', 'p6']);
    await vi.waitFor(() => expect(loader.busy).toBe(0));
    expect(maxInflight).toBeLessThanOrEqual(3);
    expect(works.every((w) => w.thumb === `url:${w.id}` && w.bg === '#123456')).toBe(true);
    expect(order.length).toBe(10);
  });

  it('生成失败的标成读不了，不再重试；示例数据（没有路径）跳过', async () => {
    const works = [work(0), { ...work(1), path: undefined }];
    let calls = 0;
    const settled: string[] = [];
    const loader = new ThumbLoader(
      async () => {
        calls++;
        throw new Error('坏图');
      },
      (w) => settled.push(w.id),
    );
    loader.update(works, 0);
    await new Promise((r) => setTimeout(r, 10));
    loader.update(works, 0);
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(1);
    expect(works[0].broken).toBe(true);
    expect(settled).toEqual(['p0']);
  });

  it('作品很多时只预先生成当前位置附近的；走过去再生成那边的（2026-11-17）', async () => {
    const works = Array.from({ length: 200 }, (_, i) => work(i));
    const done: number[] = [];
    const loader = new ThumbLoader(
      async (w) => {
        done.push(Number(w.id.slice(1)));
        return { url: 'u', color: null };
      },
      () => {},
      3,
      10,
    );
    loader.update(works, 100);
    await vi.waitFor(() => expect(loader.busy).toBe(0));
    expect(done.length).toBe(21);
    expect(done.every((i) => Math.abs(i - 100) <= 10)).toBe(true);
    loader.update(works, 150);
    await vi.waitFor(() => expect(loader.busy).toBe(0));
    expect(done.filter((i) => Math.abs(i - 150) <= 10).length).toBe(21);
    expect(done.length).toBe(42);
  });

  it('指定的优先作品（系列视图这一页）排在最前，哪怕离得很远', async () => {
    const works = Array.from({ length: 1000 }, (_, i) => work(i));
    const order: number[] = [];
    const loader = new ThumbLoader(
      async (w) => {
        order.push(Number(w.id.slice(1)));
        await new Promise((r) => setTimeout(r, 1));
        return { url: 'u', color: null };
      },
      () => {},
      3,
      5,
    );
    loader.update(works, 0, [900, 950]);
    expect(order.slice(0, 2)).toEqual([900, 950]);
  });
});

it('allows a repaired file at the same path after a rescan', async () => {
  let attempts = 0;
  const loader = new ThumbLoader(async () => {
    if (++attempts === 1) throw new Error('offline');
    return { url: 'ready', color: null };
  }, () => {});
  const original = work(1), repaired = work(1);
  loader.update([original], 0);
  await new Promise(resolve => setTimeout(resolve, 0));
  loader.update([repaired], 0);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(original.broken).toBe(true);
  expect(repaired.thumb).toBe('ready');
});
