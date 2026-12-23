import * as React from 'react';
import { Platform, StyleSheet, View, type PressableStateCallbackType } from 'react-native';
import { DropdownMenu as DropdownMenuPrimitive, TextClassContext, useControllableState } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useSubMenuHover } from '../../lib/sub-menu-hover';
import { useShortcutBlock } from '../../shell/shortcuts';
import { CheckIcon } from '../icon/check-icon';
import { ChevronRightIcon } from '../icon/chevron-right-icon';
import {
  SHEET_CAPTION_CLASS, SHEET_LABEL_ROW_CLASS, SHEET_OVERLAY_PROPS, SHEET_PANEL_CLASS, SHEET_SEPARATOR_CLASS,
  SheetContext, SheetPanel, SheetScrim, useSheet,
} from '../sheet';

const DropdownMenu = DropdownMenuPrimitive.Root;
const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
const DropdownMenuGroup = DropdownMenuPrimitive.Group;
const DropdownMenuPortal = DropdownMenuPrimitive.Portal;
const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;

// zIndex 50 matches the Content's z-50 and a Dialog's fixed z-50 layer: without it the overlay stacks under an open
// Dialog, which then takes the press (#2038). It sits before the Content in the portal, so the menu stays on top.
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

const DropdownMenuContent = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content> & {
    /** Renders a transparent overlay that fills the screen under the menu, in the same portal; a press on it closes the menu, as v2's MenuScrim does. Default true; pass false for a menu that must let presses through. */
    overlay?: boolean;
    /** The overlay's testID. */
    overlayTestID?: string;
  }
>(function DropdownMenuContent({ className, sideOffset = 4, overlay = true, overlayTestID, ...props }, ref) {
  const { open } = DropdownMenuPrimitive.useRootContext();
  useShortcutBlock(open); // #1545 ruling (a): a picker silences chords while open
  const sheet = useSheet(open);
  const { scrimRef } = sheet;
  // The node itself, not a flag: a window that crosses the phone line while the menu is open mounts another one, and
  // focus follows it. The portal host mounts it after the menu opens.
  const [node, setNode] = React.useState<HTMLElement | null>(null);
  const setContentRef = React.useCallback((next: React.ComponentRef<typeof DropdownMenuPrimitive.Content> | null) => {
    setNode(next as unknown as HTMLElement | null);
    if (typeof ref === 'function') ref(next);
    else if (ref) ref.current = next;
  }, [ref]);

  React.useEffect(() => {
    if (Platform.OS !== 'web' || !open || !node) return;
    const returnTarget = document.activeElement;
    // A mouse press on the scrim focuses it.
    const scrim = scrimRef.current as unknown as HTMLElement | null;
    node.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (returnTarget instanceof HTMLElement && returnTarget.isConnected &&
          (active === document.body || !active || node.contains(active) || scrim?.contains(active))) {
        returnTarget.focus({ preventScroll: true });
      }
    };
  }, [open, node, scrimRef]);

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
  if (sheet.phone) {
    if (!sheet.mounted) return null;
    const { children, ...rest } = props;
    return (
      <DropdownMenuPrimitive.Portal forceMount>
        <SheetScrim sheet={sheet}><DropdownMenuPrimitive.Overlay {...SHEET_OVERLAY_PROPS} testID={overlayTestID} /></SheetScrim>
        <DropdownMenuPrimitive.Content
          {...rest}
          ref={Platform.OS === 'web' ? setContentRef : ref}
          forceMount
          asChild
          disablePositioningStyle
          className={cn(className, SHEET_PANEL_CLASS)}
          {...(Platform.OS === 'web' && { tabIndex: -1 as const, onKeyDown, onContextMenu })}
        >
          <SheetPanel sheet={sheet}>{children}</SheetPanel>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    );
  }
  return (
    <DropdownMenuPrimitive.Portal>
      {overlay ? (
        // focusable={false}: RN Pressable defaults it to true on Android, where accessible={false} alone leaves a TalkBack and hardware-keyboard stop (#2013, #2042). aria-hidden: react-native-web drops accessibilityElementsHidden, so the web needs it to hide the overlay from screen readers.
        <DropdownMenuPrimitive.Overlay testID={overlayTestID} style={overlayStyle}
          tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
      ) : null}
      <DropdownMenuPrimitive.Content
        ref={Platform.OS === 'web' ? setContentRef : ref}
        sideOffset={sideOffset}
        className={cn(
          // v2's flat anchored panel (rounded-lg, hairline border, no shadow) with p-1.5 from dropdown-menu/index.tsx.
          'z-50 min-w-50 overflow-hidden rounded-lg border border-border bg-popover p-1.5 text-popover-foreground web:outline-none',
          className,
        )}
        {...props}
        {...(Platform.OS === 'web' && { tabIndex: -1 as const, onKeyDown, onContextMenu })}
      />
    </DropdownMenuPrimitive.Portal>
  );
});
DropdownMenuContent.displayName = 'DropdownMenuContent';

// v2 MenuRow (menu-row/index.tsx:60,69) uses min-h-row px-2.5 py-1.5 rounded-md text-base.
// TallyUI uses min-h-11 because scale.css is opt-in.
const DropdownMenuItem = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item> & { inset?: boolean }
>(function DropdownMenuItem({ className, inset, ...props }, ref) {
  return (
    <TextClassContext.Provider value="select-none text-base">
      <DropdownMenuPrimitive.Item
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
DropdownMenuItem.displayName = 'DropdownMenuItem';

// v2 menu-row/index.tsx:72-79 reserves the leading slot for checks and the checkbox BOX at :106-110.
const DropdownMenuCheckboxItem = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.CheckboxItem>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.CheckboxItem>
>(function DropdownMenuCheckboxItem({ className, children, checked, ...props }, ref) {
  return (
    <TextClassContext.Provider value="select-none text-base">
      <DropdownMenuPrimitive.CheckboxItem
        ref={ref}
        checked={checked}
        className={cn(
          // v2 MenuRow (menu-row/index.tsx:60,69) uses gap-2.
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
      </DropdownMenuPrimitive.CheckboxItem>
    </TextClassContext.Provider>
  );
});
DropdownMenuCheckboxItem.displayName = 'DropdownMenuCheckboxItem';

const DropdownMenuRadioItem = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.RadioItem>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.RadioItem>
>(function DropdownMenuRadioItem({ className, children, ...props }, ref) {
  return (
    <TextClassContext.Provider value="select-none text-base">
      <DropdownMenuPrimitive.RadioItem
        ref={ref}
        className={cn(
          // v2 MenuRow (menu-row/index.tsx:60,69) uses gap-2.
          'relative flex cursor-default select-none flex-row items-center gap-2 min-h-11 rounded-md py-1.5 px-2.5 text-base outline-none web:focus:bg-accent web:focus:text-accent-foreground',
          props.disabled && 'opacity-45',
          className,
        )}
        {...props}
      >
        {props.asChild ? children : (state) => (
          <>
            <View aria-hidden className="w-5 items-center">
              <DropdownMenuPrimitive.ItemIndicator><CheckIcon size={16} /></DropdownMenuPrimitive.ItemIndicator>
            </View>
            {typeof children === 'function' ? children(state) : children}
          </>
        )}
      </DropdownMenuPrimitive.RadioItem>
    </TextClassContext.Provider>
  );
});
DropdownMenuRadioItem.displayName = 'DropdownMenuRadioItem';

const DropdownMenuLabel = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label> & { inset?: boolean }
>(function DropdownMenuLabel({ className, inset, ...props }, ref) {
  if (React.useContext(SheetContext)) {
    return (
      <View className={cn(className, SHEET_LABEL_ROW_CLASS, inset && 'pl-8')}>
        <DropdownMenuPrimitive.Label ref={ref} className={SHEET_CAPTION_CLASS} {...props} />
      </View>
    );
  }
  return (
    <DropdownMenuPrimitive.Label
      ref={ref}
      className={cn('px-2.5 py-1.5 text-sm font-semibold', inset && 'pl-8', className)}
      {...props}
    />
  );
});
DropdownMenuLabel.displayName = 'DropdownMenuLabel';

const DropdownMenuSeparator = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>
>(function DropdownMenuSeparator({ className, ...props }, ref) {
  const base = React.useContext(SheetContext) ? SHEET_SEPARATOR_CLASS : '-mx-1.5 my-1 h-px bg-border';
  return (
    <DropdownMenuPrimitive.Separator ref={ref} className={cn(base, className)} {...props} />
  );
});
DropdownMenuSeparator.displayName = 'DropdownMenuSeparator';

const SubFocusContext = React.createContext<{
  trigger: React.MutableRefObject<HTMLElement | null>;
  content: React.MutableRefObject<HTMLElement | null>;
  focusFirst: React.MutableRefObject<boolean>;
  mousePress: React.MutableRefObject<boolean>;
} | null>(null);

function AnchoredSub(props: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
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
      <DropdownMenuPrimitive.Sub {...props} {...(Platform.OS === 'web' && { open, onOpenChange })} />
    </SubFocusContext.Provider>
  );
}

// v2 lays a sub menu flat in a phone's sheet: its trigger becomes a caption and its rows follow.
function DropdownMenuSub(props: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return React.useContext(SheetContext) ? <>{props.children}</> : <AnchoredSub {...props} />;
}
DropdownMenuSub.displayName = 'DropdownMenuSub';

function firstItem(menu: HTMLElement): HTMLElement | undefined {
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"],[role="checkbox"],[role="radio"]'))
    .find((item) => item.closest('[role="menu"]') === menu && item.getAttribute('aria-disabled') !== 'true');
}

// ArrowRight opens a sub menu into its first item and ArrowLeft closes it back to its trigger, the WAI-ARIA menu pattern v2's Radix menu follows.
type SubTriggerProps = React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.SubTrigger> & { inset?: boolean };
const AnchoredSubTrigger = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.SubTrigger>, SubTriggerProps
>(function AnchoredSubTrigger({ className, inset, children, ...props }, ref) {
  const { trigger, content, focusFirst, mousePress } = React.useContext(SubFocusContext)!;
  const { open, onOpenChange } = DropdownMenuPrimitive.useSubContext();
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
    <TextClassContext.Provider value="select-none text-base">
      <DropdownMenuPrimitive.SubTrigger
        ref={Platform.OS === 'web' ? setTriggerRef : ref}
        className={cn(
          // v2 MenuRow (menu-row/index.tsx:60,69) uses gap-2 before the chevron.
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
      </DropdownMenuPrimitive.SubTrigger>
    </TextClassContext.Provider>
  );
});

const RESTING = { pressed: false, hovered: false, focused: false } as PressableStateCallbackType;

const DropdownMenuSubTrigger = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.SubTrigger>, SubTriggerProps
>(function DropdownMenuSubTrigger(props, ref) {
  if (!React.useContext(SheetContext)) return <AnchoredSubTrigger ref={ref} {...props} />;
  const { children, className, inset, testID } = props;
  return (
    <TextClassContext.Provider value={SHEET_CAPTION_CLASS}>
      <View ref={ref} testID={testID} className={cn(className, 'h-9 flex-row items-center gap-2 px-2', inset && 'pl-8')}>
        {typeof children === 'function' ? children(RESTING) : children}
      </View>
    </TextClassContext.Provider>
  );
});
DropdownMenuSubTrigger.displayName = 'DropdownMenuSubTrigger';

type SubContentProps = React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.SubContent>;
const AnchoredSubContent = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.SubContent>, SubContentProps
>(function AnchoredSubContent({ className, ...props }, ref) {
  const { trigger, content, focusFirst } = React.useContext(SubFocusContext)!;
  const { open, onOpenChange } = DropdownMenuPrimitive.useSubContext();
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
    <DropdownMenuPrimitive.SubContent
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

const DropdownMenuSubContent = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.SubContent>, SubContentProps
>(function DropdownMenuSubContent(props, ref) {
  if (!React.useContext(SheetContext)) return <AnchoredSubContent ref={ref} {...props} />;
  return <View ref={ref} testID={props.testID} className={props.className}>{props.children}</View>;
});
DropdownMenuSubContent.displayName = 'DropdownMenuSubContent';

export {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuCheckboxItem, DropdownMenuRadioItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuGroup, DropdownMenuPortal,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
};
