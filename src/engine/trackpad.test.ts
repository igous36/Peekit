// Tests for trackpad wheel gestures

import { describe, it, expect } from 'vitest';
import {
  PAD_FLIP_PX, PAD_GAP_MS, PAD_LAUNCH_MAX, PAD_LAUNCH_MIN, padLaunch, PAD_LEVEL_PX, PadGesture, padCommit, padFollow, padSnap, WheelSense, type WheelLike,
  PINCH_SCALE,
} from './trackpad';
import fixture from './fixtures/trackpad-windows.json';

const ev = (o: Partial<WheelLike>): WheelLike => ({ deltaMode: 0, deltaX: 0, deltaY: 0, ctrlKey: false, ...o });

describe('分辨鼠标滚轮和触摸板', () => {
  it('滚轮一格是鼠标，零碎的小位移是触摸板，按住 Ctrl 的小位移是捏合', () => {
    const s = new WheelSense();
    expect(s.kind(ev({ deltaY: 100, wheelDeltaY: -120 }), 0)).toBe('mouse');
    expect(s.kind(ev({ deltaY: 4, wheelDeltaY: -5 }), 1000)).toBe('pad');
    expect(s.kind(ev({ deltaY: -3, ctrlKey: true, wheelDeltaY: 4 }), 2000)).toBe('pinch');
    expect(s.kind(ev({ deltaY: 100, ctrlKey: true, wheelDeltaY: -120 }), 3000)).toBe('mouse');
  });

  it('触摸板手势中途偶然凑出 120 的整数倍，仍算触摸板', () => {
    const s = new WheelSense();
    expect(s.kind(ev({ deltaY: 30, wheelDeltaY: -36 }), 0)).toBe('pad');
    expect(s.kind(ev({ deltaY: 100, wheelDeltaY: -120 }), 16)).toBe('pad');
    expect(s.kind(ev({ deltaY: 100, wheelDeltaY: -120 }), 16 + PAD_GAP_MS + 1)).toBe('mouse');
  });

  it('带横向分量的事件不当作竖向滚轮格；横向滚轮格按 wheelDeltaX 认', () => {
    const s = new WheelSense();
    expect(s.kind(ev({ deltaX: 2, deltaY: 100, wheelDeltaY: -120 }), 0)).toBe('pad');
    const t = new WheelSense();
    expect(t.kind(ev({ deltaX: 100, wheelDeltaX: -120 }), 0)).toBe('mouse');
  });
});

describe('触摸板手势', () => {
  it('停顿超过间隔才算新手势，方向在手势开头锁定', () => {
    const g = new PadGesture();
    expect(g.feed(8, 1, 0, false)).toBe(true);
    expect(g.axis).toBe('x');
    expect(g.feed(0, 30, 10, false)).toBe(false);
    expect(g.axis).toBe('x');
    expect(g.feed(0, 30, 10 + PAD_GAP_MS + 1, false)).toBe(true);
    expect(g.axis).toBe('y');
  });

  it('一次竖向手势（含惯性）最多切换一个层级', () => {
    const g = new PadGesture();
    let fired = 0;
    for (let i = 0; i < 60; i++) {
      g.feed(0, 12 * Math.pow(0.93, i), i * 16, false);
      if (g.level()) fired++;
    }
    expect(fired).toBe(1);
    g.feed(0, -PAD_LEVEL_PX, 60 * 16 + PAD_GAP_MS + 1, false);
    expect(g.level()).toBe('in');
  });

  it('横滑够距离立刻翻页，不用等惯性结束', () => {
    const g = new PadGesture();
    let t = 0, at = -1;
    for (let i = 0; i < 20 && at < 0; i++, t += 16) {
      g.feed(40, 0, t, false);
      if (g.flip()) at = i;
    }
    expect(at * 40).toBeLessThan(PAD_FLIP_PX + 40);
  });

  it('翻页后手指继续加速滑动不会再翻一张', () => {
    const g = new PadGesture();
    let t = 0;
    for (let i = 0; i < 3; i++, t += 16) g.feed(60, 0, t, false);
    expect(g.flip()).toBe(1);
    for (let i = 0; i < 10; i++, t += 16) expect(g.feed(60 + i * 20, 0, t, false)).toBe(false);
  });

  it('松手后的惯性里反方向滑动立刻算新手势', () => {
    const g = new PadGesture();
    let t = 0;
    for (let i = 0; i < 3; i++, t += 16) g.feed(60, 0, t, false);
    expect(g.flip()).toBe(1);
    expect(g.lift(t)).toBe(true);
    for (let i = 0; i < 4; i++) g.feed(50, 0, (t += 16), false);
    expect(g.feed(-5, 0, (t += 16), false)).toBe(true);
    expect(g.repush).toBe(true);
  });

  it('松手时没滑够距离就不翻页', () => {
    const g = new PadGesture();
    g.feed(-20, 0, 0, false);
    g.feed(-30, 0, 16, false);
    expect(g.flip()).toBeNull();
    g.lift(30);
    expect(g.settle()).toBeNull();
    expect(g.done).toBe(true);
  });

  it('捏合和两指滑动互不混在一个手势里', () => {
    const g = new PadGesture();
    g.feed(0, 10, 0, false);
    expect(g.feed(0, -10, 10, true)).toBe(true);
    expect(g.pinch).toBe(true);
  });
});

describe('两指横滑翻照片', () => {
  it('单张视图里跟手移动，但不超出起点前后一张', () => {
    const f = { p0: 3, start: 3, free: false };
    expect(padFollow(f, 5000, 8, 0, 10)).toBe(4);
    expect(padFollow(f, -5000, 8, 0, 10)).toBe(2);
    const near = padFollow(f, 20, 8, 0, 10);
    expect(near).toBeGreaterThan(3);
    expect(near).toBeLessThan(3.2);
  });

  it('翻页时到头了提示一下；没翻页就回到原来那张', () => {
    expect(padCommit({ p0: 3, start: 3, free: false }, 1, 10)).toEqual({ to: 4, bump: false });
    expect(padCommit({ p0: 9, start: 9, free: false }, 1, 10)).toEqual({ to: 9, bump: true });
    expect(padSnap({ p0: 3, start: 3, free: false }, 3.15, 10)).toBe(3);
  });

  it('翻页起步速度跟着滑动速度走，有上下限', () => {
    expect(padLaunch(0.05, 1)).toBe(PAD_LAUNCH_MIN);
    expect(padLaunch(10, -1)).toBe(-PAD_LAUNCH_MAX);
    const mid = padLaunch(0.6, 1);
    expect(mid).toBeGreaterThan(PAD_LAUNCH_MIN);
    expect(mid).toBeLessThan(PAD_LAUNCH_MAX);
  });

  it('系列视图里可以一次划过好几张，停手吸附到最近的一张', () => {
    const f = { p0: 3, start: 3, free: true };
    expect(padFollow(f, 2000, 8, 1, 20)).toBeGreaterThan(5);
    expect(padSnap(f, 6.4, 20)).toBe(6);
  });
});

describe('回放真实的 Windows 触摸板录制（2026-12-17）', () => {
  type Row = [number, number, number, number, number, number, number];
  const segs = (fixture as unknown as { segs: { label: string; events: Row[] }[] }).segs;
  const replay = (label: string) => {
    const g = new PadGesture(), w = new WheelSense();
    const flips: number[] = [], levels: string[] = [];
    let mouse = 0;
    for (const [t, dx, dy, mode, wdx, wdy, ctrl] of segs.find((s) => s.label === label)!.events) {
      const src = w.kind({ deltaMode: mode, deltaX: dx, deltaY: dy, ctrlKey: !!ctrl, wheelDeltaX: wdx, wheelDeltaY: wdy }, t);
      if (src === 'mouse') {
        mouse++;
        continue;
      }
      const pinch = src === 'pinch';
      if (!pinch && dx === 0 && dy === 0) {
        if (g.lift(t)) {
          const d = g.axis === 'x' ? g.settle() : (g.settle(), null);
          if (d) flips.push(d);
        }
        continue;
      }
      g.feed(dx, pinch ? dy * PINCH_SCALE : dy, t, pinch);
      const d = g.flip();
      if (d) flips.push(d);
      const l = g.level();
      if (l) levels.push(l);
    }
    return { flips, levels, mouse };
  };

  it('横滑三次，每次正好翻一张，惯性不会再翻', () => {
    expect(replay('横滑一下')).toEqual({ flips: [-1, 1, -1], levels: [], mouse: 0 });
  });

  it('快速连滑四下，在惯性里接着滑也是每下一张', () => {
    expect(replay('快速连滑').flips).toEqual([-1, -1, -1, -1]);
  });

  it('上下各滑两次，每次只切一个层级', () => {
    expect(replay('上下滑').levels).toEqual(['out', 'out', 'in', 'in']);
  });

  it('捏合被认成捏合而不是鼠标滚轮，一次只切一级；捏合时手指的小位移不翻页', () => {
    expect(replay('捏合')).toEqual({ flips: [], levels: ['out'], mouse: 0 });
  });

  it('来回连续横滑八次，翻八张', () => {
    expect(replay('别扭的操作').flips).toEqual([-1, -1, -1, 1, 1, 1, -1, 1]);
  });
});
