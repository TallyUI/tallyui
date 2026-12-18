import { Platform } from 'react-native';

/** RN-web Pressable overwrites JSX aria-disabled when disabled is unset, and its unlayered cursor:pointer
 * beats Tailwind's layered cursor utilities. Set both directly on the web node. */
export function markReasonDisabled(node: unknown): void {
  if (Platform.OS === 'web' && node instanceof HTMLElement) {
    node.setAttribute('aria-disabled', 'true');
    node.style.cursor = 'default';
  }
}

/** On web, removes markReasonDisabled's aria-disabled and inline cursor from a control that is live again on the same
 * node; a live control passes it as its ref so the DOM follows the current state. No-op on native and for a null or
 * non-HTMLElement node. */
export function clearReasonDisabled(node: unknown): void {
  if (Platform.OS === 'web' && node instanceof HTMLElement) {
    node.removeAttribute('aria-disabled');
    node.style.removeProperty('cursor');
  }
}

/** Omit disabled and the action's onPress so hover and keyboard focus still open the reason tooltip.
 * Native reads the JSX aria-disabled. TooltipTrigger asChild supplies its own onPress through Slot. */
export function reasonDisabledProps(reason: string | undefined, hintId: string | undefined): {
  ref: (node: unknown) => void;
  'aria-disabled': true;
  accessibilityHint: string | undefined;
  'aria-describedby': string | undefined;
} {
  return { ref: markReasonDisabled, 'aria-disabled': true, accessibilityHint: reason, 'aria-describedby': hintId };
}
