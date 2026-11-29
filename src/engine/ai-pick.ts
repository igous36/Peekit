// AI 搜图的结果取多少幅（2026-11-29）。纯函数。
//
// 分数（余弦相似度）没有绝对的“够不够像”：同一个词，在不同的作品库里第一名的分数可以差很多。
// 所以按和第一名的差距截：离第一名不超过 gap 的都算“相关”，至少留 MIN 幅（库里只要有），最多 MAX 幅。
// 原型（128 张电影剧照）实测：
// - 文字搜：明确的东西（天鹅、月亮）前几名比后面高出 0.04 以上，宽泛的（海边、人像）一路缓降，0.025 能截出 3–20 幅
// - 以图搜图：同一场景的镜头在 0.85 以上、其余缓降，0.06 截出 10–16 幅
export type AiQueryKind = 'text' | 'image';

const GAP: Record<AiQueryKind, number> = { text: 0.025, image: 0.06 };
export const AI_MIN = 3;
export const AI_MAX = 60;
/** 命令面板里最多列几幅（其余的点“只看这些”在时间轴上看） */
export const AI_LIST = 12;

/** hits 按分数从高到低；返回算“相关”的前几个 */
export function pickRelevant<T extends { score: number }>(hits: readonly T[], kind: AiQueryKind): T[] {
  if (!hits.length) return [];
  const floor = hits[0].score - GAP[kind];
  let n = 0;
  while (n < hits.length && n < AI_MAX && (n < AI_MIN || hits[n].score >= floor)) n++;
  return hits.slice(0, n);
}
