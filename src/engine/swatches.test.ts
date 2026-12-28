// Tests for swatches and color filter

import { describe, it, expect } from 'vitest';
import {
  analyzeSwatches, colorDistance, detectBorderBackdrop, familyOf, matchesColor, packSwatches, sameColorFilter,
  subjectSwatchesFromShapes, subjectSwatchesOf, swatchesFromShapes, swatchesOf, unpackSubjectSwatches, unpackSwatches,
} from './swatches';
import { barcodeColumns, barcodeStops, indexAt, mixColors } from './barcode';

const pixels = (parts: [number, [number, number, number]][]): number[] => {
  const out: number[] = [];
  for (const [n, c] of parts) for (let i = 0; i < n; i++) out.push(c[0], c[1], c[2], 255);
  return out;
};

describe('主色组成', () => {
  it('按占比从大到小，接近的颜色并成一个，太少的丢掉', () => {
    const px = pixels([
      [600, [240, 240, 238]],
      [20, [236, 236, 236]],
      [300, [40, 90, 200]],
      [80, [210, 60, 50]],
      [10, [20, 200, 30]],
    ]);
    const s = swatchesOf(px);
    expect(s.map((x) => familyOf(x.hex))).toEqual(['white', 'blue', 'red']);
    expect(s[0].share).toBeCloseTo(620 / 1010, 2);
    expect(s.reduce((a, x) => a + x.share, 0)).toBeLessThanOrEqual(1);
  });

  it('透明像素不算；全透明返回空', () => {
    expect(swatchesOf([10, 10, 10, 0, 20, 20, 20, 0])).toEqual([]);
  });

  it('存档来回不变，坏数据丢掉', () => {
    const s = [{ hex: '#112233', share: 0.5 }, { hex: '#445566', share: 0.25 }];
    expect(unpackSwatches(JSON.parse(JSON.stringify(packSwatches(s))))).toEqual(s);
    expect(unpackSwatches([['zz', 1], ['#123456', 2], 'x'])).toBeUndefined();
    expect(unpackSwatches(null)).toBeUndefined();
  });

  it('示例数据按色块面积算；主体色板在中性底色时去掉画布底色', () => {
    const s = swatchesFromShapes([{ w: 50, h: 100, c: '#3E7BD6' }], '#FAFAFA');
    expect(s.map((x) => x.hex)).toEqual(['#3E7BD6', '#FAFAFA']);
    expect(s[0].share).toBeCloseTo(0.5, 5);
    const fg = subjectSwatchesFromShapes([{ w: 50, h: 100, c: '#3E7BD6' }], '#FAFAFA');
    expect(fg).toEqual([{ hex: '#3E7BD6', share: 1 }]);
  });

  it('主体色板存档：空数组保留（已分析的纯线稿），坏数据返回 undefined', () => {
    expect(unpackSubjectSwatches([])).toEqual([]);
    expect(unpackSubjectSwatches(null)).toBeUndefined();
    expect(unpackSubjectSwatches([['#112233', 0.8]])).toEqual([{ hex: '#112233', share: 0.8 }]);
  });
});

describe('边缘去底主体色板（方案二 Flood-Fill）', () => {
  const makeGrid = (
    w: number,
    h: number,
    fill: (x: number, y: number) => [number, number, number, number],
  ): Uint8ClampedArray => {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [r, g, b, a] = fill(x, y);
        const o = (y * w + x) * 4;
        px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = a;
      }
    }
    return px;
  };

  it('白底立绘：剥离四周连通白底，但保留被轮廓包住的内部暖白长裙', () => {
    const px = makeGrid(24, 24, (x, y) => {
      // 外框为纯白底；中心 8..16 为深色轮廓包着内部象牙白裙子
      if (x >= 7 && x <= 16 && y >= 5 && y <= 19) {
        if (x === 7 || x === 16 || y === 5 || y === 19 || y < 11) return [55, 50, 58, 255];
        return [240, 234, 228, 255];
      }
      return [254, 254, 254, 255];
    });
    const r = analyzeSwatches(px, 24, 24);
    expect(familyOf(r.swatches[0].hex)).toBe('white');
    expect(r.swatches[0].share).toBeGreaterThan(0.6);
    // 去底后只剩黑色外套与内部象牙白裙子，四周纯白已剥离
    expect(r.subjectSwatches.some((s) => s.hex === '#37323A')).toBe(true);
    expect(r.subjectSwatches.some((s) => s.hex === '#F0EAE4')).toBe(true);
    expect(r.subjectSwatches.every((s) => s.hex !== '#FEFEFE')).toBe(true);
  });

  it('纯白纸极淡线稿/草稿（前景 < 5%）：主体色板返回空，不污染年度颜色', () => {
    const px = makeGrid(24, 24, (x, y) => (x === 12 && y >= 8 && y <= 15 ? [200, 200, 205, 255] : [255, 255, 255, 255]));
    expect(subjectSwatchesOf(px, 24, 24)).toEqual([]);
    expect(swatchesOf(px).length).toBeGreaterThan(0);
  });

  it('满画幅渐变/笔触插画（边框方差大）：不误伤为纯色画布底', () => {
    const px = makeGrid(24, 24, (x, y) => {
      const v = 70 + ((x * 5 + y * 3) % 50);
      return [v + 12, v, v - 8, 255];
    });
    expect(detectBorderBackdrop(px, 24, 24)).toBeNull();
    expect(subjectSwatchesOf(px, 24, 24)).toEqual(swatchesOf(px));
  });

  it('高饱和纯色天空/海报背景：保留为有效艺术配色，不按留白剥离', () => {
    const px = makeGrid(24, 24, (x, y) => {
      if (x >= 9 && x <= 14 && y >= 9 && y <= 14) return [220, 80, 60, 255];
      return [70, 155, 235, 255];
    });
    expect(detectBorderBackdrop(px, 24, 24)).toBeNull();
    expect(subjectSwatchesOf(px, 24, 24).some((s) => familyOf(s.hex) === 'blue')).toBe(true);
  });

  it('透明 PNG 立绘：边缘透明时不误把贴边角色当背景', () => {
    const px = makeGrid(24, 24, (x, y) => {
      if (x >= 8 && x <= 15 && y >= 10) return [60, 60, 65, 255];
      return [0, 0, 0, 0];
    });
    expect(detectBorderBackdrop(px, 24, 24)).toBeNull();
    expect(subjectSwatchesOf(px, 24, 24)).toEqual([{ hex: '#3C3C41', share: 1 }]);
  });
});

describe('色系', () => {
  it('黑白灰先按明暗、浓淡分，其余按色相', () => {
    expect(familyOf('#0A0A0A')).toBe('black');
    expect(familyOf('#FFFFFF')).toBe('white');
    expect(familyOf('#F3EFE6')).toBe('white');
    expect(familyOf('#7F7F7F')).toBe('gray');
    expect(familyOf('#D9493F')).toBe('red');
    expect(familyOf('#F4B6B0')).toBe('pink');
    expect(familyOf('#8A4B20')).toBe('orange');
    expect(familyOf('#EBC53A')).toBe('yellow');
    expect(familyOf('#5BAA55')).toBe('green');
    expect(familyOf('#3FB2B8')).toBe('cyan');
    expect(familyOf('#1F3F8F')).toBe('blue');
    expect(familyOf('#8B5FD0')).toBe('purple');
    expect(familyOf('#E275AE')).toBe('pink');
  });

  it('彩色占 8% 就算有，黑白灰要 25%', () => {
    const s = [{ hex: '#FFFFFF', share: 0.2 }, { hex: '#3E7BD6', share: 0.09 }, { hex: '#7F7F7F', share: 0.3 }];
    expect(matchesColor(s, { kind: 'family', family: 'blue' })).toBe(true);
    expect(matchesColor(s, { kind: 'family', family: 'white' })).toBe(false);
    expect(matchesColor(s, { kind: 'family', family: 'gray' })).toBe(true);
    expect(matchesColor(s, { kind: 'family', family: 'red' })).toBe(false);
    expect(matchesColor(undefined, { kind: 'family', family: 'red' })).toBe(false);
  });

  it('任意颜色：OKLab 里相近才算', () => {
    const s = [{ hex: '#3E7BD6', share: 0.4 }];
    expect(colorDistance('#3E7BD6', '#3E7BD6')).toBeCloseTo(0, 6);
    expect(matchesColor(s, { kind: 'hex', hex: '#4580DA' })).toBe(true);
    expect(matchesColor(s, { kind: 'hex', hex: '#D9493F' })).toBe(false);
    expect(sameColorFilter({ kind: 'hex', hex: '#AABBCC' }, { kind: 'hex', hex: '#AABBCC' })).toBe(true);
    expect(sameColorFilter({ kind: 'family', family: 'red' }, { kind: 'hex', hex: '#AABBCC' })).toBe(false);
  });
});

describe('时间轴色条', () => {
  it('线性光里平均：黑白平均比 sRGB 平均亮', () => {
    expect(mixColors(['#000000', '#FFFFFF'])).toBe('#BCBCBC');
    expect(mixColors([null, '#123456'])).toBe('#123456');
    expect(mixColors([null])).toBeNull();
  });

  it('作品多：每列取覆盖到的作品平均', () => {
    const cols = barcodeColumns(['#FF0000', '#FF0000', '#0000FF', '#0000FF', '#0000FF'], 2);
    expect(cols).toHaveLength(2);
    expect(cols[1]).toBe('#0000FF');
  });

  it('作品少：每幅中间一段纯色，首尾延伸到两端', () => {
    const stops = barcodeStops(['#FF0000', null, '#0000FF'], '#888888');
    expect(stops[0]).toEqual({ at: 0, color: '#FF0000' });
    expect(stops[stops.length - 1]).toEqual({ at: 1, color: '#0000FF' });
    expect(stops[2].color).toBe('#888888');
    expect(stops.map((s) => s.at)).toEqual([...stops.map((s) => s.at)].sort((a, b) => a - b));
    expect(barcodeStops(['#123456'], '#000000')).toEqual([{ at: 0, color: '#123456' }, { at: 1, color: '#123456' }]);
  });

  it('色条上的位置换成第几幅（和刻度一样均匀）', () => {
    expect(indexAt(0, 5)).toBe(0);
    expect(indexAt(0.5, 5)).toBe(2);
    expect(indexAt(1, 5)).toBe(4);
    expect(indexAt(0.3, 1)).toBe(0);
  });
});
