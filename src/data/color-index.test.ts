import { expect, it, vi } from 'vitest';
import { ColorIndex } from './color-index';
import type { Work } from './types';

const work = (): Work => ({ id: 'same', path: 'same.png', title: 'same', date: '', series: 's', bg: '#000000' });
const swatches = [{ hex: '#bf8040', share: 1 }];
const subjectSwatches = [{ hex: '#402080', share: 1 }];

it('retries a repaired work at the same path while preserving subject colors', async () => {
  const original = work(), replacement = work();
  const analyze = vi.fn(async (w: Work) => w === original ? null : { swatches, subjectSwatches });
  const index = new ColorIndex(analyze);
  await index.fill([original], vi.fn());
  expect(index.missing([original])).toEqual([]);
  expect(index.missing([replacement])).toEqual([replacement]);
  await index.fill([replacement], vi.fn());
  expect(replacement.swatches).toEqual(swatches);
  expect(replacement.subjectSwatches).toEqual(subjectSwatches);
  expect(index.missing([replacement])).toEqual([]);
});

it('backfills subject colors even if the old overall palette exists', async () => {
  const item = { ...work(), swatches };
  const index = new ColorIndex(async () => ({ swatches, subjectSwatches }));
  expect(index.missing([item])).toEqual([item]);
  await index.fill([item], vi.fn());
  expect(index.missing([item])).toEqual([]);
});
