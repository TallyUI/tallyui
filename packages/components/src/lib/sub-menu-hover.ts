import * as React from 'react';
import { Platform } from 'react-native';

/** v2's Radix MenuSubTrigger opens a sub menu 100 ms after the mouse moves on its trigger (@radix-ui/react-menu 2.1.17, v2's pin). */
export const SUB_MENU_OPEN_DELAY_MS = 100;

export function useSubMenuHover(args: {
  trigger: React.MutableRefObject<HTMLElement | null>;
  content: React.MutableRefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  mousePress: React.MutableRefObject<boolean>;
}): {
  onPointerMove: (event: React.PointerEvent) => void;
  onPointerLeave: (event: React.PointerEvent) => void;
  onPointerDown: (event: React.PointerEvent) => void;
} {
  const { trigger, open, onOpenChange, disabled, mousePress } = args;
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  React.useEffect(() => () => clearTimeout(timer.current), []);

  React.useEffect(() => {
    if (Platform.OS !== 'web' || !open) return;
    const menu = trigger.current?.closest<HTMLElement>('[role="menu"]');
    if (!menu) return;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || !(event.target instanceof Element)) return;
      const item = event.target.closest('[role="menuitem"],[role="checkbox"],[role="radio"]');
      if (item && item !== trigger.current && item.closest('[role="menu"]') === menu) {
        onOpenChange(false);
      }
    };
    menu.addEventListener('pointermove', onMove);
    return () => menu.removeEventListener('pointermove', onMove);
  }, [open, trigger, onOpenChange]);

  return {
    onPointerMove(event) {
      if (event.pointerType !== 'mouse' || disabled || open || timer.current !== undefined) return;
      timer.current = setTimeout(() => {
        timer.current = undefined;
        onOpenChange(true);
      }, SUB_MENU_OPEN_DELAY_MS);
    },
    onPointerLeave(event) {
      if (event.pointerType !== 'mouse') return;
      clearTimeout(timer.current);
      timer.current = undefined;
      mousePress.current = false;
    },
    onPointerDown(event) {
      if (event.pointerType === 'mouse' && event.button === 0) mousePress.current = open;
    },
  };
}
