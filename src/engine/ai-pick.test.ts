// Tests for AI search result cutoff

import { describe, it, expect } from 'vitest';
import { AI_MAX, AI_MIN, pickRelevant } from './ai-pick';

const hits = (scores: number[]) => scores.map((score, i) => ({ id: `w${i}`, score }));

describe('AI 搜图取多少幅', () => {
  it('明确的东西：前几名高出一截，只留它们（原型里搜“天鹅”的分数）', () => {
    const r = pickRelevant(hits([0.121, 0.114, 0.11, 0.069, 0.06, 0.059]), 'text');
    expect(r.map((h) => h.id)).toEqual(['w0', 'w1', 'w2']);
  });

  it('宽泛的词：缓慢下降，离第一名 0.025 以内的都算', () => {
    const r = pickRelevant(hits([0.098, 0.086, 0.083, 0.078, 0.078, 0.077, 0.077, 0.074, 0.072, 0.07]), 'text');
    expect(r).toHaveLength(8);
  });

  it('至少留 3 幅、最多 60 幅；空的返回空', () => {
    expect(pickRelevant(hits([0.2, 0.05, 0.04, 0.03]), 'text')).toHaveLength(AI_MIN);
    expect(pickRelevant(hits([0.2]), 'text')).toHaveLength(1);
    expect(pickRelevant(hits(Array.from({ length: 100 }, () => 0.5)), 'image')).toHaveLength(AI_MAX);
    expect(pickRelevant([], 'image')).toEqual([]);
  });

  it('以图搜图的差距更宽（原型里找相似的分数）', () => {
    const scores = [0.9, 0.881, 0.872, 0.859, 0.851, 0.847, 0.845, 0.845, 0.829, 0.826, 0.818, 0.805];
    expect(pickRelevant(hits(scores), 'image')).toHaveLength(8);
    expect(pickRelevant(hits(scores), 'text')).toHaveLength(3);
  });
});
