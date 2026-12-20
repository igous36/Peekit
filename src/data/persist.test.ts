import { expect, it, vi } from 'vitest';
import { openLibrary } from './persist';

function mockStore(sets: unknown) {
  return {
    load: vi.fn(async () => ({ sets, boards: null, legacy: null })),
    save: vi.fn(), saveBoards: vi.fn(), flush: vi.fn(),
  };
}

it('preserves unknown library versions and failed reads', async () => {
  const store = mockStore({ version: 999 });
  await expect(openLibrary(store)).rejects.toThrow();
  store.load.mockRejectedValueOnce(new Error('busy'));
  await expect(openLibrary(store)).rejects.toThrow('busy');
  expect(store.save).not.toHaveBeenCalled();
});

it('only initializes a missing library once', async () => {
  const store = mockStore(null);
  const { sets } = await openLibrary(store);
  expect(store.save).toHaveBeenCalledWith(sets);
  const existing = mockStore(sets);
  expect((await openLibrary(existing)).sets).toEqual(sets);
  expect(existing.save).not.toHaveBeenCalled();
});
