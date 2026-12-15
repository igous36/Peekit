// Spring and motion state

export interface Motion {
  pos: number;
  posT: number;
  posV: number;
  zoom: number;
  zoomT: number;
  zoomV: number;
  press: number;
  pressV: number;
  ox: number;
  oy: number;
  oxT: number;
  oyT: number;
  hp: number;
  mot: number;
  mag: number;
  magT: number;
  magV: number;
  fs: number;
  fsT: number;
  fsV: number;
  pg: number;
  pgV: number;
  fz: number;
  fzT: number;
  fzV: number;
  fpx: number;
  fpxT: number;
  fpxV: number;
  fpy: number;
  fpyT: number;
  fpyV: number;
}

export function createMotion(pos0: number, zoom0 = 0): Motion {
  return {
    pos: pos0, posT: pos0, posV: 0,
    zoom: zoom0, zoomT: zoom0, zoomV: 0,
    press: 0, pressV: 0,
    ox: 0, oy: 0, oxT: 0, oyT: 0, hp: 0,
    mot: 0,
    mag: 0, magT: 0, magV: 0,
    fs: 0, fsT: 0, fsV: 0,
    pg: 1, pgV: 0,
    fz: 1, fzT: 1, fzV: 0,
    fpx: 0, fpxT: 0, fpxV: 0,
    fpy: 0, fpyT: 0, fpyV: 0,
  };
}
