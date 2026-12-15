// Decides how many AI search results to keep

export type AiQueryKind = 'text' | 'image';

const GAP: Record<AiQueryKind, number> = { text: 0.025, image: 0.06 };
export const AI_MIN = 3;
export const AI_MAX = 60;
export const AI_LIST = 12;

export function pickRelevant<T extends { score: number }>(hits: readonly T[], kind: AiQueryKind): T[] {
  if (!hits.length) return [];
  const floor = hits[0].score - GAP[kind];
  let n = 0;
  while (n < hits.length && n < AI_MAX && (n < AI_MIN || hits[n].score >= floor)) n++;
  return hits.slice(0, n);
}
