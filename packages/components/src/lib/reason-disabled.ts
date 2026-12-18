import { Platform } from 'react-native';

/** RN-web Pressable overwrites JSX aria-disabled when disabled is unset, and its unlayered cursor:pointer
 * beats Tailwind's layered cursor utilities. Set both directly on the web node. */
export function markReasonDisabled(node: unknown): void {
  if (Platform.OS === 'web' && node instanceof HTMLElement) {
    node.setAttribute('aria-disabled', 'true');
    node.style.cursor = 'default';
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
