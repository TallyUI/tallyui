import type { ReactNode } from 'react';

/**
 * True when a slot draws something. False for null, undefined, true, false, '', 0 and NaN. A host's `count && <X />`
 * can hand a slot a bare 0: inside a View that is a stray '0' on web and a throw on native. A bare '' only makes
 * react-native-web log a warning. An empty array or fragment counts as drawing (its wrapper still renders).
 */
export function draws(node: ReactNode): boolean {
  return node != null && typeof node !== 'boolean' && node !== '' && !(typeof node === 'number' && (node === 0 || Number.isNaN(node)));
}
