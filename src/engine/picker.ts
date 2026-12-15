// Mood board picker grid geometry

import { stage } from '../tokens';

export const PICK_PITCH = 17.4;
export const PICK_TILE = 13.2;
export const PICK_TOP = 48;

export type PickRole = 'new' | 'add' | 'board' | 'empty';

export interface PickTile {
  x: number;
  y: number;
  hx: number;
  hy: number;
  size0: number;
  fromStage: boolean;
  dist: number;
  role: PickRole;
  board: number;
  full: boolean;
}

export interface PickLayout {
  tiles: PickTile[];
  size: number;
  pitch: number;
  maxDist: number;
}

const EMERGE_FROM = 0.78;

export function pickerLayout(vw: number, vh: number, u: number, boardCount: number, homeScale = 1): PickLayout {
  const P = PICK_PITCH * u, S = PICK_TILE * u;
  const stagePitch = (stage.tile + stage.tileGap) * u * homeScale, stageSize = stage.tile * u * homeScale;
  const half = Math.max(stage.gridCols / 2, Math.ceil(vw / 2 / P + 0.5));
  const cols = half * 2;
  const halfR = Math.max((stage.gridRows - 1) / 2, Math.ceil(vh / 2 / P));
  const rows = halfR * 2 + 1;
  const colShift = half - stage.gridCols / 2;
  const rowShift = halfR - (stage.gridRows - 1) / 2;
  const tiles: PickTile[] = [];
  let maxDist = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c - (cols - 1) / 2) * P;
      const y = (r - halfR) * P;
      const sc = c - colShift, sr = r - rowShift;
      const fromStage = sc >= 0 && sc < stage.gridCols && sr >= 0 && sr < stage.gridRows;
      const dist = Math.hypot(x, y) / P;
      maxDist = Math.max(maxDist, dist);
      const full =
        Math.abs(x) + S / 2 <= vw / 2 - 8 && Math.abs(y) + S / 2 <= vh / 2 - 8 && y - S / 2 >= -vh / 2 + PICK_TOP;
      let role: PickRole = 'empty';
      if (r === halfR && c === half - 1) role = 'new';
      else if (r === halfR && c === half) role = 'add';
      tiles.push({
        x, y,
        hx: fromStage ? (sc - (stage.gridCols - 1) / 2) * stagePitch : x * EMERGE_FROM,
        hy: fromStage ? (sr - (stage.gridRows - 1) / 2) * stagePitch : y * EMERGE_FROM,
        size0: fromStage ? stageSize : S * 0.45,
        fromStage, dist, role, board: -1, full,
      });
    }
  }
  const slots = tiles
    .filter((t) => t.role === 'empty' && t.full)
    .sort((a, b) => a.dist - b.dist || angle(a) - angle(b));
  for (let i = 0; i < Math.min(boardCount, slots.length); i++) {
    slots[i].role = 'board';
    slots[i].board = i;
  }
  return { tiles, size: S, pitch: P, maxDist };
}

const angle = (t: { x: number; y: number }): number => (Math.atan2(t.x, -t.y) + Math.PI * 2) % (Math.PI * 2);

export function openDelay(t: PickTile, firstOuter: number): number {
  return t.fromStage ? t.dist * 10 : 50 + Math.max(0, t.dist - firstOuter) * 34;
}

export function closeDelay(t: PickTile, maxDist: number): number {
  return Math.max(0, maxDist - t.dist) * 14;
}

export function tileAt(tiles: readonly PickTile[], size: number, pitch: number, px: number, py: number): number {
  const reach = size / 2 + (pitch - size) / 2;
  let best = -1, bd = Infinity;
  tiles.forEach((t, i) => {
    const dx = Math.abs(px - t.x), dy = Math.abs(py - t.y);
    if (dx > reach || dy > reach) return;
    const d = dx + dy;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}
