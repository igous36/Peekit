// Pinned reference window

import { invoke, isTauri } from '@tauri-apps/api/core';
import { t, type MessageKey } from '../i18n';
import {
  el, svgIcon, ICON_ACTUAL, ICON_CHECK, ICON_CLICK_THROUGH, ICON_CLOSE, ICON_FIT, ICON_FLIP, ICON_FLIP_V, ICON_GRAY, ICON_LOCATE,
  ICON_LOCK, ICON_MENU, ICON_PIN, ICON_PIP, ICON_RATIO, ICON_ROTATE, type Icon,
} from '../view/dom';
import { ContextMenu, type CtxItem } from '../view/context-menu';
import { fillArt } from '../view/art';
import { createLibraryStore } from '../data/persist';
import { groupColor, parseBoards, type Board } from '../data/boards';
import { paintMarksStatic } from '../view/board/board-marks';
import { contentBounds } from '../engine/marks';
import { assetUrl, logInfo, makeThumbnail, onBoardsSaved, sendRefRequest, type RefRequest } from '../data/tauri-io';
import { clamp } from '../engine/math';
import { aspectWindow, fitView, panView, viewTransform, zoomView, Z_MAX, type Box, type View } from '../engine/ref-view';
import type { Work } from '../data/types';

const BAR_IDLE = 1600;
const EDGE = 6;
const OPACITY_MIN = 15;
const RELEASE_KEY = 'Ctrl+Alt+T';
const THROUGH_SEEN = 'peekit:ref-through-seen';
const BADGE_LOUD = 5000;

type ResizeDir = 'North' | 'South' | 'East' | 'West' | 'NorthEast' | 'NorthWest' | 'SouthEast' | 'SouthWest';

async function win() {
  const m = await import('@tauri-apps/api/window');
  return m.getCurrentWindow();
}

export async function bootReference(params: URLSearchParams, mount: HTMLElement): Promise<void> {
  document.documentElement.classList.add('is-ref');
  const kind = params.get('ref') === 'board' ? 'board' : 'work';
  const native = params.get('native') === '1' && isTauri();
  if (native) document.documentElement.classList.add('is-native-alpha');
  const title = params.get('title') ?? '';
  const key = params.get('key') ?? '';
  document.title = `Peekit · ${title}`;

  const view = el('div', { class: 'ref-view' });
  const world = el('div', { class: 'ref-world' });
  view.append(world);

  const name = el('span', { class: 'ref-title', 'data-tauri-drag-region': '' }, [title]);
  const opacity = el('input', { type: 'range', min: OPACITY_MIN, max: 100, value: 100, class: 'ref-opacity', 'aria-label': t('ref.opacity'), title: t('ref.opacity') });
  const button = (icon: Icon, label: string, pressed?: boolean) => {
    const b = el('button', { type: 'button', class: `ref-btn${pressed ? ' is-on' : ''}`, 'aria-label': label, title: label }, [svgIcon(icon, 15)]);
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
    return b;
  };
  const withKey = (k: MessageKey, letter: string) => t('check.withKey', { name: t(k), key: letter });
  const flip = button(ICON_FLIP, withKey('check.flip', 'H'), false);
  const pin = button(ICON_PIN, withKey('ref.pin', 'P'), true);
  const more = button(ICON_MENU, t('ref.more'));
  const close = button(ICON_CLOSE, t('ref.close'));
  const bar = el('div', { class: 'ref-bar', 'data-tauri-drag-region': '' }, [name, opacity, flip, pin, more, close]);
  const notice = el('div', { class: 'ref-notice', role: 'status', 'aria-live': 'polite' });
  const badge = el('div', { class: 'ref-through', role: 'status', hidden: true }, [
    svgIcon(ICON_CLICK_THROUGH, 14),
    el('span', {}, [t('ref.clickThroughBadge')]),
    el('kbd', { class: 'ref-kbd' }, [RELEASE_KEY]),
  ]);
  const root = el('div', { class: `ref ref--${kind}` }, [view, bar, notice, badge]);
  const menu = new ContextMenu();
  menu.root.classList.add('ref-menu');
  mount.replaceChildren(root, menu.root);

  const s = { opacity: 1, clickThrough: false, pinned: true, locked: false, gray: false };
  let v: View = { x: 0, y: 0, z: 1, rot: 0, fx: 1, fy: 1 };
  let fitted = true;
  let content: Box = { x: 0, y: 0, w: 1, h: 1 };

  const applyWindow = () => {
    if (!isTauri()) {
      root.style.opacity = String(s.opacity);
      return;
    }
    if (!native) root.style.opacity = String(s.opacity);
    void invoke('ref_window_state', { opacity: native ? s.opacity : 1, clickThrough: s.clickThrough }).catch((err) =>
      logInfo(`[参考小窗] 设置窗口状态失败 ${String(err)}`),
    );
  };

  let noticeTimer = 0;
  const say = (msg: string, ms = 2600) => {
    notice.textContent = msg;
    notice.classList.add('is-shown');
    window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => notice.classList.remove('is-shown'), ms);
  };

  const setOpacity = (pct: number) => {
    const p = Math.round(clamp(pct, OPACITY_MIN, 100));
    opacity.value = String(p);
    s.opacity = p / 100;
    applyWindow();
  };
  opacity.addEventListener('input', () => setOpacity(Number(opacity.value)));

  const setPressed = (b: HTMLElement, on: boolean) => {
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('is-on', on);
  };

  const togglePin = async () => {
    s.pinned = !s.pinned;
    setPressed(pin, s.pinned);
    if (isTauri()) {
      await (await win()).setAlwaysOnTop(s.pinned);
      applyWindow();
    }
  };
  const toggleLock = () => {
    s.locked = !s.locked;
    root.classList.toggle('is-locked', s.locked);
    for (const n of [bar, name]) {
      if (s.locked) n.removeAttribute('data-tauri-drag-region');
      else n.setAttribute('data-tauri-drag-region', '');
    }
    say(t(s.locked ? 'ref.lockedOn' : 'ref.lockedOff'), 1600);
  };
  let badgeTimer = 0;
  const setClickThrough = (on: boolean) => {
    if (s.clickThrough === on) return;
    s.clickThrough = on;
    root.classList.toggle('is-through', on);
    applyWindow();
    window.clearTimeout(badgeTimer);
    badge.hidden = !on;
    badge.classList.remove('is-quiet');
    if (on) badgeTimer = window.setTimeout(() => badge.classList.add('is-quiet'), BADGE_LOUD);
    else say(t('ref.clickThroughOff'), 1600);
  };
  const askClickThrough = () => {
    if (s.clickThrough) {
      setClickThrough(false);
      return;
    }
    if (localStorage.getItem(THROUGH_SEEN)) {
      setClickThrough(true);
      return;
    }
    const ok = el('button', { type: 'button', class: 'ref-intro-btn is-primary' }, [t('ref.clickThroughStart')]);
    const cancel = el('button', { type: 'button', class: 'ref-intro-btn' }, [t('pop.cancel')]);
    const keyCap = el('kbd', { class: 'ref-kbd' }, [RELEASE_KEY]);
    const card = el('div', { class: 'ref-intro', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('ref.clickThrough') }, [
      el('div', { class: 'ref-intro-title' }, [svgIcon(ICON_CLICK_THROUGH, 16), t('ref.clickThrough')]),
      el('p', { class: 'ref-intro-text' }, [t('ref.clickThroughIntro')]),
      el('p', { class: 'ref-intro-key' }, [t('ref.clickThroughExit'), keyCap]),
      el('div', { class: 'ref-intro-actions' }, [cancel, ok]),
    ]);
    const done = (go: boolean) => {
      card.remove();
      if (!go) return;
      localStorage.setItem(THROUGH_SEEN, '1');
      setClickThrough(true);
    };
    ok.addEventListener('click', () => done(true));
    cancel.addEventListener('click', () => done(false));
    card.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') done(false);
    });
    root.append(card);
    ok.focus();
  };
  const closeWindow = async () => {
    if (isTauri()) await (await win()).close();
    else window.close();
  };

  pin.addEventListener('click', () => void togglePin());
  close.addEventListener('click', () => void closeWindow());

  const paint = () => {
    world.style.transform = viewTransform(v, view.clientWidth, view.clientHeight);
  };
  const fit = () => {
    v = kind === 'board' ? fitView(v, content, view.clientWidth, view.clientHeight, 20, 4) : fitView(v, content, view.clientWidth, view.clientHeight, 0, Z_MAX);
    fitted = true;
    paint();
  };
  const actualSize = () => {
    const vw = view.clientWidth, vh = view.clientHeight;
    v = zoomView(v, kind === 'work' ? 1 / (window.devicePixelRatio || 1) : 1, vw / 2, vh / 2, vw, vh);
    fitted = false;
    paint();
  };
  const toggleFlip = (axis: 'x' | 'y') => {
    v = axis === 'x' ? { ...v, fx: -v.fx } : { ...v, fy: -v.fy };
    setPressed(flip, v.fx < 0);
    paint();
  };
  const rotate = () => {
    v = { ...v, rot: (v.rot + 1) % 4 };
    if (fitted) fit();
    else paint();
  };
  const toggleGray = () => {
    s.gray = !s.gray;
    root.classList.toggle('is-gray', s.gray);
  };
  const fitWindow = async () => {
    if (!isTauri() || content.w <= 0 || content.h <= 0) return;
    const side = v.rot % 2 === 1;
    const aspect = side ? content.h / content.w : content.w / content.h;
    const size = aspectWindow(window.innerWidth, window.innerHeight, aspect);
    const { LogicalSize } = await import('@tauri-apps/api/dpi');
    fitted = true;
    await (await win()).setSize(new LogicalSize(size.w, size.h));
  };
  flip.addEventListener('click', () => toggleFlip('x'));

  let idle = 0;
  const wake = () => {
    root.classList.add('show-bar');
    window.clearTimeout(idle);
    idle = window.setTimeout(() => {
      if (!bar.matches(':hover') && !menu.isOpen) root.classList.remove('show-bar');
    }, BAR_IDLE);
  };
  root.addEventListener('pointermove', wake);
  root.addEventListener('pointerleave', () => {
    if (!menu.isOpen) root.classList.remove('show-bar');
  });

  root.addEventListener('pointerdown', async (e) => {
    const dir = s.locked ? null : edgeAt(e.clientX, e.clientY);
    if (!dir || e.button !== 0 || !isTauri()) return;
    e.preventDefault();
    e.stopPropagation();
    await (await win()).startResizeDragging(dir as never);
  }, true);
  root.addEventListener('pointermove', (e) => {
    const dir = s.locked ? null : edgeAt(e.clientX, e.clientY);
    root.style.cursor = dir ? CURSOR[dir] : '';
  });

  view.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.altKey) {
      setOpacity(Number(opacity.value) + (e.deltaY < 0 ? 5 : -5));
      say(`${t('ref.opacity')} ${opacity.value}%`, 900);
      return;
    }
    const r = view.getBoundingClientRect();
    const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
    v = zoomView(v, v.z * k, e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    fitted = false;
    paint();
  }, { passive: false });
  let drag: { id: number; x: number; y: number; v: View } | null = null;
  view.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, v };
    view.setPointerCapture(e.pointerId);
    root.classList.add('is-panning');
  });
  view.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (fitted && Math.hypot(dx, dy) < 3) return;
    v = panView(drag.v, dx, dy);
    fitted = false;
    paint();
  });
  const end = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.id) drag = null;
    root.classList.remove('is-panning');
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  view.addEventListener('dblclick', fit);
  new ResizeObserver(() => {
    if (fitted) fit();
    else paint();
  }).observe(view);

  const request = (r: RefRequest) => void sendRefRequest(r).catch((err) => logInfo(`[参考小窗] 发给主窗口失败 ${String(err)}`));
  const check = (on: boolean, icon: Icon) => (on ? ICON_CHECK : icon);
  const openMenu = (x: number, y: number, itemId?: string) => {
    const items: CtxItem[] = [];
    const photo = itemId ? board?.items.find((it) => it.id === itemId) : undefined;
    items.push({ caption: photo?.title ?? title });
    if (photo && board) {
      items.push(
        { label: t('ref.pinItem'), icon: ICON_PIP, run: () => request({ verb: 'pin', board: board!.id, item: photo.id }) },
        { label: t('ref.locate'), icon: ICON_LOCATE, run: () => request({ verb: 'locate', board: board!.id, item: photo.id }) },
        'divider',
      );
    } else if (kind === 'work' && key) {
      items.push({ label: t('ref.locate'), icon: ICON_LOCATE, run: () => request({ verb: 'locate', key }) }, 'divider');
    }
    items.push({ label: t('ref.fit'), icon: ICON_FIT, trail: '0', run: fit });
    if (kind === 'work') items.push({ label: t('ref.actual'), icon: ICON_ACTUAL, trail: '1', run: actualSize });
    if (isTauri()) items.push({ label: t('ref.fitWindow'), icon: ICON_RATIO, trail: 'W', run: () => void fitWindow() });
    items.push(
      'divider',
      { label: t('check.flip'), icon: check(v.fx < 0, ICON_FLIP), trail: 'H', run: () => toggleFlip('x') },
      { label: t('ref.flipV'), icon: check(v.fy < 0, ICON_FLIP_V), trail: 'V', run: () => toggleFlip('y') },
      { label: t('ref.rotate'), icon: ICON_ROTATE, trail: 'R', run: rotate },
      { label: t('check.gray'), icon: check(s.gray, ICON_GRAY), trail: 'G', run: toggleGray },
    );
    if (isTauri()) {
      items.push(
        'divider',
        { label: t('ref.pin'), icon: check(s.pinned, ICON_PIN), trail: 'P', run: () => void togglePin() },
        { label: t('ref.lock'), icon: check(s.locked, ICON_LOCK), trail: 'L', run: toggleLock },
        { label: t('ref.clickThrough'), icon: ICON_CLICK_THROUGH, trail: 'T', run: askClickThrough },
      );
    }
    items.push('divider', { label: t('ref.close'), icon: ICON_CLOSE, run: () => void closeWindow() });
    menu.show(items, x, y, t('ctx.label', { name: photo?.title ?? title }), () => wake());
  };
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const hit = (e.target as Element | null)?.closest<HTMLElement>('.ref-photo');
    openMenu(e.clientX, e.clientY, hit?.dataset.id);
  });
  more.addEventListener('click', () => {
    const r = more.getBoundingClientRect();
    openMenu(r.right - 220, r.bottom + 4);
  });

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || menu.isOpen) return;
    const k = e.key.toLowerCase();
    if (k === 'h') toggleFlip('x');
    else if (k === 'v') toggleFlip('y');
    else if (k === 'r') rotate();
    else if (k === 'g') toggleGray();
    else if (k === '0') fit();
    else if (k === '1' && kind === 'work') actualSize();
    else if (k === 'w') void fitWindow();
    else if (k === 'p') void togglePin();
    else if (k === 'l') toggleLock();
    else if (k === 't') askClickThrough();
    else return;
    e.preventDefault();
  });

  if (isTauri()) {
    const m = await import('@tauri-apps/api/event');
    void m.listen('peekit:ref-release', () => setClickThrough(false));
    const w = await win();
    void w.onFocusChanged(({ payload: focused }) => {
      applyWindow();
      if (focused && s.clickThrough) {
        window.clearTimeout(badgeTimer);
        badge.classList.remove('is-quiet');
        badgeTimer = window.setTimeout(() => badge.classList.add('is-quiet'), BADGE_LOUD);
      }
    });
    void w.onResized(() => applyWindow());
  }

  let board: Board | undefined;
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
    board = b;
    renderBoard(world, b);
    content = contentBounds(b.items, b.marks);
    if (first) {
      first = false;
      fit();
      logInfo(`[参考小窗] 情绪板「${b.name}」${b.items.length} 张`);
    } else if (fitted) fit();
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
    const node = el('div', { class: 'ref-photo', 'data-id': it.id }, [canvas]);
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
