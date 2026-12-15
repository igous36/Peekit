// Tests for pinned reference window view math

import { describe, expect, it } from 'vitest';
import { aspectWindow, fitView, panView, rotVec, screenToContent, zoomView, type View } from './ref-view';

const base: View = { x: 50, y: 40, z: 2, rot: 0, fx: 1, fy: 1 };

describe('参考小窗视图', () => {
  it('四个方向旋转后再转回来不变', () => {
    for (let q = 0; q < 4; q++) {
      const v = rotVec(rotVec({ x: 3, y: -7 }, q), -q);
      expect(v.x).toBeCloseTo(3);
      expect(v.y).toBeCloseTo(-7);
    }
  });

  it('缩放时鼠标下的内容点不动（含旋转和翻转）', () => {
    for (const rot of [0, 1, 2, 3]) {
      for (const fx of [1, -1]) {
        const v: View = { ...base, rot, fx, fy: -fx };
        const before = screenToContent(v, 30, 70, 200, 160);
        const after = screenToContent(zoomView(v, 5, 30, 70, 200, 160), 30, 70, 200, 160);
        expect(after.x).toBeCloseTo(before.x);
        expect(after.y).toBeCloseTo(before.y);
      }
    }
  });

  it('拖动时内容跟着鼠标走', () => {
    for (const rot of [0, 1, 2, 3]) {
      const v: View = { ...base, rot, fx: -1 };
      const grab = screenToContent(v, 80, 60, 200, 160);
      const moved = screenToContent(panView(v, 25, -10), 105, 50, 200, 160);
      expect(moved.x).toBeCloseTo(grab.x);
      expect(moved.y).toBeCloseTo(grab.y);
    }
  });

  it('适应窗口：横放时宽高互换', () => {
    const b = { x: 0, y: 0, w: 400, h: 200 };
    expect(fitView({ ...base, rot: 0 }, b, 200, 200, 0, 64).z).toBeCloseTo(0.5);
    expect(fitView({ ...base, rot: 1 }, b, 200, 200, 0, 64).z).toBeCloseTo(0.5);
    expect(fitView({ ...base, rot: 1 }, b, 100, 400, 0, 64).z).toBeCloseTo(0.5);
    const f = fitView(base, b, 200, 200, 0, 64);
    expect([f.x, f.y]).toEqual([200, 100]);
  });

  it('窗口贴合画面：面积大致不变，比例等于画面', () => {
    const s = aspectWindow(400, 300, 2);
    expect(s.w / s.h).toBeCloseTo(2, 1);
    expect(s.w * s.h).toBeGreaterThan(115000);
    const tiny = aspectWindow(100, 100, 0.1);
    expect(tiny.w).toBeGreaterThanOrEqual(160);
    expect(tiny.h).toBeGreaterThanOrEqual(120);
  });
});
