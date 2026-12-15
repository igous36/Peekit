// Command palette search and scoring

export type SearchKind = 'action' | 'work' | 'series' | 'set' | 'board';

export interface SearchItem {
  kind: SearchKind;
  label: string;
  sub?: string;
  keywords?: string;
  shortcut?: string;
  thumb?: string;
  tag?: string;
  run: () => void;
}

export interface Prepared {
  item: SearchItem;
  label: string;
  rest: string;
  order: number;
}

export function normalize(s: string): string {
  return s.normalize('NFKC').toLowerCase().trim();
}

export function prepare(items: readonly SearchItem[], offset = 0): Prepared[] {
  return items.map((item, i) => ({
    item,
    label: normalize(item.label),
    rest: normalize(`${item.sub ?? ''} ${item.keywords ?? ''}`),
    order: offset + i,
  }));
}

const WORD_BREAK = /[\s\-_.·/\\()[\]「」『』【】,，、:：]/;

export function isSubsequence(q: string, text: string): boolean {
  let j = 0;
  for (let i = 0; i < text.length && j < q.length; i++) if (text[i] === q[j]) j++;
  return j === q.length;
}

export function tokenScore(tok: string, label: string, rest: string): number {
  const at = label.indexOf(tok);
  if (at === 0) return 100;
  if (at > 0) {
    for (let i = at; i >= 0; i = label.indexOf(tok, i + 1)) {
      if (i > 0 && WORD_BREAK.test(label[i - 1])) return 70;
    }
    return 50;
  }
  if (rest.includes(tok)) return 25;
  if (tok.length >= 2 && isSubsequence(tok, label)) return 10;
  return 0;
}

export function score(query: string, p: Prepared): number {
  const q = normalize(query);
  return q ? scoreTokens(q, q.split(/\s+/), p) : 0;
}

function scoreTokens(q: string, toks: readonly string[], p: Prepared): number {
  let total = 0;
  for (const tok of toks) {
    const s = tokenScore(tok, p.label, p.rest);
    if (!s) return 0;
    total += s;
  }
  if (p.label === q) total += 60;
  return total;
}

export function search(query: string, items: readonly Prepared[], limit = 50): SearchItem[] {
  const q = normalize(query);
  if (!q) return [];
  const toks = q.split(/\s+/);
  const hits: { p: Prepared; s: number }[] = [];
  for (const p of items) {
    const s = scoreTokens(q, toks, p);
    if (s > 0) hits.push({ p, s });
  }
  hits.sort((a, b) => b.s - a.s || a.p.label.length - b.p.label.length || a.p.order - b.p.order);
  return hits.slice(0, limit).map((h) => h.p.item);
}
