// Reduce transparency preference

import { onPrefsChange, prefs, setPref } from './prefs';

const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-transparency: reduce)') : null;

export const systemReducesTransparency = (): boolean => !!query?.matches;

export function resolveReduced(pref: boolean | null, system: boolean): boolean {
  return pref ?? system;
}

export const transparencyReduced = (): boolean => resolveReduced(prefs().reduceTransparency, systemReducesTransparency());

export function toggleReduceTransparency(): void {
  setPref('reduceTransparency', !transparencyReduced());
}

function apply(): void {
  const root = document.documentElement;
  if (transparencyReduced()) root.dataset.transparency = 'reduced';
  else delete root.dataset.transparency;
}

export function initTransparency(): void {
  apply();
  query?.addEventListener('change', apply);
  onPrefsChange(apply);
}
