// Export rendering to JPG, PNG and PDF

import type { Shape } from '../data/types';
import { lang, langTag } from '../i18n';
import { font, sansByLang } from '../tokens';
import { buildPdf, type PdfImagePage } from '../data/pdf';
import { brandWidth, PDF_POINTS, type ExportPlan, type ExportType, type Page, type PdfPageSize } from '../engine/export-layout';
import { PEEKIT } from './wordmark';

function drawBrand(g: CanvasRenderingContext2D, b: NonNullable<Page['brand']>, color: string): void {
  const v = PEEKIT.viewBox;
  const k = b.h / v.h;
  g.save();
  g.translate(b.x - brandWidth(b.h) - v.x * k, b.y - v.y * k);
  g.scale(k, k);
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = PEEKIT.stroke;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const st of PEEKIT.strokes) g.stroke(new Path2D(st.d));
  if (PEEKIT.dot) {
    g.beginPath();
    g.arc(PEEKIT.dot.cx, PEEKIT.dot.cy, PEEKIT.stroke * PEEKIT.dot.k, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

export type ExportBg = 'white' | 'paper' | 'gray' | 'ink';

export interface ExportTheme {
  bg: string;
  ink: string;
  sub: string;
  rule: string;
}

export const EXPORT_THEMES: Record<ExportBg, ExportTheme> = {
  white: { bg: '#FFFFFF', ink: '#161616', sub: '#7A7A77', rule: '#E6E5E1' },
  paper: { bg: '#F6F5F1', ink: '#161616', sub: '#6B6B68', rule: '#E1DFD8' },
  gray: { bg: '#E8E8E6', ink: '#161616', sub: '#62625F', rule: '#D3D3D0' },
  ink: { bg: '#141414', ink: '#F2F2EF', sub: '#8F8F8B', rule: '#2C2C2C' },
};

export interface ExportTexts {
  title: string;
  meta: string;
  captions: readonly { title: string; date: string }[];
}

export interface DrawnImage {
  img: CanvasImageSource;
  close(): void;
}

export interface ExportImages {
  load(i: number, w: number, h: number): Promise<DrawnImage | null>;
  bg(i: number): string;
  shapes(i: number): readonly Shape[] | undefined;
}

export function exportFamily(): string {
  return sansByLang[langTag(lang())] ?? font['font-family-sans'];
}

function fit(g: CanvasRenderingContext2D, s: string, w: number): string {
  if (g.measureText(s).width <= w) return s;
  const chars = Array.from(s);
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.measureText(chars.slice(0, mid).join('') + '…').width <= w) lo = mid;
    else hi = mid - 1;
  }
  return lo ? chars.slice(0, lo).join('') + '…' : '';
}

function line(g: CanvasRenderingContext2D, s: string, x: number, y: number, lh: number, w: number, f: string, c: string): number {
  g.font = f;
  g.fillStyle = c;
  const out = fit(g, s, w);
  g.fillText(out, x, y + lh / 2);
  return g.measureText(out).width;
}

function radii(r: string, w: number, h: number): DOMPointInit[] {
  const v = r.trim().split(/\s+/).filter(Boolean).map((p) => {
    const n = parseFloat(p) || 0;
    return p.endsWith('%') ? { x: (n / 100) * w, y: (n / 100) * h } : { x: n, y: n };
  });
  if (!v.length) return [{ x: 0, y: 0 }];
  const [a, b = a, c = a, d = b] = v;
  return [a, b, c, d];
}

export function drawShapes(g: CanvasRenderingContext2D, shapes: readonly Shape[], x: number, y: number, w: number, h: number): void {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  for (const s of shapes) {
    const sw = (s.w / 100) * w, sh = (s.h / 100) * h;
    const sx = x + (s.l / 100) * w, sy = y + (s.t / 100) * h;
    g.save();
    g.translate(sx + sw / 2, sy + sh / 2);
    if (s.rot) g.rotate((s.rot * Math.PI) / 180);
    g.fillStyle = s.c;
    g.beginPath();
    g.roundRect(-sw / 2, -sh / 2, sw, sh, radii(s.r, sw, sh));
    g.fill();
    g.restore();
  }
  g.restore();
}

export interface RenderControl {
  step?: () => void;
  cancelled?: boolean;
}

const LOADS = 3;

export async function renderPage(
  page: Page, plan: ExportPlan, theme: ExportTheme, texts: ExportTexts, images: ExportImages, ctl: RenderControl = {},
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(page.w);
  canvas.height = Math.round(page.h);
  const g = canvas.getContext('2d');
  if (!g) throw new Error('no 2d context');
  g.fillStyle = theme.bg;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.textBaseline = 'middle';
  g.imageSmoothingQuality = 'high';
  const family = exportFamily();
  const F = (weight: number, px: number) => `${weight} ${px}px ${family}`;
  const t = plan.type;

  let next = 0;
  let stopped = false;
  const worker = async () => {
    while (!stopped && next < page.cells.length) {
      if (ctl.cancelled) throw new Error('cancelled');
      const c = page.cells[next++];
      const x = Math.round(c.x), y = Math.round(c.y), w = Math.round(c.x + c.w) - x, h = Math.round(c.y + c.h) - y;
      const shapes = images.shapes(c.i);
      if (shapes) {
        g.fillStyle = images.bg(c.i);
        g.fillRect(x, y, w, h);
        drawShapes(g, shapes, x, y, w, h);
      } else {
        const d = await images.load(c.i, w, h).catch(() => null);
        if (stopped || ctl.cancelled) {
          d?.close();
          throw new Error('cancelled');
        }
        if (d) {
          try {
            g.drawImage(d.img, x, y, w, h);
          } finally {
            d.close();
          }
        } else {
          g.fillStyle = images.bg(c.i);
          g.fillRect(x, y, w, h);
        }
      }
      if (c.cap) {
        const cap = texts.captions[c.i];
        if (cap && plan.capLines === 2) {
          if (cap.title) line(g, cap.title, c.cap.x, c.cap.y, t.capLine, c.cap.w, F(500, t.caption), theme.ink);
          if (cap.date) line(g, cap.date, c.cap.x, c.cap.y + t.capLine, t.capLine, c.cap.w, F(400, t.caption), theme.sub);
        } else if (cap) {
          const used = cap.title ? line(g, cap.title, c.cap.x, c.cap.y, t.capLine, c.cap.w, F(500, t.caption), theme.ink) : 0;
          if (cap.date) {
            const gapX = used ? t.caption * 0.7 : 0;
            line(g, cap.date, c.cap.x + used + gapX, c.cap.y, t.capLine, Math.max(0, c.cap.w - used - gapX), F(400, t.caption), theme.sub);
          }
        }
      }
      ctl.step?.();
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(LOADS, page.cells.length) }, worker));
  } finally {
    stopped = true;
  }

  drawChrome(g, page, t, plan.cover, theme, texts);
  return canvas;
}

export function drawChrome(
  g: CanvasRenderingContext2D, page: Page, t: ExportType, cover: ExportType | undefined, theme: ExportTheme, texts: ExportTexts,
): void {
  const F = (weight: number, px: number) => `${weight} ${px}px ${exportFamily()}`;
  g.textBaseline = 'middle';
  if (page.rule) {
    g.fillStyle = theme.rule;
    g.fillRect(Math.round(page.rule.x), Math.round(page.rule.y), Math.round(page.rule.w), Math.max(1, Math.round(t.rule)));
  }
  if (page.summary) {
    const st: ExportType = page.summary.big && cover ? cover : t;
    const { x, y, w } = page.summary;
    if (texts.title) line(g, texts.title, x, y, st.titleLine, w, F(600, st.title), theme.ink);
    if (texts.meta) line(g, texts.meta, x, y + st.titleLine + st.metaGap, st.metaLine, w, F(400, st.meta), theme.sub);
  }
  if (page.brand) drawBrand(g, page.brand, theme.sub);
}

export async function encode(canvas: HTMLCanvasElement, type: 'image/jpeg' | 'image/png', quality = 0.92): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, quality));
  if (!blob) throw new Error('canvas.toBlob failed');
  return new Uint8Array(await blob.arrayBuffer());
}

export async function renderImage(
  plan: ExportPlan, theme: ExportTheme, texts: ExportTexts, images: ExportImages, format: 'jpg' | 'png', ctl: RenderControl = {},
): Promise<Uint8Array> {
  await loadFonts();
  const canvas = await renderPage(plan.pages[0], plan, theme, texts, images, ctl);
  try {
    return await encode(canvas, format === 'png' ? 'image/png' : 'image/jpeg');
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function renderPdf(
  plan: ExportPlan, page: PdfPageSize, theme: ExportTheme, texts: ExportTexts, images: ExportImages, ctl: RenderControl = {},
): Promise<Uint8Array> {
  await loadFonts();
  const [pw, ph] = PDF_POINTS[page];
  const out: PdfImagePage[] = [];
  for (const p of plan.pages) {
    if (ctl.cancelled) throw new Error('cancelled');
    const canvas = await renderPage(p, plan, theme, texts, images, ctl);
    out.push({ jpeg: await encode(canvas, 'image/jpeg', 0.9), px: canvas.width, py: canvas.height, w: pw, h: ph });
    canvas.width = canvas.height = 0;
  }
  return buildPdf(out, texts.title);
}

export async function loadFonts(): Promise<void> {
  const family = exportFamily();
  try {
    await Promise.all([document.fonts.load(`600 40px ${family}`), document.fonts.load(`400 20px ${family}`), document.fonts.load(`500 20px ${family}`)]);
  } catch {
  }
}
