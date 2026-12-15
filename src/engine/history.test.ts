// Tests for undo and redo

import { describe, it, expect } from 'vitest';
import { SnapshotHistory } from './history';

describe('撤销 / 重做', () => {
  it('撤销回到上一步，重做再回来；有新改动后不能重做', () => {
    const h = new SnapshotHistory<number[]>([]);
    expect(h.canUndo).toBe(false);
    h.commit([1]);
    h.commit([1, 2]);
    expect(h.undo()).toEqual([1]);
    expect(h.undo()).toEqual([]);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toEqual([1]);
    expect(h.canRedo).toBe(true);
    h.commit([1, 3]);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toEqual([1]);
  });

  it('内容没变不记；返回的是新对象，改它不影响历史', () => {
    const h = new SnapshotHistory<{ x: number }[]>([{ x: 1 }]);
    expect(h.commit([{ x: 1 }])).toBe(false);
    expect(h.canUndo).toBe(false);
    h.commit([{ x: 2 }]);
    const s = h.undo()!;
    s[0].x = 99;
    expect(h.redo()).toEqual([{ x: 2 }]);
    expect(h.undo()).toEqual([{ x: 1 }]);
  });

  it('最多记 max 步，reset 清空', () => {
    const h = new SnapshotHistory<number>(0, 3);
    for (let i = 1; i <= 5; i++) h.commit(i);
    expect(h.undo()).toBe(4);
    expect(h.undo()).toBe(3);
    expect(h.undo()).toBe(2);
    expect(h.undo()).toBeNull();
    h.reset(10);
    expect(h.canUndo || h.canRedo).toBe(false);
  });
});
