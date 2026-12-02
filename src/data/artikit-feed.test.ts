import { describe, expect, it } from 'vitest';
import { buildFeed, feedWorkId, findFeedBoard, findFeedWork, fnv1a64, miniThumbName } from './artikit-feed';
import { sampleLibrary } from './sample';
import type { Board } from './boards';

describe('Artikit 作品摘要', () => {
  it('哈希和 Rust 端一致', () => {
    expect(fnv1a64('')).toBe('cbf29ce484222325');
    expect(fnv1a64('a')).toBe('af63dc4c8601ec8c');
    // 和 src-tauri/src/artikit.rs 的 thumb_name_matches_frontend 同一个例子
    expect(miniThumbName('C:\\画\\a.png', 1700000000123.9, 42)).toBe(MINI);
  });

  it('最新的排前面，id 是路径哈希，示例作品没有缩略图', () => {
    const lib = sampleLibrary();
    lib.works[0].rating = 5;
    lib.works[1].path = 'D:\\art\\b.png';
    const board = { id: 'b1', name: '参考', items: [{ id: 'i1', path: 'D:\\ref\\x.jpg', mtime: 5, size: 9, color: '#112233', title: 'x', x: 0, y: 0, w: 1, h: 1, group: 'g', addedAt: 0 }] } as unknown as Board;
    const { feed, thumbs } = buildFeed(lib, [board], () => ({ mtime: 1, size: 2 }), new Date(2026, 5, 22));
    const works = feed.works as { id: string; date: string; thumb?: string }[];
    expect(works[0].date).toBe('2026.06.21');
    expect(works.every((w, i) => i === 0 || works[i - 1].date >= w.date)).toBe(true);
    expect(works.find((w) => w.id === feedWorkId(lib.works[1].id))?.thumb).toMatch(/^[0-9a-f]{16}-384\.webp$/);
    expect((feed.starred as unknown[]).length).toBe(1);
    expect(thumbs.map((t) => t.path).sort()).toEqual(['D:\\art\\b.png', 'D:\\ref\\x.jpg']);
    const cal = feed.calendar as { total: number; months: number[] };
    expect(cal.total).toBe(3);
    expect(findFeedWork(lib.works, feedWorkId(lib.works[3].id))).toBe(lib.works[3]);
    expect(findFeedBoard([board], 'b1')).toBe(board);
  });

  it('往年同期：月日相差三天以内', () => {
    const lib = sampleLibrary();
    const { feed } = buildFeed(lib, [], () => ({ mtime: 0, size: 0 }), new Date(2026, 2, 10));
    expect((feed.onThisDay as { date: string }[]).map((w) => w.date)).toEqual(['2025.03.08']);
  });
});

const MINI = 'b8c3677981eaa46c-384.webp';
