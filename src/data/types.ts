// Core data types

export interface Shape {
  l: number;
  t: number;
  w: number;
  h: number;
  c: string;
  r: string;
  rot: number;
}

export interface Series {
  id: string;
  name: string;
  color: string;
}

export interface Work {
  id: string;
  title: string;
  customTitle?: string;
  date: string;
  ts?: number;
  series: string;
  bg: string;
  shapes?: Shape[];
  path?: string;
  mtime?: number;
  size?: number;
  fileName?: string;
  raw?: string;
  width?: number;
  height?: number;
  thumb?: string;
  broken?: boolean;
  rating?: number;
  swatches?: { hex: string; share: number }[];
  subjectSwatches?: { hex: string; share: number }[];
  pair?: string;
}

export interface Library {
  works: Work[];
  series: Series[];
}
