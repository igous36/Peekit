// Design tokens

export const color = {
  'color-bg': '#D5D5D3',
  'color-surface': '#FFFFFF',
  'color-text': '#161616',
  'color-text-secondary': '#5C5C5C',
  'color-text-on-bg': '#3D3D3D',
  'color-divider': '#EDEDEB',
  'color-chip': '#F2F2F0',
  'color-input-bg': '#FAFAF9',
  'color-input-border': '#D4D4D2',
  'color-dashed': '#A8A8A6',
  'color-accent': '#F2D000',
  'color-tick-current': '#161616',
  'color-tick-series': '#6B6B69',
  'color-tick-other': '#BDBDBB',
  'color-timeline-line': '#E4E4E2',
  'color-meter-track': 'rgba(22,22,22,0.12)',
  'color-window-btn-hover': 'rgba(255,255,255,0.7)',
  'color-fullscreen-bg': '#0F0F0F',
  'color-text-on-dark': 'rgba(255,255,255,0.72)',
  'color-window-btn-hover-dark': 'rgba(255,255,255,0.14)',
  'color-on-dark-strong': '#FFFFFF',
  'color-on-dark-ink': '#161616',
  'color-zoom-badge': 'rgba(20,20,20,0.66)',
  'color-drop-scrim': 'rgba(213,213,211,0.6)',
  'color-art-edge': 'rgba(255,255,255,0.35)',
  'color-thumb-edge': 'rgba(255,255,255,0.4)',
  'color-scrim': 'rgba(22,22,22,0.28)',
  'color-switch-day': '#ECEAE4',
  'color-switch-night': '#2E2F33',
  'color-switch-sun': '#E2B667',
  'color-switch-moon': '#EEEAE0',
  'color-counter': '#3D8BFF',
  'color-counter-track': 'rgba(0,0,0,0.13)',
  'color-board-dot': 'rgba(22,22,22,0.17)',
  'color-board-dot-major': 'rgba(22,22,22,0.28)',
  'color-board-select': '#3D8BFF',
  'color-board-shadow': 'rgba(38,30,12,0.34)',
  'color-pick-scrim': 'rgba(213,213,211,0.40)',
  'color-pick-tile': 'rgba(255,255,255,0.40)',
  'color-pick-tile-border': 'rgba(255,255,255,0.78)',
  'color-mark-ink': '#2A2A2A',
  'color-danger': '#C53929',
  'color-danger-bg': 'rgba(197,57,41,0.08)',
} as const;

export type ColorToken = keyof typeof color;

export const colorDark: Record<ColorToken, string> = {
  'color-bg': '#1C1C1D',
  'color-surface': '#2B2B2D',
  'color-text': '#F2F2F0',
  'color-text-secondary': '#A6A6A3',
  'color-text-on-bg': '#C8C8C5',
  'color-divider': '#3A3A3C',
  'color-chip': '#38383A',
  'color-input-bg': '#242426',
  'color-input-border': '#4A4A4D',
  'color-dashed': '#6E6E6B',
  'color-accent': '#F2D000',
  'color-tick-current': '#F2F2F0',
  'color-tick-series': '#9E9E9B',
  'color-tick-other': '#5C5C5A',
  'color-timeline-line': '#3A3A3C',
  'color-meter-track': 'rgba(255,255,255,0.16)',
  'color-window-btn-hover': 'rgba(255,255,255,0.10)',
  'color-fullscreen-bg': '#0F0F0F',
  'color-text-on-dark': 'rgba(255,255,255,0.72)',
  'color-window-btn-hover-dark': 'rgba(255,255,255,0.14)',
  'color-on-dark-strong': '#FFFFFF',
  'color-on-dark-ink': '#161616',
  'color-zoom-badge': 'rgba(20,20,20,0.66)',
  'color-drop-scrim': 'rgba(28,28,29,0.6)',
  'color-art-edge': 'rgba(255,255,255,0.08)',
  'color-thumb-edge': 'rgba(255,255,255,0.10)',
  'color-scrim': 'rgba(0,0,0,0.5)',
  'color-switch-day': '#CFCBC3',
  'color-switch-night': '#1A1A1C',
  'color-switch-sun': '#E2B667',
  'color-switch-moon': '#EEEAE0',
  'color-counter': '#3D8BFF',
  'color-counter-track': 'rgba(255,255,255,0.16)',
  'color-board-dot': 'rgba(255,255,255,0.12)',
  'color-board-dot-major': 'rgba(255,255,255,0.22)',
  'color-board-select': '#5B9DFF',
  'color-board-shadow': 'rgba(0,0,0,0.62)',
  'color-pick-scrim': 'rgba(20,20,21,0.50)',
  'color-pick-tile': 'rgba(255,255,255,0.07)',
  'color-pick-tile-border': 'rgba(255,255,255,0.16)',
  'color-mark-ink': '#ECEBE7',
  'color-danger': '#F26B5B',
  'color-danger-bg': 'rgba(242,107,91,0.14)',
};

export const seriesPalette = ['#C27F4B', '#5FA3C9', '#8E6FB0', '#C2577A'] as const;

export const seriesPresets = [
  { key: 'clay', hex: '#C27F4B' },
  { key: 'mist', hex: '#5FA3C9' },
  { key: 'wisteria', hex: '#8E6FB0' },
  { key: 'rose', hex: '#C2577A' },
  { key: 'mustard', hex: '#C4A24F' },
  { key: 'moss', hex: '#7F9A62' },
  { key: 'sage', hex: '#8AA597' },
  { key: 'teal', hex: '#4F8080' },
  { key: 'slate', hex: '#6E8299' },
  { key: 'brick', hex: '#B0614B' },
  { key: 'blush', hex: '#C49A9A' },
  { key: 'stone', hex: '#A0958A' },
] as const;
export const UNASSIGNED_COLOR = '#A3A3A3';

export const GLASS_STRENGTH = 0.5;

export const glass = {
  'glass-fill': (strength = GLASS_STRENGTH) => `rgba(255,255,255,${round3(0.08 + strength * 0.12)})`,
  'glass-blur': (strength = GLASS_STRENGTH) => `blur(${Math.round(12 + strength * 20)}px) saturate(140%)`,
  'glass-border': '1px solid rgba(255,255,255,0.5)',
  'glass-highlight': 'inset 0 1px 0 rgba(255,255,255,0.55), 0 1px 2px rgba(0,0,0,0.03)',
} as const;

export const glassDark = {
  'glass-fill': (strength = GLASS_STRENGTH) => `rgba(255,255,255,${round3(0.02 + strength * 0.06)})`,
  'glass-border': '1px solid rgba(255,255,255,0.10)',
  'glass-highlight': 'inset 0 1px 0 rgba(255,255,255,0.10), 0 1px 2px rgba(0,0,0,0.25)',
} as const;

export const radius = {
  'radius-tile': '10px',
  'radius-tile-u': 1.16,
  'radius-input': '12px',
  'radius-art': '14px',
  'radius-panel': '24px',
  'radius-pill': '999px',
  'radius-menu': '16px',
} as const;

export const CORNER_K = 1.5;

export function cornerScale(k: number): number {
  const n = 2 ** k;
  return (1 - Math.SQRT1_2) / (1 - 2 ** (-1 / n));
}

export const shadow = {
  'shadow-art-center': '0 36px 70px -12px rgba(38,30,12,0.30), 0 8px 18px rgba(0,0,0,0.13)',
  'shadow-art-side': '0 22px 46px -12px rgba(38,30,12,0.16), 0 8px 18px rgba(0,0,0,0.07)',
  'shadow-thumb': '0 18px 32px -14px rgba(38,30,12,0.3), 0 4px 10px rgba(0,0,0,0.08)',
  'shadow-thumb-hover': '0 26px 40px -14px rgba(38,30,12,0.38), 0 6px 14px rgba(0,0,0,0.12)',
  'shadow-panel': '0 24px 48px -18px rgba(38,30,12,0.28), 0 2px 6px rgba(0,0,0,0.06)',
  'shadow-timeline': '0 20px 40px -18px rgba(38,30,12,0.3), 0 2px 6px rgba(0,0,0,0.06)',
  'shadow-pill': '0 18px 36px -16px rgba(38,30,12,0.3), 0 2px 6px rgba(0,0,0,0.06)',
  'shadow-indicator': '0 0 0 3px #FFFFFF, 0 2px 8px rgba(120,90,0,0.35)',
} as const;

export const shadowDark: Record<keyof typeof shadow, string> = {
  'shadow-art-center': '0 36px 70px -12px rgba(0,0,0,0.6), 0 8px 18px rgba(0,0,0,0.4)',
  'shadow-art-side': '0 22px 46px -12px rgba(0,0,0,0.45), 0 8px 18px rgba(0,0,0,0.3)',
  'shadow-thumb': '0 18px 32px -14px rgba(0,0,0,0.6), 0 4px 10px rgba(0,0,0,0.35)',
  'shadow-thumb-hover': '0 26px 40px -14px rgba(0,0,0,0.7), 0 6px 14px rgba(0,0,0,0.4)',
  'shadow-panel': '0 24px 48px -18px rgba(0,0,0,0.65), 0 2px 6px rgba(0,0,0,0.35), inset 0 0 0 1px rgba(255,255,255,0.06)',
  'shadow-timeline': '0 20px 40px -18px rgba(0,0,0,0.65), 0 2px 6px rgba(0,0,0,0.35), inset 0 0 0 1px rgba(255,255,255,0.06)',
  'shadow-pill': '0 18px 36px -16px rgba(0,0,0,0.65), 0 2px 6px rgba(0,0,0,0.35), inset 0 0 0 1px rgba(255,255,255,0.06)',
  'shadow-indicator': '0 0 0 3px #2B2B2D, 0 2px 8px rgba(0,0,0,0.5)',
};

const SANS = "Inter, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
const MONO = "'JetBrains Mono', ui-monospace, Consolas, Menlo, monospace";
const SANS_VAR = 'var(--font-family-sans)';

export const font = {
  'font-family-sans': SANS,
  'font-family-mono': MONO,
  'font-title': `600 26px/1.2 ${SANS_VAR}`,
  'font-series': `600 14px/1.2 ${SANS_VAR}`,
  'font-label': `500 13px/1.2 ${SANS_VAR}`,
  'font-body': `400 14px/1.7 ${SANS_VAR}`,
  'font-input': `400 15px/1.2 ${SANS_VAR}`,
  'font-caption': `400 12px/1.4 ${SANS_VAR}`,
  'font-mono': `400 13px/1.4 ${MONO}`,
  'font-mono-year': `400 10px/1 ${MONO}`,
} as const;

export const sansByLang: Record<string, string> = {
  ja: "Inter, 'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Yu Gothic UI', 'Meiryo UI', Meiryo, 'Noto Sans JP', sans-serif",
  'zh-TW': "Inter, 'PingFang TC', 'Microsoft JhengHei UI', 'Microsoft JhengHei', 'Noto Sans TC', sans-serif",
  ko: "Inter, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif",
};

export const spring = {
  follow: [900, 60],
  settleStandard: [170, 22],
  settleSoft: [120, 22],
  settleSnappy: [300, 28],
  press: [320, 32],
  reducedMotion: [300, 35],
  magnify: [260, 32],
  fsZoom: [640, 51],
  lift: [760, 52],
  liftScale: [360, 34],
  liftTilt: [300, 34],
  pickTile: [240, 22],
  pickHover: [420, 28],
  boardCam: [320, 36],
  boardItem: [300, 30],
  boardMagnet: [520, 40],
  boardOpen: [200, 26],
} as const;

export const wordmarkWrite = {
  delay: 200,
  ease: 'cubic-bezier(0.42, 0, 0.38, 1)',
  crossEase: 'ease-out',
  dotEase: 'cubic-bezier(0.3, 1.6, 0.5, 1)',
  peekit: { main: [0, 1050], dot: [1080, 200], cross: [1180, 200] },
  moodBoards: { mood: [0, 540], boards: [590, 660] },
} as const;

export const stage = {
  artW: 44.8,
  artH: 56,
  artMaxW: 64,
  artMaxH: 56,
  gridCols: 8,
  gridRows: 5,
  tile: 15,
  tileGap: 0.8,
  thumbW: 21,
  thumbH: 26,
  headerBottom: 38.5,
} as const;

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export const DARK_SCOPES = [
  ':root[data-theme="dark"]',
  '.app.is-fullscreen .menu-panel',
  '.app.is-fullscreen .ctx-menu',
  '.app.is-fullscreen .about-dialog',
  '.app.is-fullscreen .popover',
  '.app.is-fullscreen .palette',
] as const;

function declarations(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `--${k}:${v};`)
    .join('');
}

export function tokenCss(): string {
  const light: Record<string, string> = { ...color, ...shadow, ...font };
  light['glass-fill'] = glass['glass-fill']();
  light['glass-blur'] = glass['glass-blur']();
  light['glass-border'] = glass['glass-border'];
  light['glass-highlight'] = glass['glass-highlight'];
  for (const [k, v] of Object.entries(radius)) if (typeof v === 'string') light[k] = v;
  light['corner-shape'] = `superellipse(${CORNER_K})`;
  light['corner-scale'] = cornerScale(CORNER_K).toFixed(4);
  const dark: Record<string, string> = { ...colorDark, ...shadowDark };
  dark['glass-fill'] = glassDark['glass-fill']();
  dark['glass-border'] = glassDark['glass-border'];
  dark['glass-highlight'] = glassDark['glass-highlight'];
  const langFonts = Object.entries(sansByLang)
    .map(([l, f]) => `:root:lang(${l}){--font-family-sans:${f};}`)
    .join('\n');
  return `:root{${declarations(light)}}\n${DARK_SCOPES.join(',')}{${declarations(dark)}}\n${langFonts}`;
}

let tokenSheet: CSSStyleSheet | null = null;

export function applyTokens(doc: Document = document): void {
  if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in doc) {
    if (!tokenSheet) {
      tokenSheet = new CSSStyleSheet();
      doc.adoptedStyleSheets = [tokenSheet, ...doc.adoptedStyleSheets];
    }
    tokenSheet.replaceSync(tokenCss());
    return;
  }
  let style = doc.getElementById('peekit-tokens');
  if (!style) {
    style = doc.createElement('style');
    style.id = 'peekit-tokens';
    doc.head.prepend(style);
  }
  style.textContent = tokenCss();
}

export function tokensApplied(doc: Document = document): boolean {
  return getComputedStyle(doc.documentElement).getPropertyValue('--color-bg').trim() !== '';
}
