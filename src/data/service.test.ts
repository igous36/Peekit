import { expect, it, vi } from 'vitest';
import { LibraryService } from './service';
import { loadSets } from './sets';
import { scanSources } from './tauri-io';

vi.mock('./tauri-io', () => ({ scanSources: vi.fn() }));
const source = { path: 'file.png', kind: 'file' } as const;

it('preserves the active set, sources and removals after an import failure', async () => {
  const service = new LibraryService(loadSets(null, null), null, true);
  const current = service.current;
  const target = service.createSet('target');
  target.library.works[source.path] = { removed: true };
  vi.mocked(scanSources).mockRejectedValueOnce(new Error('offline'));
  await expect(service.import([source], target.id)).rejects.toThrow('offline');
  expect(service.current).toBe(current);
  expect(target.library.sources).toEqual([]);
  expect(target.library.works[source.path].removed).toBe(true);
  await expect(service.import([source], 'unknown')).rejects.toThrow();
});

it('ignores superseded scans before they can mutate the saved library', async () => {
  const service = new LibraryService(loadSets(null, null), null, true);
  const target = service.createSet('target');
  vi.mocked(scanSources).mockResolvedValue({ items: [], missing: [] });
  const old = service.import([source], target.id);
  await service.rescan();
  await expect(old).rejects.toThrow('superseded');
  expect(target.library.sources).toEqual([]);
  await service.import([source], target.id);
  expect(service.current).toBe(target);
  expect(target.library.sources).toEqual([source]);
});
