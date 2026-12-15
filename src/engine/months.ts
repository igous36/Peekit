// Timeline months and labels

import type { Lang } from '../i18n';

export const monthKey = (date: string): string => (/^\d{4}\.\d{2}/.test(date) ? date.slice(0, 7) : '');

export function monthJump(dates: readonly string[], cur: number, dir: 1 | -1): number {
  const n = dates.length;
  if (n === 0) return 0;
  const c = Math.max(0, Math.min(n - 1, cur));
  const key = monthKey(dates[c]);
  if (dir > 0) {
    for (let i = c + 1; i < n; i++) if (monthKey(dates[i]) !== key) return i;
    return n - 1;
  }
  let start = c;
  while (start > 0 && monthKey(dates[start - 1]) === key) start--;
  if (start < c || start === 0) return start;
  let j = start - 1;
  const prevKey = monthKey(dates[j]);
  while (j > 0 && monthKey(dates[j - 1]) === prevKey) j--;
  return j;
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const monthFormats = new Map<Lang, Intl.DateTimeFormat>();

export function monthLabel(month: number, lang: Lang): string {
  if (lang === 'zh') return `${month}月`;
  if (lang === 'en') return EN_MONTHS[month - 1] ?? String(month);
  let f = monthFormats.get(lang);
  if (!f) {
    f = new Intl.DateTimeFormat(lang, { month: 'short', timeZone: 'UTC' });
    monthFormats.set(lang, f);
  }
  return f.format(new Date(Date.UTC(2000, month - 1, 1)));
}

export interface TimelineLabel {
  index: number;
  kind: 'year' | 'month';
  text: string;
}

export function timelineLabels(dates: readonly string[], lang: Lang): TimelineLabel[] {
  const out: TimelineLabel[] = [];
  let lastYear = '';
  let lastMonth = '';
  dates.forEach((d, i) => {
    const mk = monthKey(d);
    if (!mk) return;
    const year = mk.slice(0, 4);
    if (year !== lastYear) out.push({ index: i, kind: 'year', text: year });
    else if (mk !== lastMonth) out.push({ index: i, kind: 'month', text: monthLabel(Number(mk.slice(5, 7)), lang) });
    lastYear = year;
    lastMonth = mk;
  });
  return out;
}

export function placeLabels(
  labels: readonly TimelineLabel[],
  xs: readonly number[],
  minGap = 34,
  total = labels.length ? labels[labels.length - 1].index + 1 : 0,
): boolean[] {
  const span = labels.map((l, i) => {
    let j = i + 1;
    if (l.kind === 'year') while (j < labels.length && labels[j].kind !== 'year') j++;
    return (j < labels.length ? labels[j].index : total) - l.index;
  });
  const order = labels
    .map((_, i) => i)
    .sort((a, b) => {
      const ka = labels[a].kind === 'year' ? 0 : 1, kb = labels[b].kind === 'year' ? 0 : 1;
      return ka - kb || span[b] - span[a] || a - b;
    });
  const show = labels.map(() => false);
  const placed: number[] = [];
  for (const i of order) {
    if (placed.every((x) => Math.abs(x - xs[i]) >= minGap)) {
      show[i] = true;
      placed.push(xs[i]);
    }
  }
  return show;
}
