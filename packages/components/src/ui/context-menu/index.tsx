import * as React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { ContextMenu as ContextMenuPrimitive, TextClassContext, useControllableState } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useSubMenuHover } from '../../lib/sub-menu-hover';
import { useShortcutBlock } from '../../shell/shortcuts';
import { CheckIcon } from '../icon/check-icon';
import { ChevronRightIcon } from '../icon/chevron-right-icon';

const ContextMenu = ContextMenuPrimitive.Root;
// On the web, Shift+F10 and the Menu key open the menu from a focused trigger, anchored as a long press anchors it
// (the trigger's ref open(), as customers-list's sync menu uses). ContextMenuContent returns focus here on close.
const ContextMenuTrigger = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Trigger>
>(function ContextMenuTrigger(props, ref) {
  const triggerRef = React.useRef<React.ComponentRef<typeof ContextMenuPrimitive.Trigger> & { open?: () => void } | null>(null);
  const setRef = React.useCallback((node: React.ComponentRef<typeof ContextMenuPrimitive.Trigger> | null) => {
    triggerRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    props.onKeyDown?.(event);
    if (event.defaultPrevented || props.disabled) return;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      triggerRef.current?.open?.();
    }
  };
  return <ContextMenuPrimitive.Trigger ref={setRef} {...props} {...(Platform.OS === 'web' && { onKeyDown })} />;
});
ContextMenuTrigger.displayName = 'ContextMenuTrigger';
const ContextMenuGroup = ContextMenuPrimitive.Group;
const ContextMenuPortal = ContextMenuPrimitive.Portal;
const ContextMenuRadioGroup = ContextMenuPrimitive.RadioGroup;

// zIndex 50 matches the Content's z-50 and a Dialog's fixed z-50 layer: without it the overlay stacks under an open
// Dialog, which then takes the press (#2038). It sits before the Content in the portal, so the menu stays on top.
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

const ContextMenuContent = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Content> & {
    /** Renders a transparent overlay that fills the screen under the menu, in the same portal; a press on it closes the menu, as v2's MenuScrim does. Default true; pass false for a menu that must let presses through. */
    overlay?: boolean;
    /** The overlay's testID. */
    overlayTestID?: string;
  }
>(function ContextMenuContent({ className, overlay = true, overlayTestID, ...props }, ref) {
  const { open } = ContextMenuPrimitive.useRootContext();
  useShortcutBlock(open); // #1545 ruling (a): a picker silences chords while open
  // The web keyboard model matches DropdownMenu's (WAI-ARIA menu pattern, as in v2's Radix menu).
  const contentRef = React.useRef<HTMLElement | null>(null);
  // The portal host mounts the node after the menu opens.
  const [mounted, setMounted] = React.useState(false);
  const setContentRef = React.useCallback((node: React.ComponentRef<typeof ContextMenuPrimitive.Content> | null) => {
    contentRef.current = node as unknown as HTMLElement | null;
    setMounted(node !== null);
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  React.useEffect(() => {
    const node = contentRef.current;
    if (Platform.OS !== 'web' || !open || !mounted || !node) return;
    const returnTarget = document.activeElement;
    node.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (returnTarget instanceof HTMLElement && returnTarget.isConnected &&
          (active === document.body || !active || node.contains(active))) {
        returnTarget.focus({ preventScroll: true });
      }
    };
  }, [open, mounted]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    (props as { onKeyDown?: React.KeyboardEventHandler }).onKeyDown?.(event);
    if (event.defaultPrevented || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const node = event.currentTarget;
    const menu = (event.target as HTMLElement).closest('[role="menu"]');
    if (!menu || !node.contains(menu)) return;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"],[role="checkbox"],[role="radio"]'))
      .filter((item) => item.closest('[role="menu"]') === menu && item.getAttribute('aria-disabled') !== 'true');
    if (!items.length) return;
    event.preventDefault();
    const i = items.findIndex((item) => item === document.activeElement);
    const last = items.length - 1;
    switch (event.key) {
      case 'ArrowDown': items[Math.min(i + 1, last)].focus(); break;
      case 'ArrowUp': items[i < 0 ? last : Math.max(i - 1, 0)].focus(); break;
      case 'Home': items[0].focus(); break;
      case 'End': items[last].focus(); break;
    }
  };
  const onContextMenu = (event: React.MouseEvent<HTMLElement>) => {
    (props as { onContextMenu?: React.MouseEventHandler }).onContextMenu?.(event);
    // The Menu key's contextmenu can arrive after focus moves into our menu. Keep the browser's menu from opening over it.
    event.preventDefault();
  };
  return (
    <ContextMenuPrimitive.Portal>
      {overlay ? (
        // focusable={false}: RN Pressable defaults it to true on Android, where accessible={false} alone leaves a TalkBack and hardware-keyboard stop (#2013, #2042). aria-hidden: react-native-web drops accessibilityElementsHidden, so the web needs it to hide the overlay from screen readers.
        <ContextMenuPrimitive.Overlay testID={overlayTestID} style={overlayStyle}
          tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
      ) : null}
      <ContextMenuPrimitive.Content
        ref={Platform.OS === 'web' ? setContentRef : ref}
        className={cn(
          // v2's flat anchored panel (rounded-lg, hairline border, no shadow) with p-1.5 from dropdown-menu/index.tsx.
          'z-50 min-w-50 overflow-hidden rounded-lg border border-border bg-popover p-1.5 text-popover-foreground web:outline-none',
          className,
        )}
        {...props}
        {...(Platform.OS === 'web' && { tabIndex: -1 as const, onKeyDown, onContextMenu })}
      />
    </ContextMenuPrimitive.Portal>
  );
});
ContextMenuContent.displayName = 'ContextMenuContent';

const ContextMenuItem = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Item> & { inset?: boolean }
>(function ContextMenuItem({ className, inset, ...props }, ref) {
  // v2 MenuRow (menu-row/index.tsx:60,69) uses a 44 px row with text-base.
  return (
    <TextClassContext.Provider value="select-none text-base">
      <ContextMenuPrimitive.Item
        ref={ref}
        // v2's MenuRow dims a disabled row (opacity-45); the primitive already blocks its press.
        className={cn(
          'relative flex cursor-default select-none flex-row items-center gap-2 min-h-11 rounded-md px-2.5 py-1.5 text-base outline-none web:focus:bg-accent web:focus:text-accent-foreground',
          inset && 'pl-8',
          props.disabled && 'opacity-45',
          className,
        )}
        {...props}
      />
    </TextClassContext.Provider>
  );
});
ContextMenuItem.displayName = 'ContextMenuItem';

// v2 menu-row/index.tsx:72-79 reserves the leading slot for checks and the checkbox BOX at :106-110.
const ContextMenuCheckboxItem = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.CheckboxItem>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.CheckboxItem>
>(function ContextMenuCheckboxItem({ className, children, checked, ...props }, ref) {
  const row = (
    <ContextMenuPrimitive.CheckboxItem
      ref={ref}
      checked={checked}
      className={cn(
        'relative flex cursor-default select-none flex-row items-center gap-2 min-h-11 rounded-md py-1.5 px-2.5 text-base outline-none web:focus:bg-accent web:focus:text-accent-foreground',
        props.disabled && 'opacity-45',
        className,
      )}
      {...props}
    >
      {props.asChild ? children : (state) => (
        <>
          <View aria-hidden
            className={cn('size-5 items-center justify-center rounded-sm border', checked ? 'border-primary bg-primary' : 'border-border bg-card')}>
            {checked ? <CheckIcon size={12} className="text-primary-foreground" /> : null}
          </View>
          {typeof children === 'function' ? children(state) : children}
        </>
      )}
    </ContextMenuPrimitive.CheckboxItem>
  );
  return <TextClassContext.Provider value="select-none text-base">{row}</TextClassContext.Provider>;
});
ContextMenuCheckboxItem.displayName = 'ContextMenuCheckboxItem';

const ContextMenuRadioItem = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.RadioItem>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.RadioItem>
>(function ContextMenuRadioItem({ className, children, ...props }, ref) {
  const row = (
    <ContextMenuPrimitive.RadioItem
      ref={ref}
      className={cn(
        'relative flex cursor-default select-none flex-row items-center gap-2 min-h-11 rounded-md py-1.5 px-2.5 text-base outline-none web:focus:bg-accent web:focus:text-accent-foreground',
        props.disabled && 'opacity-45',
        className,
      )}
      {...props}
    >
      {props.asChild ? children : (state) => (
        <>
          <View aria-hidden className="w-5 items-center">
            <ContextMenuPrimitive.ItemIndicator><CheckIcon size={16} /></ContextMenuPrimitive.ItemIndicator>
          </View>
          {typeof children === 'function' ? children(state) : children}
        </>
      )}
    </ContextMenuPrimitive.RadioItem>
  );
  return <TextClassContext.Provider value="select-none text-base">{row}</TextClassContext.Provider>;
});
ContextMenuRadioItem.displayName = 'ContextMenuRadioItem';

const ContextMenuLabel = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Label> & { inset?: boolean }
>(function ContextMenuLabel({ className, inset, ...props }, ref) {
  return (
    <ContextMenuPrimitive.Label
      ref={ref}
      // v2 dropdown-menu/index.tsx label class (px-2.5 py-1.5).
      className={cn('px-2.5 py-1.5 text-sm font-semibold', inset && 'pl-8', className)}
      {...props}
    />
  );
});
ContextMenuLabel.displayName = 'ContextMenuLabel';

const ContextMenuSeparator = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Separator>
>(function ContextMenuSeparator({ className, ...props }, ref) {
  return (
    // v2 dropdown-menu/index.tsx separator class (-mx-1.5).
    <ContextMenuPrimitive.Separator ref={ref} className={cn('-mx-1.5 my-1 h-px bg-border', className)} {...props} />
  );
});
ContextMenuSeparator.displayName = 'ContextMenuSeparator';

const SubFocusContext = React.createContext<{
  trigger: React.MutableRefObject<HTMLElement | null>;
  content: React.MutableRefObject<HTMLElement | null>;
  focusFirst: React.MutableRefObject<boolean>;
  mousePress: React.MutableRefObject<boolean>;
} | null>(null);

function ContextMenuSub(props: React.ComponentProps<typeof ContextMenuPrimitive.Sub>) {
  const trigger = React.useRef<HTMLElement | null>(null);
  const content = React.useRef<HTMLElement | null>(null);
  const focusFirst = React.useRef(false);
  const mousePress = React.useRef(false);
  const value = React.useMemo(() => ({ trigger, content, focusFirst, mousePress }), []);
  const [open = false, setOpen] = useControllableState({
    prop: props.open,
    defaultProp: props.defaultOpen,
    onChange: props.onOpenChange,
  });
  const onOpenChange = (next: boolean) => {
    if (!next && mousePress.current) return;
    setOpen(next);
  };
  return (
    <SubFocusContext.Provider value={value}>
      <ContextMenuPrimitive.Sub {...props} {...(Platform.OS === 'web' && { open, onOpenChange })} />
    </SubFocusContext.Provider>
  );
}
ContextMenuSub.displayName = 'ContextMenuSub';

function firstItem(menu: HTMLElement): HTMLElement | undefined {
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"],[role="checkbox"],[role="radio"]'))
    .find((item) => item.closest('[role="menu"]') === menu && item.getAttribute('aria-disabled') !== 'true');
}

// ArrowRight opens a sub menu into its first item and ArrowLeft closes it back to its trigger, the WAI-ARIA menu pattern v2's Radix menu follows.
const ContextMenuSubTrigger = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.SubTrigger>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.SubTrigger> & { inset?: boolean }
>(function ContextMenuSubTrigger({ className, inset, children, ...props }, ref) {
  const { trigger, content, focusFirst, mousePress } = React.useContext(SubFocusContext)!;
  const { open, onOpenChange } = ContextMenuPrimitive.useSubContext();
  const hover = useSubMenuHover({ trigger, content, open, onOpenChange, disabled: !!props.disabled, mousePress });
  const setTriggerRef = React.useCallback((node: View | null) => {
    trigger.current = node as unknown as HTMLElement | null;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref, trigger]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    (props as { onKeyDown?: React.KeyboardEventHandler }).onKeyDown?.(event);
    if (event.defaultPrevented || event.key !== 'ArrowRight' || props.disabled) return;
    event.preventDefault();
    if (open && content.current) {
      firstItem(content.current)?.focus({ preventScroll: true });
    } else if (!open) {
      focusFirst.current = true;
      onOpenChange(true);
    }
  };
  return (
    // v2 MenuRow (menu-row/index.tsx:60,69) uses gap-2 before the chevron.
    <TextClassContext.Provider value="select-none text-base">
      <ContextMenuPrimitive.SubTrigger
        ref={Platform.OS === 'web' ? setTriggerRef : ref}
        className={cn(
          'flex cursor-default select-none flex-row items-center gap-2 min-h-11 rounded-md px-2.5 py-1.5 text-base outline-none web:focus:bg-accent',
          // v2 AnchoredSubTrigger: an open sub menu's trigger rests on bg-muted; focus still paints bg-accent
          open && 'bg-muted',
          inset && 'pl-8',
          props.disabled && 'opacity-45',
          className,
        )}
        {...props}
        {...(Platform.OS === 'web' && {
          onKeyDown,
          onPointerMove(event) {
            props.onPointerMove?.(event);
            if (!event.defaultPrevented) hover.onPointerMove(event as unknown as React.PointerEvent);
          },
          onPointerLeave(event) {
            props.onPointerLeave?.(event);
            if (!event.defaultPrevented) hover.onPointerLeave(event as unknown as React.PointerEvent);
          },
          onPointerDown(event) {
            props.onPointerDown?.(event);
            if (!event.defaultPrevented) hover.onPointerDown(event as unknown as React.PointerEvent);
          },
          onPress(event) {
            props.onPress?.(event);
            if (!event.defaultPrevented) mousePress.current = false;
          },
        })}
      >
        {props.asChild ? children : (state) => (
          <>
            {typeof children === 'function' ? children(state) : children}
            {/* v2 dropdown-menu/index.tsx AnchoredSubTrigger trailing={<Icon name="chevronRight" />} */}
            <View className="ml-auto"><ChevronRightIcon size={18} /></View>
          </>
        )}
      </ContextMenuPrimitive.SubTrigger>
    </TextClassContext.Provider>
  );
});
ContextMenuSubTrigger.displayName = 'ContextMenuSubTrigger';

const ContextMenuSubContent = React.forwardRef<
  React.ComponentRef<typeof ContextMenuPrimitive.SubContent>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.SubContent>
>(function ContextMenuSubContent({ className, ...props }, ref) {
  const { trigger, content, focusFirst } = React.useContext(SubFocusContext)!;
  const { open, onOpenChange } = ContextMenuPrimitive.useSubContext();
  const setContentRef = React.useCallback((node: View | null) => {
    content.current = node as unknown as HTMLElement | null;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref, content]);
  React.useEffect(() => {
    const node = content.current;
    if (Platform.OS !== 'web' || !open || !node || !focusFirst.current) return;
    focusFirst.current = false;
    firstItem(node)?.focus({ preventScroll: true });
  }, [open, content, focusFirst]);
  // The primitives capture Escape, so return focus on close unless the root has removed the trigger.
  React.useEffect(() => {
    const node = content.current;
    if (Platform.OS !== 'web' || !open || !node) return;
    return () => {
      const { current: target } = trigger;
      const active = document.activeElement;
      if (target?.isConnected && (active === document.body || !active || node.contains(active))) {
        target.focus({ preventScroll: true });
      }
    };
  }, [open, content, trigger]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    (props as { onKeyDown?: React.KeyboardEventHandler }).onKeyDown?.(event);
    if (event.defaultPrevented || event.key !== 'ArrowLeft') return;
    if ((event.target as HTMLElement).closest('[role="menu"]') !== event.currentTarget) return;
    event.preventDefault();
    onOpenChange(false);
    trigger.current?.focus({ preventScroll: true });
  };
  return (
    <ContextMenuPrimitive.SubContent
      ref={Platform.OS === 'web' ? setContentRef : ref}
      className={cn(
        // v2's flat anchored panel (rounded-lg, hairline border, no shadow) with p-1.5 from dropdown-menu/index.tsx.
        'z-50 min-w-50 overflow-hidden rounded-lg border border-border bg-popover p-1.5 text-popover-foreground',
        className,
      )}
      {...props}
      {...(Platform.OS === 'web' && { onKeyDown })}
    />
  );
});
ContextMenuSubContent.displayName = 'ContextMenuSubContent';

export {
  ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem,
  ContextMenuCheckboxItem, ContextMenuRadioItem, ContextMenuLabel,
  ContextMenuSeparator, ContextMenuGroup, ContextMenuPortal,
  ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger,
  ContextMenuRadioGroup,
};
