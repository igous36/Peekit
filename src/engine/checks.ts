// Artist checks: flip, grayscale, blur

export type CheckKind = 'flip' | 'gray' | 'blur';

export const CHECK_KINDS: readonly CheckKind[] = ['flip', 'gray', 'blur'];

export const CHECK_KEYS: Readonly<Record<CheckKind, string>> = { flip: 'H', gray: 'G', blur: 'B' };

export type CheckState = Record<CheckKind, boolean>;

export const NO_CHECKS: Readonly<CheckState> = { flip: false, gray: false, blur: false };

export function checkFromKey(key: string): CheckKind | null {
  if (key.length !== 1) return null;
  const k = key.toUpperCase();
  return CHECK_KINDS.find((c) => CHECK_KEYS[c] === k) ?? null;
}

export const anyCheck = (s: Readonly<CheckState>): boolean => s.flip || s.gray || s.blur;

export function toggleCheck(s: Readonly<CheckState>, k: CheckKind): CheckState {
  return { ...s, [k]: !s[k] };
}
