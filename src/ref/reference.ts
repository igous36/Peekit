// Pinned reference window

import { isTauri } from '@tauri-apps/api/core';
import { t } from '../i18n';
import { el, svgIcon, ICON_CLOSE, ICON_FLIP, ICON_PIN } from '../view/dom';
import { fillArt } from '../view/art';
import { createLibraryStore } from '../data/persist';
import { groupColor, parseBoards, type Board } from '../data/boards';
import { fitCam, zoomAround, type Cam } from '../engine/board-layout';
import { paintMarksStatic } from '../view/board/board-marks';
import { contentBounds } from '../engine/marks';
import { assetUrl, logInfo, makeThumbnail, onBoardsSaved } from '../data/tauri-io';
import { r3 } from '../engine/math';
import type { Work } from '../data/types';

const BAR_IDLE = 1600;
const EDGE = 6;

type ResizeDir = 'North' | 'South' | 'East' | 'West' | 'NorthEast' | 'NorthWest' | 'SouthEast' | 'SouthWest';

async function win() {
  const m = await import('@tauri-apps/api/window');
  return m.getCurrentWindow();
}

export async function bootReference(params: URLSearchParams, mount: HTMLElement): Promise<void> {
  document.documentElement.classList.add('is-ref');
  const kind = params.get('ref') === 'board' ? 'board' : 'work';
  const title = params.get('title') ?? '';
  document.title = `Peekit · ${title}`;

  const view = el('div', { class: 'ref-view' });
  const world = el('div', { class: 'ref-world' });
  view.append(world);

  const name = el('span', { class: 'ref-title', 'data-tauri-drag-region': '' }, [title]);
  const opacity = el('input', { type: 'range', min: 25, max: 100, value: 100, class: 'ref-opacity', 'aria-label': t('ref.opacity'), title: t('ref.opacity') });
  const pin = el('button', { type: 'button', class: 'ref-btn is-on', 'aria-pressed': 'true', 'aria-label': t('ref.pin'), title: t('ref.pin') }, [svgIcon(ICON_PIN, 15)]);
  const flip = el('button', { type: 'button', class: 'ref-btn', 'aria-pressed': 'false', 'aria-label': t('check.withKey', { name: t('check.flip'), key: 'H' }), title: t('check.withKey', { name: t('check.flip'), key: 'H' }) }, [svgIcon(ICON_FLIP, 15)]);
  const close = el('button', { type: 'button', class: 'ref-btn', 'aria-label': t('ref.close'), title: t('ref.close') }, [svgIcon(ICON_CLOSE, 15)]);
  const bar = el('div', { class: 'ref-bar', 'data-tauri-drag-region': '' }, [name, opacity, flip, pin, close]);
  const root = el('div', { class: `ref ref--${kind}` }, [view, bar]);
  mount.replaceChildren(root);

  opacity.addEventListener('input', () => {
    root.style.opacity = String(Number(opacity.value) / 100);
  });
  pin.addEventListener('click', async () => {
    const on = pin.getAttribute('aria-pressed') !== 'true';
    pin.setAttribute('aria-pressed', String(on));
    pin.classList.toggle('is-on', on);
    if (isTauri()) await (await win()).setAlwaysOnTop(on);
  });
  close.addEventListener('click', async () => {
    if (isTauri()) await (await win()).close();
    else window.close();
  });
  const toggleFlip = () => {
    const on = !root.classList.contains('is-flipped');
    root.classList.toggle('is-flipped', on);
    flip.setAttribute('aria-pressed', String(on));
    flip.classList.toggle('is-on', on);
  };
  flip.addEventListener('click', toggleFlip);

  let idle = 0;
  const wake = () => {
    root.classList.add('show-bar');
    window.clearTimeout(idle);
    idle = window.setTimeout(() => {
      if (!bar.matches(':hover')) root.classList.remove('show-bar');
    }, BAR_IDLE);
  };
  root.addEventListener('pointermove', wake);
  root.addEventListener('pointerleave', () => root.classList.remove('show-bar'));

  root.addEventListener('pointerdown', async (e) => {
    const dir = edgeAt(e.clientX, e.clientY);
    if (!dir || e.button !== 0 || !isTauri()) return;
    e.preventDefault();
    e.stopPropagation();
    await (await win()).startResizeDragging(dir as never);
  }, true);
  root.addEventListener('pointermove', (e) => {
    const dir = edgeAt(e.clientX, e.clientY);
    root.style.cursor = dir ? CURSOR[dir] : '';
  });

  let cam: Cam = { x: 0, y: 0, z: 1 };
  let content = { x: 0, y: 0, w: 1, h: 1 };
  const paint = () => {
    const vw = view.clientWidth, vh = view.clientHeight;
    world.style.transform = `translate(${r3(vw / 2 - cam.x * cam.z)}px, ${r3(vh / 2 - cam.y * cam.z)}px) scale(${r3(cam.z)})`;
  };
  const fit = () => {
    const vw = view.clientWidth, vh = view.clientHeight;
    cam = kind === 'board' ? fitCam(content, vw, vh, 28, 8, 4) : fitCam(content, vw, vh, 0, 0, 64);
    paint();
  };
  view.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = view.getBoundingClientRect();
    const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
    cam = zoomAround(cam, cam.z * k, e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    paint();
  }, { passive: false });
  let drag: { id: number; x: number; y: number; cam: Cam } | null = null;
  view.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, cam };
    view.setPointerCapture(e.pointerId);
    root.classList.add('is-panning');
  });
  view.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    cam = { x: drag.cam.x - (e.clientX - drag.x) / cam.z, y: drag.cam.y - (e.clientY - drag.y) / cam.z, z: cam.z };
    paint();
  });
  const end = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.id) drag = null;
    root.classList.remove('is-panning');
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  view.addEventListener('dblclick', fit);
  new ResizeObserver(() => fit()).observe(view);
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'h' || e.key === 'H') toggleFlip();
    else if (e.key === 'g' || e.key === 'G') root.classList.toggle('is-gray');
    else if (e.key === '0') fit();
  });

  if (kind === 'work') {
    const src = params.get('src') ?? '';
    let w = Number(params.get('w')) || 0, h = Number(params.get('h')) || 0;
    const img = el('img', { class: 'ref-img', alt: '', draggable: 'false', decoding: 'async' });
    world.append(img);
    const place = () => {
      Object.assign(img.style, { width: `${w}px`, height: `${h}px` });
      content = { x: 0, y: 0, w, h };
      fit();
    };
    img.addEventListener('load', () => {
      if (!w || !h) {
        w = img.naturalWidth;
        h = img.naturalHeight;
      }
      place();
      logInfo(`[参考小窗] 一幅画已显示 ${img.naturalWidth}×${img.naturalHeight}`);
    });
    img.addEventListener('error', () => {
      root.classList.add('is-broken');
      logInfo(`[参考小窗] 图片读不了 ${src}`);
    });
    if (w && h) place();
    if (src) img.src = src;
    else root.classList.add('is-broken');
    return;
  }

  const id = params.get('id') ?? '';
  const store = createLibraryStore();
  let first = true;
  const load = async () => {
    const data = parseBoards((await store.load()).boards);
    const b = data.boards.find((x) => x.id === id);
    if (!b) {
      root.classList.add('is-broken');
      logInfo(`[参考小窗] 找不到情绪板 ${id}`);
      return;
    }
    renderBoard(world, b);
    content = contentBounds(b.items, b.marks);
    if (first) {
      first = false;
      fit();
      logInfo(`[参考小窗] 情绪板「${b.name}」${b.items.length} 张`);
    }
  };
  onBoardsSaved(() => void load());
  await load();
}

function edgeAt(x: number, y: number): ResizeDir | null {
  const w = window.innerWidth, h = window.innerHeight;
  const n = y < EDGE, s = y > h - EDGE, wv = x < EDGE, e = x > w - EDGE;
  if (n && wv) return 'NorthWest';
  if (n && e) return 'NorthEast';
  if (s && wv) return 'SouthWest';
  if (s && e) return 'SouthEast';
  if (n) return 'North';
  if (s) return 'South';
  if (wv) return 'West';
  if (e) return 'East';
  return null;
}

const CURSOR: Record<ResizeDir, string> = {
  North: 'ns-resize', South: 'ns-resize', East: 'ew-resize', West: 'ew-resize',
  NorthEast: 'nesw-resize', SouthWest: 'nesw-resize', NorthWest: 'nwse-resize', SouthEast: 'nwse-resize',
};

function renderBoard(world: HTMLElement, b: Board): void {
  const nodes: HTMLElement[] = [];
  for (const it of b.items) {
    const canvas = el('span', { class: 'art-canvas' });
    const node = el('div', { class: 'ref-photo' }, [canvas]);
    Object.assign(node.style, { left: `${it.x}px`, top: `${it.y}px`, width: `${it.w}px`, height: `${it.h}px` });
    node.style.setProperty('--ring', groupColor(b, it.group));
    const pseudo: Work = { id: it.id, title: it.title, date: '', series: '', bg: it.color ?? '#808080', shapes: it.shapes };
    fillArt(canvas, pseudo, undefined);
    nodes.push(node);
    if (it.path && isTauri()) {
      void makeThumbnail(it.path, it.mtime ?? 0, it.size ?? 0)
        .then((r) => fillArt(canvas, pseudo, assetUrl(r.path)))
        .catch(() => {});
    }
  }
  world.replaceChildren(...nodes);
  if (b.marks?.length) paintMarksStatic(world, b.marks);
}
