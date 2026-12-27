// Ported from WCPOS v2, MIT, WCPOS: packages/core/src/screens/main/orders/use-row-keyboard.ts.
import { useRef, useState } from 'react';
import { Platform, type View } from 'react-native';

/** The key event react-native-web hands a View's onKeyDown (RN's View types lack it). */
interface RowKeyEvent {
  nativeEvent: { key: string; defaultPrevented?: boolean };
  target: unknown;
  preventDefault(): void;
}

// A control inside a row keeps its own keys (Enter on the "Open order" chevron or a host chip).
const CONTROL = 'button,[role="button"],[role="checkbox"],[role="switch"],[role="combobox"],[role="radio"],[role="tab"],[role="menuitem"],[role="link"],input,textarea,select,a,[contenteditable]';

/**
 * Roving focus over a list's rows on the web: ↑/↓ move between `ids`, Enter opens the focused one.
 * `open(id)` runs on Enter; `scroll(id)` runs after a keyboard move, to bring that row into view.
 *
 * Wiring, as `OrderTable` does it:
 * - each row: `tabIndex={id === focusId ? 0 : -1}`, `onFocus={() => focusFrom(id)}`,
 *   `ref={(node) => focusRow(id, node)}` and `dataSet={{ orderRow: id }}`. The key is `orderRow`
 *   (`data-order-row`) whatever the list holds; a product list uses the same name. The dataSet is required
 *   when the row is itself a Pressable (role button): `onKeyDown` ignores keys from inside a control
 *   unless that control carries `data-order-row`, so without it the row's own keys are dropped;
 * - the list container: `tabIndex={0}` and `{...{ onKeyDown }}`. Every row starts at `tabIndex={-1}`
 *   while `focusId` is null, so without the container's Tab stop a keyboard user cannot reach the list.
 *   The spread form is there because RN's View types lack `onKeyDown`; react-native-web passes it
 *   through to the div. It is `undefined` off the web, where there is no key handling;
 * - rows must re-render when `focusId` or `ring` changes, so tell a virtualised or memoised list:
 *   for a FlatList, `extraData={{ focusId, ring }}`, as `OrderTable` does. Keep `ref` a fresh inline
 *   callback, because `focusRow` moves DOM focus only when React calls the row's ref again;
 * - `ring` says whether to draw the focus ring on the focused row: true after a keyboard move,
 *   false after a click focused it.
 */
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
    // The app took this key, e.g. its own barcode listener. Only a capture-phase listener is seen here: the row opens on
    // the keydown itself, so a listener that runs later is too late.
    if (event.nativeEvent.defaultPrevented) return;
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

/** What `useRowKeyboard` returns: the focused row, whether to ring it, and the row and container handlers. */
export type RowKeyboard = ReturnType<typeof useRowKeyboard>;
