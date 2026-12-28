// Shared dropdown behavior

const all = new Set<Dropdown>();

const inCtxMenu = (t: EventTarget | null): boolean => t instanceof Element && !!t.closest('.ctx-menu, .confirm-scrim');

export class Dropdown {
  isOpen = false;
  onBack: (() => boolean) | null = null;

  constructor(
    readonly root: HTMLElement,
    readonly button: HTMLButtonElement,
    readonly panel: HTMLElement,
    private beforeOpen: () => void = () => {},
  ) {
    all.add(this);
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => (this.isOpen ? this.close(false) : this.show(false)));
    button.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.show(true);
      }
    });
    panel.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.isOpen && !this.root.contains(e.target as Node) && !inCtxMenu(e.target)) this.close(false);
      },
      true,
    );
    root.addEventListener('focusout', (e) => {
      if (this.isOpen && e.relatedTarget && !this.root.contains(e.relatedTarget as Node) && !inCtxMenu(e.relatedTarget)) {
        this.close(false);
      }
    });
  }

  items(): HTMLElement[] {
    return [...this.panel.querySelectorAll<HTMLElement>('[role^="menuitem"], .ts-stop[aria-checked="true"], .menu-input')].filter(
      (x) =>
        !x.closest('[hidden], [inert]') &&
        !(x as HTMLButtonElement).disabled &&
        x.getAttribute('aria-disabled') !== 'true' &&
        x.tabIndex >= 0,
    );
  }

  show(focusFirst: boolean): void {
    for (const d of all) if (d !== this) d.close(false);
    this.beforeOpen();
    this.isOpen = true;
    this.root.classList.add('is-open');
    this.button.setAttribute('aria-expanded', 'true');
    if (focusFirst) this.items()[0]?.focus();
  }

  close(restoreFocus: boolean): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.classList.remove('is-open');
    this.button.setAttribute('aria-expanded', 'false');
    if (restoreFocus || this.root.contains(document.activeElement)) this.button.focus({ preventScroll: true });
  }

  focusItem(match?: (el: HTMLElement) => boolean): void {
    const items = this.items();
    (items.find((x) => (match ? match(x) : false)) ?? items[0])?.focus();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement) return;
    const items = this.items();
    const cur = document.activeElement as HTMLElement | null;
    const i = cur ? items.indexOf(cur) : -1;
    const backKey = document.documentElement.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!this.onBack?.()) this.close(true);
    } else if (
      (e.key === backKey || e.key === 'Backspace') &&
      !(e.target instanceof Element && e.target.closest('.theme-switch, .stars')) &&
      this.onBack?.()
    ) {
      e.preventDefault();
      e.stopPropagation();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      items[(i + d + items.length) % items.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
    }
  }
}
