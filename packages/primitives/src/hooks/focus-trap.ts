import * as React from 'react';
import { Platform } from 'react-native';
import { isTopPressLayer } from '../layer-stack';

// Effects run child first. If nested dialogs mount open in the same commit, the
// child is pushed first and the enclosing dialog counts as top. This case is unhandled.
const traps: string[] = [];

// Web only. Keep Tab inside the top open panel and return focus when it closes.
export function useFocusTrap(active: boolean, panelId: string, layerId: string): void {
  const beforeAutoFocus = React.useRef<HTMLElement | null>(null);
  React.useInsertionEffect(() => {
    if (!active || Platform.OS !== 'web' || typeof document === 'undefined') return;
    beforeAutoFocus.current = document.activeElement as HTMLElement | null;
  }, [active]);

  React.useEffect(() => {
    if (!active || Platform.OS !== 'web' || typeof document === 'undefined') return;
    // An autoFocus field inside the panel is already focused when this effect runs.
    const current = document.activeElement as HTMLElement | null;
    const opener = document.getElementById(panelId)?.contains(current)
      ? beforeAutoFocus.current
      : current;
    traps.push(panelId);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (traps[traps.length - 1] !== panelId) return;

      const panel = document.getElementById(panelId);
      if (!panel) return;
      const inside = panel.contains(document.activeElement);
      // A child overlay portalled outside the panel handles its own keys.
      if (!inside && !isTopPressLayer(layerId)) return;

      const items = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]'
        )
      ).filter(
        (el) =>
          el.tabIndex >= 0 &&
          !(el as HTMLButtonElement).disabled &&
          el.closest('[aria-hidden="true"]') === null &&
          el.getAttribute('type') !== 'hidden' &&
          el.checkVisibility?.() !== false
      );
      if (items.length === 0) {
        event.preventDefault();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      if (!inside) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    // Capture Tab before a focused control can stop propagation.
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      traps.splice(traps.indexOf(panelId), 1);

      // Restore only lost focus or focus still in the closing panel. Respect a move elsewhere.
      if (!opener?.isConnected) return;
      const focused = document.activeElement;
      const panel = document.getElementById(panelId);
      if (focused && focused !== document.body && !panel?.contains(focused)) return;
      const top = traps[traps.length - 1];
      if (traps.length === 0 || document.getElementById(top)?.contains(opener)) {
        opener.focus();
      }
    };
  }, [active, panelId, layerId]);
}
