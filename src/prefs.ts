// User preferences

export interface Prefs {
  wheelFlip: boolean;
  wheelFullscreen: boolean;
  autoUpdate: boolean;
  reduceTransparency: boolean | null;
}

export const DEFAULT_PREFS: Prefs = { wheelFlip: false, wheelFullscreen: true, autoUpdate: true, reduceTransparency: null };

const KEY = 'peekit:prefs';
const listeners = new Set<(p: Prefs) => void>();

export function parsePrefs(raw: unknown): Prefs {
  const p = { ...DEFAULT_PREFS };
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    if (typeof o.wheelFlip === 'boolean') p.wheelFlip = o.wheelFlip;
    if (typeof o.wheelFullscreen === 'boolean') p.wheelFullscreen = o.wheelFullscreen;
    if (typeof o.autoUpdate === 'boolean') p.autoUpdate = o.autoUpdate;
    if (typeof o.reduceTransparency === 'boolean') p.reduceTransparency = o.reduceTransparency;
  }
  return p;
}

function load(): Prefs {
  try {
    const s = localStorage.getItem(KEY);
    return parsePrefs(s ? JSON.parse(s) : null);
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

let current: Prefs = load();

export const prefs = (): Readonly<Prefs> => current;

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  if (current[key] === value) return;
  current = { ...current, [key]: value };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
  }
  for (const fn of listeners) fn(current);
}

export function onPrefsChange(fn: (p: Prefs) => void): void {
  listeners.add(fn);
}

export const wheelCanToggleFullscreen = (p: Pick<Prefs, 'wheelFlip' | 'wheelFullscreen'>): boolean => !p.wheelFlip && p.wheelFullscreen;
