import { Platform } from 'react-native';

// The web keydown fields the Space handler reads.
type SpaceKeyEvent = { key: string; target: unknown; currentTarget: unknown; repeat: boolean; defaultPrevented: boolean; preventDefault: () => void };

// Web only: react-native-web presses on Space only for a <button> or role="button" (PressResponder.js:66-71), so a
// focusable tab, radio, menuitem or option Pressable needs its own Space handler. Spread it after the Pressable's props.
// A copy of spacePressProps in packages/primitives/src/hooks/space-press.ts, without its consumer onKeyDown composition:
// that helper stays internal to @tallyui/primitives, so its public API does not grow for this. Not exported from the index.
export function spacePressProps(
  press: (() => void) | undefined,
  disabled?: boolean | null
): { onKeyDown?: (event: SpaceKeyEvent) => void } {
  if (Platform.OS !== 'web' || !press) return {};
  return {
    onKeyDown: (event) => {
      // A key in a child control, a held-down key, a disabled element and a Space someone already handled are left alone.
      if (event.key !== ' ' || event.target !== event.currentTarget || event.repeat || disabled || event.defaultPrevented) return;
      event.preventDefault(); // Space would otherwise scroll the page.
      press();
    },
  };
}
