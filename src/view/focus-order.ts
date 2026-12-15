// Keyboard focus order fixes

const FOCUSABLE = 'button, input, select, textarea, [tabindex]';

function tabbables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !(el as HTMLButtonElement).disabled &&
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== 'hidden',
  );
}

export interface FocusOrderOptions {
  thumbs: () => HTMLElement[];
  after: HTMLElement;
}

export function installFocusOrder(root: HTMLElement, opts: FocusOrderOptions): void {
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
    const thumbs = opts.thumbs();
    if (thumbs.length === 0) return;
    const set = new Set(thumbs);
    const order = tabbables(root).filter((el) => !set.has(el));
    const k = order.indexOf(opts.after);
    if (k < 0) return;
    order.splice(k + 1, 0, ...thumbs);
    const i = order.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const j = i + (e.shiftKey ? -1 : 1);
    if (j < 0 || j >= order.length) return;
    e.preventDefault();
    order[j].focus();
  });
}
