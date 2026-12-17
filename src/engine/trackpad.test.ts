// Tests for trackpad wheel gestures

import { describe, it, expect } from 'vitest';
import {
  PAD_FLIP_PX, PAD_GAP_MS, PAD_HOLD_MS, PAD_LEVEL_PX, PAD_X_GAIN, PAD_Y_GAIN, PINCH_SCALE, PadGesture, padRelease, WheelSense, type WheelLike,
} from './trackpad';
import { dragLevel, dragPosition, fsPull, FS_PULL_ENTER, magDragSpan, pushSample, releaseLevel, stageUnit, type CameraLevel, type Sample } from './gesture';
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
  it('手指停在板上不算松手，停得够久才算新手势；方向在手势开头锁定', () => {
    const g = new PadGesture();
    expect(g.feed(8, 1, 0, false)).toBe(true);
    expect(g.axis).toBe('x');
    expect(g.feed(0, 30, PAD_GAP_MS + 50, false)).toBe(false);
    expect(g.axis).toBe('x');
    expect(g.feed(0, 30, PAD_GAP_MS + 51 + PAD_HOLD_MS, false)).toBe(true);
    expect(g.axis).toBe('y');
  });

  it('松手后间隔缩短，惯性里反方向滑动立刻算新手势', () => {
    const g = new PadGesture();
    let t = 0;
    for (let i = 0; i < 3; i++, t += 16) g.feed(60, 0, t, false);
    expect(g.gap).toBe(PAD_HOLD_MS);
    expect(g.lift(t)).toBe(true);
    expect(g.gap).toBe(PAD_GAP_MS);
    for (let i = 0; i < 4; i++) expect(g.feed(50, 0, (t += 16), false)).toBe(false);
    expect(g.feed(-5, 0, (t += 16), false)).toBe(true);
    expect(g.lifted).toBe(false);
  });

  it('松手后的惯性不切层级', () => {
    const g = new PadGesture();
    g.feed(0, 20, 0, false);
    g.lift(16);
    for (let i = 2; i < 12; i++) g.feed(0, 20, i * 16, false);
    expect(Math.abs(g.ay)).toBeGreaterThan(PAD_LEVEL_PX);
    expect(g.level()).toBeNull();
  });

  it('捏合和两指滑动互不混在一个手势里', () => {
    const g = new PadGesture();
    g.feed(0, 10, 0, false);
    expect(g.feed(0, -10, 10, true)).toBe(true);
    expect(g.pinch).toBe(true);
  });
});

describe('松手落点', () => {
  const still = (p: number): Sample[] => [{ t: 0, p, z: 0 }, { t: 100, p, z: 0 }];
  const flick = (p: number, v: number): Sample[] => [{ t: 0, p: p - v / 10, z: 0 }, { t: 100, p, z: 0 }];

  it('停住再松手落在最近的一张，可以一次拖过好几张', () => {
    expect(padRelease(still(6.4), 6.4, 20, 900, 3, false)).toBe(6);
    expect(padRelease(still(3.3), 3.3, 20, PAD_FLIP_PX, 3, false)).toBe(3);
  });

  it('滑动中松手顺着方向到下一张，再快也不多滑', () => {
    for (const v of [2, 10, 60]) {
      expect(padRelease(flick(3.3, v), 3.3, 20, 400, 3, false)).toBe(4);
      expect(padRelease(flick(2.7, -v), 2.7, 20, -400, 3, false)).toBe(2);
      expect(padRelease(flick(5.4, v), 5.4, 20, 900, 3, false)).toBe(6);
    }
  });

  it('上一下还没到位就接着滑，也至少再往前一张', () => {
    expect(padRelease(flick(3.4, 5), 3.4, 20, 300, 5, false)).toBe(6);
  });

  it('滑动距离太短不翻页', () => {
    expect(padRelease(flick(3.2, 5), 3.2, 20, PAD_FLIP_PX - 1, 3, false)).toBe(3);
  });

  it('放大时一次最多翻一张，到头不越界', () => {
    expect(padRelease(still(6.4), 6.4, 20, 900, 3, true)).toBe(4);
    expect(padRelease(flick(9.2, 5), 9.2, 10, 900, 9, false)).toBe(9);
  });
});

describe('回放真实的 Windows 触摸板录制（2026-12-17）', () => {
  type Row = [number, number, number, number, number, number, number];
  const segs = (fixture as unknown as { segs: { label: string; events: Row[] }[] }).segs;
  const VW = 1600, VH = 900, N = 200;
  const merged = (events: Row[], every: number): Row[] => {
    const out: Row[] = [];
    let held: Row | null = null;
    events.forEach((e, i) => {
      if (e[1] === 0 && e[2] === 0) {
        if (held) out.push(held);
        held = null;
        out.push(e);
        return;
      }
      const c: Row = held ? [e[0], e[1] + held[1], e[2] + held[2], e[3], e[4] + held[4], e[5] + held[5], e[6]] : e;
      held = every && i % every === 0 ? c : null;
      if (!held) out.push(c);
    });
    if (held) out.push(held);
    return out;
  };
  const replay = (label: string, mag = false, scale = 1, drop = 0) => {
    const g = new PadGesture(), w = new WheelSense();
    const u = stageUnit(VW, VH);
    const moves: number[] = [], levels: string[] = [];
    let mouse = 0, base = 100, level: CameraLevel = 0, pinches = 0;
    let d: { axis: 'x' | 'y'; samples: Sample[]; p: number; z: number; pull: number; ax: number } | null = null;
    const release = (t: number) => {
      if (!d) return;
      pushSample(d.samples, { t, p: d.p, z: d.z });
      if (d.axis === 'x') {
        const to = padRelease(d.samples, d.p, N, d.ax, base, mag);
        moves.push(to - base);
        base = to;
      } else if (level === -1 && d.pull >= FS_PULL_ENTER) {
        levels.push('fs');
      } else {
        level = releaseLevel(d.samples, d.z, level);
        levels.push(String(level));
      }
      d = null;
    };
    for (const [t, dx0, dy0, mode, wdx, wdy, ctrl] of merged(segs.find((s) => s.label === label)!.events, drop)) {
      const src = w.kind({ deltaMode: mode, deltaX: dx0, deltaY: dy0, ctrlKey: !!ctrl, wheelDeltaX: wdx, wheelDeltaY: wdy }, t);
      if (src === 'mouse') {
        mouse++;
        continue;
      }
      const pinch = src === 'pinch';
      if (!pinch && dx0 === 0 && dy0 === 0) {
        if (g.lift(t)) release(t);
        continue;
      }
      if (g.feed(dx0 * scale, dy0 * (pinch ? PINCH_SCALE : scale), t, pinch)) release(t);
      if (pinch) {
        if (g.level()) pinches++;
        continue;
      }
      if (g.lifted || !g.axis) continue;
      d ??= { axis: g.axis, samples: [{ t, p: base, z: level }], p: base, z: level, pull: 0, ax: 0 };
      d.ax = g.ax;
      if (d.axis === 'x') {
        d.p = dragPosition(base, -g.ax * PAD_X_GAIN, u, 0, N, mag ? magDragSpan(u, VW) : undefined);
      } else {
        d.z = dragLevel(level, -g.ay * PAD_Y_GAIN, VH);
        d.pull = fsPull(level, -g.ay * PAD_Y_GAIN, VH);
      }
      pushSample(d.samples, { t, p: d.p, z: d.z });
    }
    return { moves, levels, mouse, pinches };
  };

  it('轻滑翻一张，用力滑翻好几张，惯性不会再翻', () => {
    expect(replay('横滑一下', false, 0.25).moves).toEqual([-1, 1, -1]);
    const { moves, mouse } = replay('横滑一下');
    expect(mouse).toBe(0);
    expect(moves.map(Math.sign)).toEqual([-1, 1, -1]);
    for (const v of moves) expect(Math.abs(v)).toBeGreaterThanOrEqual(2);
    for (const v of moves) expect(Math.abs(v)).toBeLessThanOrEqual(4);
  });

  it('惯性里接着滑也算新的一下；放大时每下一张', () => {
    expect(replay('快速连滑').moves).toHaveLength(4);
    expect(replay('快速连滑', true).moves).toEqual([-1, -1, -1, -1]);
    expect(replay('别扭的操作').moves.map(Math.sign)).toEqual([-1, -1, -1, 1, 1, 1, -1, 1]);
  });

  it('卡顿掉帧时两条事件并成一条，惯性不会被当成又滑了一下', () => {
    for (const label of ['横滑一下', '快速连滑', '别扭的操作', '上下滑']) {
      const clean = replay(label);
      for (const drop of [3, 5, 7, 11]) {
        const r = replay(label, false, 1, drop);
        expect(r.moves.map(Math.sign)).toEqual(clean.moves.map(Math.sign));
        expect(r.levels).toEqual(clean.levels);
        for (const v of r.moves) expect(Math.abs(v)).toBeLessThanOrEqual(3);
      }
    }
  });

  it('竖滑每下只走一级，放大后再滑一下进全屏', () => {
    expect(replay('上下滑').levels).toEqual(['-1', 'fs', '0', '1']);
  });

  it('捏合一次只切一级，手指的小位移不翻页', () => {
    const r = replay('捏合');
    expect(r.moves.every((v) => v === 0)).toBe(true);
    expect(r).toMatchObject({ levels: [], mouse: 0, pinches: 1 });
  });
});
