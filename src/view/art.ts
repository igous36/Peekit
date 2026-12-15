// Artwork content: placeholders and images

import type { Work } from '../data/types';
import { t } from '../i18n';
import { el } from './dom';
import { color } from '../tokens';

export function artKey(work: Work, src: string | undefined): string {
  return `${work.id}|${src ?? ''}|${work.broken ? 'x' : ''}|${work.bg}`;
}

export function fillArt(canvas: HTMLElement, work: Work, src: string | undefined, onError?: () => void): void {
  canvas.replaceChildren();
  if (work.broken) {
    canvas.style.background = 'var(--color-chip)';
    canvas.append(el('span', { class: 'art-broken', 'data-i18n': 'card.broken' }, [t('card.broken')]));
    return;
  }
  canvas.style.background = work.bg === color['color-chip'] ? 'var(--color-chip)' : work.bg;
  if (src) {
    const img = el('img', { src, alt: '', draggable: 'false', decoding: 'async' });
    if (onError) img.addEventListener('error', onError, { once: true });
    canvas.append(img);
    return;
  }
  for (const s of work.shapes ?? []) {
    const span = el('span');
    const st = span.style;
    st.left = `${s.l}%`;
    st.top = `${s.t}%`;
    st.width = `${s.w}%`;
    st.height = `${s.h}%`;
    st.borderRadius = s.r;
    st.background = s.c;
    if (s.rot) st.transform = `rotate(${s.rot}deg)`;
    canvas.append(span);
  }
}
