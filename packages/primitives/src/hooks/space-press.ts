import { Platform } from 'react-native';

// The web keydown fields the Space handler reads.
type SpaceKeyEvent = { key: string; target: unknown; currentTarget: unknown; repeat: boolean; preventDefault: () => void };

// Web only: react-native-web presses on Space only for a <button> or role="button" (PressResponder.js:66-71),
// so a focusable checkbox, switch, radio, tab, menuitem or option Pressable needs its own Space handler.
export function spacePressProps(
  press: ((event: never) => void) | undefined,
  disabled?: boolean | null
): { onKeyDown?: (event: SpaceKeyEvent) => void } {
  if (Platform.OS !== 'web' || !press) return {};
  return {
    onKeyDown: (event) => {
      // A key in a child control, a held-down key and a disabled element are left alone.
      if (event.key !== ' ' || event.target !== event.currentTarget || event.repeat || disabled) return;
      event.preventDefault(); // Space would otherwise scroll the page.
      press(event as never);
    },
  };
}
