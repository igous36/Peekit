// Light, dark and system theme

export type ThemePref = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

const KEY = 'peekit:theme';
const listeners: ((t: Theme) => void)[] = [];
const query = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

let pref: ThemePref = readPref();
let applied: Theme | null = null;

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
  }
  return 'system';
}

export function resolveTheme(p: ThemePref, systemDark: boolean): Theme {
  if (p === 'system') return systemDark ? 'dark' : 'light';
  return p;
}

export function themePref(): ThemePref {
  return pref;
}

export function theme(): Theme {
  return resolveTheme(pref, !!query?.matches);
}

export function setThemePref(p: ThemePref): void {
  pref = p;
  try {
    localStorage.setItem(KEY, p);
  } catch {
  }
  apply(true);
}

export function onThemeChange(fn: (t: Theme) => void): void {
  listeners.push(fn);
}

export function initTheme(): void {
  query?.addEventListener('change', () => {
    if (pref === 'system') apply(true);
  });
  apply(false);
}

const reducedMotion = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

function apply(animate: boolean): void {
  const t = theme();
  const root = document.documentElement;
  const commit = () => {
    root.dataset.theme = t;
    root.style.colorScheme = t;
  };
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  if (animate && root.dataset.theme !== t && doc.startViewTransition && !reducedMotion?.matches) {
    root.classList.add('is-theme-fading');
    const done = () => root.classList.remove('is-theme-fading');
    doc.startViewTransition(commit).finished.then(done, done);
  } else {
    commit();
  }
  if (t === applied) return;
  applied = t;
  for (const fn of listeners) fn(t);
}
