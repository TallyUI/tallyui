// Ported from WCPOS v2 monorepo packages/core/src/screens/main/orders/use-row-keyboard.ts.
import { useRef, useState } from 'react';
import { Platform, type View } from 'react-native';

/** The key event react-native-web hands a View's onKeyDown (RN's View types lack it). */
interface RowKeyEvent {
  nativeEvent: { key: string };
  target: unknown;
  preventDefault(): void;
}

// A control inside a row keeps its own keys (Enter on the "Open order" chevron or a host chip).
const CONTROL = 'button,[role="button"],input,textarea,select,a';

/** Roving focus over a list's rows on the web: ↑/↓ move between `ids`, Enter opens the focused one. */
export function useRowKeyboard(ids: readonly string[], open: (id: string) => void, scroll: (index: number) => void) {
  const [focusIndex, setFocusIndex] = useState(-1);
  // Whether the focused row shows its ring: only after a keyboard move. Uniwind has no
  // `focus-visible:`, and a click focuses the row too, so the hook keeps the distinction.
  const [ring, setRing] = useState(false);
  const viaKeyboard = useRef(false);
  const requestedFocus = useRef<number | null>(null);
  /** The row's own focus event (a click, a Tab, or the move this hook asked for). */
  const focusFrom = (index: number) => {
    setRing(viaKeyboard.current);
    viaKeyboard.current = false;
    setFocusIndex(index);
  };
  const focusRow = (index: number, node: View | null) => {
    if (Platform.OS === 'web' && node && requestedFocus.current === index) {
      requestedFocus.current = null;
      node.focus?.();
    }
  };
  const onKeyDown = (event: RowKeyEvent) => {
    const control = event.target instanceof Element ? event.target.closest(CONTROL) : null;
    if (control && !control.hasAttribute('data-order-row')) return;
    const { key } = event.nativeEvent;
    if (key === 'Enter' && ids[focusIndex] !== undefined) {
      event.preventDefault();
      open(ids[focusIndex]);
      return;
    }
    if (!ids.length || (key !== 'ArrowDown' && key !== 'ArrowUp')) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(ids.length - 1, focusIndex + (key === 'ArrowDown' ? 1 : -1)));
    requestedFocus.current = index;
    viaKeyboard.current = true;
    setRing(true);
    setFocusIndex(index);
    scroll(index);
  };
  return { focusIndex, ring, focusFrom, focusRow, onKeyDown: Platform.OS === 'web' ? onKeyDown : undefined };
}
