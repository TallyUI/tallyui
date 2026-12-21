import * as React from 'react';
import { Platform } from 'react-native';
import { isTopLayer, isTopPressLayer, pushLayer, removeLayer } from '../layer-stack';
import { listenBackDismiss } from './back-dismiss';
import { listenOutsidePress } from './outside-press';

// Id of the nearest enclosing dismissable layer that provides it (menu Content and SubContent), so layer-stack.ts orders by the tree.
export const LayerParentContext = React.createContext<string | undefined>(undefined);

// Android back uses the same layer stack as web Escape, without outside presses.
// A `transient` layer handles only web Escape and leaves presses and focus trapping to the layer below.
// On web, while `active`, this content is a layer in layer-stack.ts, and Escape
// in the capture phase (a focused input cannot swallow it) closes it when top, then is stopped (one Escape, one layer).
// `onEscapeKeyDown` runs first and may call preventDefault() to keep it open.
// With `outside`, a press on a node `isInside` rejects also closes it when top (popover.tsx's dismiss):
// mouse and pen at the capture-phase pointerdown, touch at the click that follows (outside-press.ts), so a
// scroll that starts outside keeps it open. The press is never stopped, so it still reaches its target. Without it, Escape only.
export function useEscapeDismiss(
  active: boolean,
  close: () => void,
  onEscapeKeyDown?: (event: KeyboardEvent) => void,
  outside?: { isInside: (target: Node) => boolean },
  transient = false
): string {
  const id = React.useId();
  const parent = React.useContext(LayerParentContext);
  const closeRef = React.useRef(close);
  const onEscapeKeyDownRef = React.useRef(onEscapeKeyDown);
  const outsideRef = React.useRef(outside);
  closeRef.current = close;
  onEscapeKeyDownRef.current = onEscapeKeyDown;
  outsideRef.current = outside;
  const withOutside = outside !== undefined;

  React.useEffect(() => {
    if (active && Platform.OS === 'android') {
      if (transient) return;
      return listenBackDismiss(id, parent, (event) => {
        onEscapeKeyDownRef.current?.(event);
        if (!event.defaultPrevented) closeRef.current();
      });
    }
    if (!active || Platform.OS !== 'web' || typeof document === 'undefined') return;
    pushLayer(id, parent, transient);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !isTopLayer(id)) return;
      onEscapeKeyDownRef.current?.(event);
      if (event.defaultPrevented) return;
      closeRef.current();
      event.stopPropagation();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!isTopPressLayer(id)) return;
      const target = event.target;
      if (target instanceof Node && outsideRef.current?.isInside(target)) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown, true);
    const stopOutside = withOutside ? listenOutsidePress(onPointerDown) : undefined;
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      stopOutside?.();
      removeLayer(id);
    };
  }, [active, id, parent, withOutside, transient]);
  return id;
}
