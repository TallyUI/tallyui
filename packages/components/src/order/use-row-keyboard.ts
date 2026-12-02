// Ported from WCPOS v2, MIT, WCPOS: packages/core/src/screens/main/orders/use-row-keyboard.ts.
import { useRef, useState } from 'react';
import { Platform, type View } from 'react-native';

/** The key event react-native-web hands a View's onKeyDown (RN's View types lack it). */
interface RowKeyEvent {
  nativeEvent: { key: string };
  target: unknown;
  preventDefault(): void;
}

// A control inside a row keeps its own keys (Enter on the "Open order" chevron or a host chip).
const CONTROL = 'button,[role="button"],[role="checkbox"],[role="switch"],[role="combobox"],[role="radio"],[role="tab"],[role="menuitem"],[role="link"],input,textarea,select,a,[contenteditable]';

/** Roving focus over a list's rows on the web: ↑/↓ move between `ids`, Enter opens the focused one. */
export function useRowKeyboard(ids: readonly string[], open: (id: string) => void, scroll: (id: string) => void) {
  // Rows can shift in a live list; v2 holds an index and can open the wrong order.
  const [focusId, setFocusId] = useState<string | null>(null);
  const focusIndex = focusId === null ? -1 : ids.indexOf(focusId);
  // Whether the focused row shows its ring: only after a keyboard move. Uniwind has no
  // `focus-visible:`, and a click focuses the row too, so the hook keeps the distinction.
  const [ring, setRing] = useState(false);
  const viaKeyboard = useRef(false);
  const requestedFocus = useRef<string | null>(null);
  /** The row's own focus event (a click, a Tab, or the move this hook asked for). */
  const focusFrom = (id: string) => {
    requestedFocus.current = null;
    setRing(viaKeyboard.current);
    viaKeyboard.current = false;
    setFocusId(id);
  };
  const focusRow = (id: string, node: View | null) => {
    if (Platform.OS === 'web' && node && requestedFocus.current === id) {
      requestedFocus.current = null;
      node.focus?.();
    }
  };
  const onKeyDown = (event: RowKeyEvent) => {
    const control = event.target instanceof Element ? event.target.closest(CONTROL) : null;
    if (control && !control.hasAttribute('data-order-row')) return;
    const { key } = event.nativeEvent;
    if (key === 'Enter' && focusId !== null && focusIndex !== -1) {
      event.preventDefault();
      open(focusId);
      return;
    }
    if (!ids.length || (key !== 'ArrowDown' && key !== 'ArrowUp')) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(ids.length - 1, focusIndex + (key === 'ArrowDown' ? 1 : -1)));
    const id = ids[index];
    if (id === focusId) return;
    requestedFocus.current = id;
    viaKeyboard.current = true;
    setRing(true);
    setFocusId(id);
    scroll(id);
  };
  return { focusId, ring, focusFrom, focusRow, onKeyDown: Platform.OS === 'web' ? onKeyDown : undefined };
}
