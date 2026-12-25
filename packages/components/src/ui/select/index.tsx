import * as React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Select as SelectPrimitive, composeRefs } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { CheckIcon } from '../icon/check-icon';
import { ChevronDownIcon } from '../icon/chevron-down-icon';
import { useShortcutBlock } from '../../shell/shortcuts';
import {
  SHEET_CAPTION_CLASS, SHEET_LABEL_ROW_CLASS, SHEET_OVERLAY_PROPS, SHEET_PANEL_CLASS, SHEET_SEPARATOR_CLASS,
  SheetContext, SheetPanel, SheetScrim, useSheet,
} from '../sheet';

const Select = SelectPrimitive.Root;
const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

type SelectTriggerProps = React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> & {
  /**
   * Draws a down chevron at the right, the v2 way. Pass `false` when the children draw their
   * own, or for a trigger that needs none. Skipped under `asChild`, whose one child owns the content.
   */
  chevron?: boolean;
};

const SelectTrigger = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Trigger>,
  SelectTriggerProps
>(function SelectTrigger({ className, children, chevron = true, ...props }, ref) {
  const { open, disabled } = SelectPrimitive.useRootContext();
  const innerRef = React.useRef<React.ComponentRef<typeof SelectPrimitive.Trigger>>(null);
  const onKeyDown = (event: React.KeyboardEvent) => {
    props.onKeyDown?.(event);
    if (event.defaultPrevented || open || props.disabled || disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      (innerRef.current as unknown as { open?: () => void } | null)?.open?.();
    }
  };
  return (
    <SelectPrimitive.Trigger
      ref={Platform.OS === 'web' ? composeRefs(ref, innerRef) : ref}
      className={cn(
        'flex h-11 w-full flex-row items-center justify-between rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground web:ring-offset-background web:focus:outline-none web:focus:ring-2 web:focus:ring-ring web:focus:ring-offset-2',
        className,
      )}
      {...props}
      {...(Platform.OS === 'web' && { onKeyDown })}
    >
      {chevron && !props.asChild ? (
        <>
          {children}
          <View aria-hidden className="ml-2 shrink-0 opacity-50">
            <ChevronDownIcon size={16} />
          </View>
        </>
      ) : (
        children
      )}
    </SelectPrimitive.Trigger>
  );
});
SelectTrigger.displayName = 'SelectTrigger';

// zIndex 50 matches the Content's z-50 and a Dialog's fixed z-50 layer: without it the overlay stacks under an open
// Dialog, which then takes the press (#2038). It sits before the Content in the portal, so the menu stays on top.
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

const SelectContent = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Content>,
  Omit<React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>, 'presentation'> & {
    /** Renders a transparent overlay that fills the screen under the menu, in the same portal; a press on it closes the menu, as v2's MenuScrim does. Default true; pass false for a menu that must let presses through. */
    overlay?: boolean;
    /** The overlay's testID. */
    overlayTestID?: string;
  }
>(function SelectContent({ className, children, overlay = true, overlayTestID, ...props }, ref) {
  const { open } = SelectPrimitive.useRootContext();
  useShortcutBlock(open); // #1545 ruling (a): a picker silences chords while open
  const sheet = useSheet(open);
  const { scrimRef } = sheet;
  // The node itself, not a flag: a window that crosses the phone line while the menu is open mounts another one, and
  // focus follows it. The portal host mounts it after the menu opens.
  const [node, setNode] = React.useState<HTMLElement | null>(null);
  const setContentRef = React.useCallback((next: React.ComponentRef<typeof SelectPrimitive.Content> | null) => {
    setNode(next as unknown as HTMLElement | null);
    if (typeof ref === 'function') ref(next);
    else if (ref) ref.current = next;
  }, [ref]);

  React.useEffect(() => {
    if (Platform.OS !== 'web' || !open || !node) return;
    const returnTarget = document.activeElement;
    // A mouse press on the scrim focuses it.
    const scrim = scrimRef.current as unknown as HTMLElement | null;
    const selected = node.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:not([aria-disabled="true"])');
    (selected ?? node).focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (returnTarget instanceof HTMLElement && returnTarget.isConnected &&
          (active === document.body || !active || node.contains(active) || scrim?.contains(active))) {
        returnTarget.focus({ preventScroll: true });
      }
    };
  }, [open, node, scrimRef]);

  const search = React.useRef('');
  const timeout = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => {
    if (Platform.OS === 'web') return () => clearTimeout(timeout.current);
  }, []);
  React.useEffect(() => {
    if (Platform.OS !== 'web' || open) return;
    search.current = '';
    clearTimeout(timeout.current);
  }, [open]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    (props as { onKeyDown?: React.KeyboardEventHandler }).onKeyDown?.(event);
    if (event.defaultPrevented) return;
    // Match Radix Select's content onKeyDown to keep focus in the open list.
    if (event.key === 'Tab') {
      event.preventDefault();
      return;
    }
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])'));
    if (!options.length) return;
    const i = options.findIndex((option) => option === document.activeElement);
    const last = options.length - 1;
    const { key } = event;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
      event.preventDefault();
      switch (key) {
        case 'ArrowDown': options[Math.min(i + 1, last)].focus(); break;
        case 'ArrowUp': options[i < 0 ? last : Math.max(i - 1, 0)].focus(); break;
        case 'Home': options[0].focus(); break;
        case 'End': options[last].focus(); break;
      }
      return;
    }
    if (key.length !== 1 || key === ' ' || event.ctrlKey || event.metaKey || event.altKey) return;
    search.current += key;
    clearTimeout(timeout.current);
    timeout.current = setTimeout(() => { search.current = ''; }, 1000);
    const normalized = search.current.split('').every((char) => char === key) ? key : search.current;
    const start = Math.max(i, 0);
    const candidates = [...options.slice(start), ...options.slice(0, start)];
    if (normalized.length === 1 && i >= 0) candidates.shift();
    const match = candidates.find((option) =>
      (option.textContent ?? '').trim().toLowerCase().startsWith(normalized.toLowerCase()),
    );
    if (match && match !== document.activeElement) match.focus();
  };
  if (sheet.phone) {
    if (!sheet.mounted) return null;
    return (
      <SelectPrimitive.Portal forceMount>
        <SheetScrim sheet={sheet}><SelectPrimitive.Overlay {...SHEET_OVERLAY_PROPS} testID={overlayTestID} /></SheetScrim>
        <SelectPrimitive.Content
          {...props}
          ref={Platform.OS === 'web' ? setContentRef : ref}
          forceMount
          asChild
          presentation="sheet"
          className={cn(className, SHEET_PANEL_CLASS)}
          {...(Platform.OS === 'web' && { tabIndex: -1 as const, onKeyDown })}
        >
          <SheetPanel sheet={sheet}>{children}</SheetPanel>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    );
  }
  return (
    <SelectPrimitive.Portal>
      {overlay ? (
        // focusable={false}: RN Pressable defaults it to true on Android, where accessible={false} alone leaves a TalkBack and hardware-keyboard stop (#2013, #2042). aria-hidden: react-native-web drops accessibilityElementsHidden, so the web needs it to hide the overlay from screen readers.
        <SelectPrimitive.Overlay testID={overlayTestID} style={overlayStyle}
          tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
      ) : null}
      <SelectPrimitive.Content
        ref={Platform.OS === 'web' ? setContentRef : ref}
        // v2's `min-w-32` floor (monorepo select/index.tsx:171-174); the primitive's
        // Content raises it to the trigger's width with an inline minWidth.
        className={cn(
          'relative z-50 min-w-[8rem] overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground web:outline-none',
          className,
        )}
        {...props}
        {...(Platform.OS === 'web' && { tabIndex: -1 as const, onKeyDown })}
      >
        {children}
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
});
SelectContent.displayName = 'SelectContent';

const SelectLabel = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(function SelectLabel({ className, ...props }, ref) {
  if (React.useContext(SheetContext)) {
    return (
      <View className={cn(className, SHEET_LABEL_ROW_CLASS)}>
        <SelectPrimitive.Label ref={ref} className={SHEET_CAPTION_CLASS} {...props} />
      </View>
    );
  }
  return (
    <SelectPrimitive.Label ref={ref} className={cn('py-1.5 pl-8 pr-2 text-sm font-semibold', className)} {...props} />
  );
});
SelectLabel.displayName = 'SelectLabel';

const SelectItem = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(function SelectItem({ className, children, ...props }, ref) {
  return (
    <SelectPrimitive.Item
      ref={ref}
      className={cn(
        'relative flex w-full cursor-default select-none flex-row items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none web:focus:bg-accent web:focus:text-accent-foreground',
        className,
      )}
      {...props}
    >
      {props.asChild ? (
        children
      ) : (
        <>
          {/* v2's leading check on the chosen row (monorepo menu-row/index.tsx:74-79), in the pl-8
              slot; inset-y-0 keeps it centred on a taller row. Decorative: aria-selected says it. */}
          <View className="absolute inset-y-0 left-2 w-4 items-center justify-center" pointerEvents="none">
            <SelectPrimitive.ItemIndicator>
              <CheckIcon size={16} />
            </SelectPrimitive.ItemIndicator>
          </View>
          {children}
        </>
      )}
    </SelectPrimitive.Item>
  );
});
SelectItem.displayName = 'SelectItem';

const SelectSeparator = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(function SelectSeparator({ className, ...props }, ref) {
  const base = React.useContext(SheetContext) ? SHEET_SEPARATOR_CLASS : '-mx-1 my-1 h-px bg-border';
  return (
    <SelectPrimitive.Separator ref={ref} className={cn(base, className)} {...props} />
  );
});
SelectSeparator.displayName = 'SelectSeparator';

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
};
