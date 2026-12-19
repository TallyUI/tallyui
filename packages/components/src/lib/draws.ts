import { Fragment, isValidElement, type ReactNode } from 'react';

/**
 * Arrays and fragments draw only if some child draws at any depth, and all other nodes draw except null,
 * undefined, booleans, '', 0 and NaN. A host's `count && <X />` can hand a slot a bare 0: inside a View that
 * is a stray '0' on web and a throw on native. A bare '' only makes react-native-web log a warning.
 */
export function draws(node: ReactNode): boolean {
  if (node == null || typeof node === 'boolean' || node === '' || (typeof node === 'number' && (node === 0 || Number.isNaN(node)))) return false;
  if (Array.isArray(node)) return node.some(draws);
  if (isValidElement(node) && node.type === Fragment) return draws((node.props as { children?: ReactNode }).children);
  return true;
}
