import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryService } from './service';
import { loadSets } from './sets';
import { scanSources, type ScanResult } from './tauri-io';

vi.mock('./tauri-io', () => ({ scanSources: vi.fn() }));

const file = { path: 'test.png', kind: 'file' } as const;
const scan: ScanResult = {
  items: [{
    path: file.path, fileName: file.path, title: 'test', folder: null, folderName: null, date: null,
    ts: 1, mtime: 1, size: 100, width: 200, height: 300,
  }],
  missing: [],
};

describe('跨预览集导入', () => {
  beforeEach(() => { vi.mocked(scanSources).mockReset(); });

  it('等待扫描时，界面触发的自动保存仍写入原集，扫描成功后才可切换', async () => {
    const service = new LibraryService(loadSets(null, null), null, true);
    const old = service.current;
    const target = service.createSet();
    vi.mocked(scanSources).mockResolvedValueOnce(scan);
    const importing = service.import([file], target.id);
    service.save({ works: [], series: [{ id: 'old', name: '旧系列', color: '#000' }] });
    expect(old.library.series[0]?.id).toBe('old');
    expect((await importing)?.added).toEqual([file.path]);
    expect(service.current).toBe(old);
    expect(target.library.series.some((s) => s.id === 'old')).toBe(false);
    expect(service.switchTo(target.id)).toBe(true);
    expect(service.saved.sources).toEqual([file]);
  });

  it('扫描失败不切换预览集、不添加来源，也不撤销之前的移除', async () => {
    const service = new LibraryService(loadSets(null, null), null, true);
    const old = service.current;
    const target = service.createSet();
    target.library.works[file.path] = { removed: true };
    vi.mocked(scanSources).mockRejectedValueOnce(new Error('扫描失败'));
    await expect(service.import([file], target.id)).rejects.toThrow('扫描失败');
    expect(service.current).toBe(old);
    expect(target.library.sources).toEqual([]);
    expect(target.library.works[file.path].removed).toBe(true);
  });

  it('扫描期间切到其他集并删除目标集，旧结果不替换当前集', async () => {
    const service = new LibraryService(loadSets(null, null), null, true);
    const target = service.createSet();
    const other = service.createSet();
    vi.mocked(scanSources).mockResolvedValueOnce(scan);
    const importing = service.import([file], target.id);
    service.switchTo(other.id);
    service.deleteSet(target.id);
    expect(await importing).toBeNull();
    expect(service.current).toBe(other);
    expect(service.saved.sources).toEqual([]);
  });

  it('一次导入 861 个扫描条目，包含重新加入的作品，统计与实际列表一致', async () => {
    const service = new LibraryService(loadSets(null, null), null, true);
    const folder = 'D:/Art';
    const items = Array.from({ length: 861 }, (_, i) => ({
      ...scan.items[0], path: folder + '/' + i + '.png', folder, folderName: 'Art',
    }));
    service.saved.works[items[0].path] = { removed: true, rating: 4 };
    vi.mocked(scanSources).mockResolvedValueOnce({ items, missing: [] });
    const r = await service.import([{ kind: 'folder', path: folder }], service.current.id);
    expect(r?.lib.works).toHaveLength(items.length);
    expect(service.current.count).toBe(items.length);
    expect(new Set(r?.added).size).toBe(items.length);
    expect(r?.lib.works.find((w) => w.id === items[0].path)?.rating).toBe(4);
  });
});
