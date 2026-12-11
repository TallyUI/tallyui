import type { ReactNode } from 'react';

/**
 * True when a slot draws something. False for null, undefined, true, false, '', 0 and NaN: a host's `count && <X />`
 * can hand a slot a bare 0 or '', and rendered inside a View that is a text node, which throws on native.
 */
export function hasNode(node: ReactNode): boolean {
  return node != null && typeof node !== 'boolean' && node !== '' && !(typeof node === 'number' && (node === 0 || Number.isNaN(node)));
}
