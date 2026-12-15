// Artist checks toolbar

import { t } from '../i18n';
import { CHECK_KEYS, CHECK_KINDS, type CheckKind, type CheckState } from '../engine/checks';
import { el, svgIcon, ICON_BLUR, ICON_FLIP, ICON_GRAY, type Icon } from './dom';

export const CHECK_ICONS: Readonly<Record<CheckKind, Icon>> = { flip: ICON_FLIP, gray: ICON_GRAY, blur: ICON_BLUR };

export class CheckBar {
  readonly root: HTMLElement;
  private buttons = new Map<CheckKind, HTMLButtonElement>();

  constructor(onToggle: (k: CheckKind) => void) {
    this.root = el('div', { class: 'check-bar', role: 'toolbar', 'data-i18n-aria': 'check.bar' });
    for (const k of CHECK_KINDS) {
      const b = el('button', { type: 'button', class: 'check-btn', 'aria-pressed': 'false' }, [svgIcon(CHECK_ICONS[k], 18)]);
      b.addEventListener('click', () => onToggle(k));
      this.buttons.set(k, b);
      this.root.append(b);
    }
    this.relabel();
  }

  set(s: Readonly<CheckState>): void {
    for (const [k, b] of this.buttons) {
      b.classList.toggle('is-on', s[k]);
      b.setAttribute('aria-pressed', String(s[k]));
    }
  }

  relabel(): void {
    for (const [k, b] of this.buttons) {
      const label = t('check.withKey', { name: t(`check.${k}`), key: CHECK_KEYS[k] });
      b.setAttribute('aria-label', label);
      b.title = label;
    }
  }
}
