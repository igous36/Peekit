// Mood board export

import { groupColor, type Board } from '../data/boards';
import { MARK_COLORS, arrowHead, inkPath, isPaint, markInk, type BoardMark, type PaintMark } from '../engine/marks';
import type { BoardPlan } from '../engine/export-layout';
import { font } from '../tokens';
import {
  drawChrome, drawShapes, encode, exportFamily, loadFonts,
  type DrawnImage, type ExportBg, type ExportImages, type ExportTexts, type ExportTheme, type RenderControl,
} from './export-render';

const RADIUS = 6;
const LOADS = 3;

function dotColors(bg: ExportBg): [string, string] {
  return bg === 'ink' ? ['rgba(255,255,255,0.12)', 'rgba(255,255,255,0.22)'] : ['rgba(22,22,22,0.17)', 'rgba(22,22,22,0.28)'];
}

function rgba(hex: string, a: number): string {
  const n = hex.replace('#', '');
  const v = (i: number) => parseInt(n.slice(i, i + 2), 16) || 0;
  return `rgba(${v(0)},${v(2)},${v(4)},${a})`;
}

function drawDots(g: CanvasRenderingContext2D, plan: BoardPlan, bg: ExportBg, u: number): void {
  const [fine, major] = dotColors(bg);
  const { w, h } = plan.page;
  const layer = (step: number, r: number, color: string, skip: number) => {
    g.fillStyle = color;
    g.beginPath();
    const x0 = plan.ox - Math.ceil(plan.ox / step) * step;
    const y0 = plan.oy - Math.ceil(plan.oy / step) * step;
    for (let y = y0; y <= h; y += step) {
      for (let x = x0; x <= w; x += step) {
        if (skip) {
          const mx = (x - plan.ox) / skip, my = (y - plan.oy) / skip;
          if (Math.abs(mx - Math.round(mx)) < 1e-6 && Math.abs(my - Math.round(my)) < 1e-6) continue;
        }
        g.moveTo(x + r, y);
        g.arc(x, y, r, 0, Math.PI * 2);
      }
    }
    g.fill();
  };
  layer(plan.dot, 1.1 * u, fine, plan.dotMajor);
  layer(plan.dotMajor, 1.4 * u, major, 0);
}

function wrapLines(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const ch of Array.from(para)) {
      const next = line + ch;
      if (line && g.measureText(next).width > maxW) {
        const sp = line.lastIndexOf(' ');
        if (sp > 0 && ch !== ' ') {
          out.push(line.slice(0, sp));
          line = line.slice(sp + 1) + ch;
        } else {
          out.push(line);
          line = ch === ' ' ? '' : ch;
        }
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

function drawPaint(g: CanvasRenderingContext2D, marks: readonly BoardMark[], plan: BoardPlan, dark: boolean): void {
  const strokes = marks.filter(isPaint);
  if (!strokes.length) return;
  const layer = document.createElement('canvas');
  layer.width = g.canvas.width;
  layer.height = g.canvas.height;
  const p = layer.getContext('2d');
  if (!p) return;
  p.translate(plan.ox, plan.oy);
  p.scale(plan.k, plan.k);
  p.lineCap = 'round';
  p.lineJoin = 'round';
  for (const m of strokes) drawStroke(p, m, dark);
  g.drawImage(layer, 0, 0);
  layer.width = layer.height = 0;
}

function drawStroke(p: CanvasRenderingContext2D, m: PaintMark, dark: boolean): void {
  p.lineWidth = m.width;
  if (m.kind === 'erase') {
    p.globalCompositeOperation = 'destination-out';
    p.strokeStyle = '#000';
    p.stroke(new Path2D(inkPath(m.pts)));
    p.globalCompositeOperation = 'source-over';
    return;
  }
  p.strokeStyle = markInk(m.color, dark);
  if (m.kind === 'line') {
    p.stroke(new Path2D(`M${m.x1} ${m.y1}L${m.x2} ${m.y2}`));
    if (m.arrow) {
      const [ax, ay, tx, ty, bx, by] = arrowHead(m);
      p.stroke(new Path2D(`M${ax} ${ay}L${tx} ${ty}L${bx} ${by}`));
    }
  } else p.stroke(new Path2D(inkPath(m.pts)));
}

function drawMark(g: CanvasRenderingContext2D, m: BoardMark, k: number): void {
  const family = exportFamily();
  const cardShadow = () => {
    g.shadowColor = 'rgba(38,30,12,0.22)';
    g.shadowBlur = 22 * k;
    g.shadowOffsetY = 6 * k;
  };
  if (m.kind === 'note') {
    g.save();
    cardShadow();
    g.fillStyle = MARK_COLORS[m.color].note;
    g.beginPath();
    g.roundRect(m.x, m.y, m.w, m.h, 6);
    g.fill();
    g.restore();
    g.save();
    g.beginPath();
    g.rect(m.x, m.y, m.w, m.h);
    g.clip();
    g.fillStyle = '#2a2a2a';
    g.font = `400 ${m.size}px ${family}`;
    g.textBaseline = 'middle';
    const padX = m.size * 0.85, padY = m.size * 0.75, lh = m.size * 1.45;
    const lines = wrapLines(g, m.text, m.w - padX * 2);
    lines.forEach((ln, i) => g.fillText(ln, m.x + padX, m.y + padY + lh * i + lh / 2));
    g.restore();
    return;
  }
  if (m.kind === 'swatch') {
    const w = m.w, pad = w * 0.03, gap = w * 0.02, inner = w * 0.022, fs = w * 0.036;
    g.save();
    cardShadow();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.roundRect(m.x, m.y, m.w, m.h, w * 0.035);
    g.fill();
    g.restore();
    const n = Math.max(1, m.colors.length);
    const cw = (w - pad * 2 - gap * (n - 1)) / n;
    const fillH = Math.max(0, m.h - pad * 2 - inner - fs);
    g.save();
    g.font = `500 ${fs}px ${font['font-family-mono']}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    m.colors.forEach((hex, i) => {
      const x = m.x + pad + i * (cw + gap), y = m.y + pad;
      g.fillStyle = hex;
      g.beginPath();
      g.roundRect(x, y, cw, fillH, w * 0.02);
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.08)';
      g.lineWidth = 1 / k;
      g.stroke();
      g.fillStyle = '#5c5c5c';
      g.fillText(hex, x + cw / 2, y + fillH + inner + fs / 2, cw);
    });
    g.restore();
    return;
  }
}

export async function renderBoard(
  board: Board, plan: BoardPlan, bg: ExportBg, theme: ExportTheme, texts: ExportTexts, images: ExportImages,
  format: 'jpg' | 'png', ctl: RenderControl = {},
): Promise<Uint8Array> {
  await loadFonts();
  const { page, k } = plan;
  const u = plan.type.caption / 20;
  const canvas = document.createElement('canvas');
  canvas.width = page.w;
  canvas.height = page.h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('no 2d context');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = theme.bg;
  g.fillRect(0, 0, page.w, page.h);
  drawDots(g, plan, bg, u);

  const items = board.items;
  const loads: (Promise<DrawnImage | null> | undefined)[] = [];
  const start = (i: number) => {
    if (i >= items.length || loads[i]) return;
    loads[i] = items[i].path ? images.load(i, items[i].w * k, items[i].h * k).catch(() => null) : Promise.resolve(null);
  };
  try {
    for (let i = 0; i < items.length; i++) {
      for (let j = i; j < i + LOADS; j++) start(j);
      const img = await loads[i];
      // Keep this image in the cleanup list until drawing succeeds.
      if (ctl.cancelled) throw new Error('cancelled');
      const it = items[i];
      const x = plan.ox + it.x * k, y = plan.oy + it.y * k, w = it.w * k, h = it.h * k, r = RADIUS * k;
      const gc = groupColor(board, it.group);
      g.save();
      g.fillStyle = it.color ?? images.bg(i);
      g.shadowColor = rgba(gc, 0.3);
      g.shadowBlur = 28 * k;
      g.beginPath();
      g.roundRect(x, y, w, h, r);
      g.fill();
      g.shadowColor = 'rgba(38,30,12,0.26)';
      g.shadowBlur = 34 * k;
      g.shadowOffsetY = 18 * k;
      g.beginPath();
      g.roundRect(x + 10 * k, y + 10 * k, Math.max(0, w - 20 * k), Math.max(0, h - 20 * k), r);
      g.fill();
      g.restore();
      g.save();
      g.beginPath();
      g.roundRect(x, y, w, h, r);
      g.clip();
      const shapes = images.shapes(i);
      if (shapes) {
        g.fillStyle = images.bg(i);
        g.fillRect(x, y, w, h);
        drawShapes(g, shapes, x, y, w, h);
      } else if (img) g.drawImage(img.img, x, y, w, h);
      else {
        g.fillStyle = images.bg(i);
        g.fillRect(x, y, w, h);
      }
      g.restore();
      loads[i] = undefined;
      img?.close();
      const lw = 1.5 * u;
      g.strokeStyle = rgba(gc, 0.88);
      g.lineWidth = lw;
      g.beginPath();
      g.roundRect(x - lw / 2, y - lw / 2, w + lw, h + lw, r + lw / 2);
      g.stroke();
      ctl.step?.();
    }
  } finally {
    for (const p of loads) void p?.then((d) => d?.close());
  }

  if (board.marks?.length) {
    drawPaint(g, board.marks, plan, bg === 'ink');
    g.save();
    g.translate(plan.ox, plan.oy);
    g.scale(k, k);
    for (const m of board.marks) if (m.kind === 'note' || m.kind === 'swatch') drawMark(g, m, k);
    g.restore();
  }
  drawChrome(g, page, plan.type, undefined, theme, texts);
  try {
    return await encode(canvas, format === 'png' ? 'image/png' : 'image/jpeg');
  } finally {
    canvas.width = canvas.height = 0;
  }
}
