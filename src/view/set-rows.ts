// Preview set list rows

import { t } from '../i18n';
import { SET_NAME_MAX } from '../data/sets';
import { el, ICON_COPY, ICON_PENCIL, ICON_TRASH } from './dom';
import type { CtxItem } from './context-menu';
import type { SetInfo } from './menu';

export function setRenameRow(s: SetInfo, finish: (commit: boolean, value: string) => void): HTMLElement {
  const input = el('input', {
    type: 'text', class: 'menu-input', value: s.name, maxlength: SET_NAME_MAX,
    'aria-label': t('sets.rename', { name: s.name }), placeholder: t('sets.namePlaceholder'),
    autocomplete: 'off', spellcheck: 'false',
  });
  let done = false;
  const end = (commit: boolean) => {
    if (done) return;
    done = true;
    finish(commit, input.value);
  };
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      end(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      end(false);
    }
  });
  input.addEventListener('blur', () => end(true));
  return el('div', { class: 'menu-set menu-set--editing', role: 'none' }, [input]);
}

export function setContextItems(
  s: SetInfo,
  act: { rename: () => void; duplicate: () => void; remove: () => void },
  deleteLabel = t('ctx.deleteSet'),
  extra: CtxItem[] = [],
): CtxItem[] {
  return [
    { caption: s.name },
    { label: t('ctx.renameSet'), icon: ICON_PENCIL, run: act.rename },
    { label: t('ctx.duplicateSet'), icon: ICON_COPY, run: act.duplicate },
    ...extra,
    'divider',
    { label: deleteLabel, icon: ICON_TRASH, danger: true, run: act.remove },
  ];
}
