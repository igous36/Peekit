// Tests for menu helpers and safe triangle

import { describe, expect, it } from 'vitest';
import { formatShortcut } from './menu';
import { inSafeTriangle } from './flyout';
import { tokenCss } from '../tokens';

describe('菜单快捷键格式', () => {
  it('Windows/Linux 使用带 + 号的 Ctrl/Alt 格式，macOS 使用系统符号', () => {
    expect(formatShortcut('Mod+K', false)).toBe('Ctrl+K');
    expect(formatShortcut('Mod+,', false)).toBe('Ctrl+,');
    expect(formatShortcut('Quit', false)).toBe('Alt+F4');
    expect(formatShortcut('Mod+K', true)).toBe('⌘K');
    expect(formatShortcut('Mod+,', true)).toBe('⌘,');
    expect(formatShortcut('Quit', true)).toBe('⌘Q');
  });
});

describe('悬浮子菜单安全三角', () => {
  const a = { x: 200, y: 120 };
  const top = { x: 240, y: 60 };
  const bot = { x: 240, y: 260 };

  it('鼠标斜向朝子菜单移动时留在安全三角内', () => {
    expect(inSafeTriangle({ x: 220, y: 150 }, a, top, bot)).toBe(true);
    expect(inSafeTriangle({ x: 235, y: 80 }, a, top, bot)).toBe(true);
    expect(inSafeTriangle({ x: 235, y: 240 }, a, top, bot)).toBe(true);
  });

  it('鼠标向反方向或远离扇区移动时落在安全三角外', () => {
    expect(inSafeTriangle({ x: 180, y: 120 }, a, top, bot)).toBe(false);
    expect(inSafeTriangle({ x: 210, y: 40 }, a, top, bot)).toBe(false);
    expect(inSafeTriangle({ x: 210, y: 250 }, a, top, bot)).toBe(false);
  });
});

describe('危险菜单项设计变量', () => {
  it('浅色与深色主题均包含危险色与危险底色 token', () => {
    const css = tokenCss();
    expect(css).toContain('--color-danger:#C53929');
    expect(css).toContain('--color-danger-bg:');
    expect(css).toContain('--color-danger:#F26B5B');
  });
});
