import { Platform } from 'react-native';

// The web keydown fields the Space handler reads.
type SpaceKeyEvent = { key: string; target: unknown; currentTarget: unknown; repeat: boolean; defaultPrevented: boolean; preventDefault: () => void };

// A site's rest props, cast to read the consumer's onKeyDown: RN's Pressable types lack it, react-native-web passes it to the div.
export type KeyDownProps = { onKeyDown?: (event: never) => void };

// Web only: react-native-web presses on Space only for a <button> or role="button" (PressResponder.js:66-71),
// so a focusable checkbox, switch, radio, tab, menuitem, option or combobox Pressable needs its own Space handler.
// A consumer's onKeyDown runs first, Radix-style; spread this after {...props} so the composed handler is the one the element gets.
export function spacePressProps(
  press: ((event: never) => void) | undefined,
  disabled?: boolean | null,
  onKeyDown?: KeyDownProps['onKeyDown']
): { onKeyDown?: (event: SpaceKeyEvent) => void } {
  if (Platform.OS !== 'web' || !press) return {};
  return {
    onKeyDown: (event) => {
      onKeyDown?.(event as never);
      // A key in a child control, a held-down key, a disabled element and a Space someone already handled are left alone.
      if (event.key !== ' ' || event.target !== event.currentTarget || event.repeat || disabled || event.defaultPrevented) return;
      event.preventDefault(); // Space would otherwise scroll the page.
      press(event as never);
    },
  };
}
