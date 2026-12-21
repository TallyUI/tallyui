import * as React from 'react';
import {
  Platform,
  Pressable,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type LayoutRectangle,
} from 'react-native';
import { useAugmentedRef, useControllableState, useRelativePosition, type LayoutPosition } from '../hooks';
import { listenBackDismiss } from '../hooks/back-dismiss';
import { measureTrigger, useRemeasureOnResize } from '../hooks/measure-trigger';
import { listenOutsidePress } from '../hooks/outside-press';
import { isTopLayer, isTopPressLayer, pushLayer, removeLayer } from '../layer-stack';
import { Portal as RNPortal } from '../portal';
import { Slot, composeRefs } from '../slot';
import type {
  CloseProps,
  ContentProps,
  OverlayProps,
  PortalProps,
  RootContext as RootContextType,
  RootProps,
  TriggerProps,
} from './types';

// ---------------------------------------------------------------------------
// Internal context (nativeID for aria linkage)
// ---------------------------------------------------------------------------

interface InternalContextValue {
  nativeID: string;
  triggerRef: React.MutableRefObject<View | null>;
  overlayCount: React.MutableRefObject<number>;
}

const InternalContext = React.createContext<InternalContextValue | null>(null);

function useInternalContext() {
  const context = React.useContext(InternalContext);
  if (!context) {
    throw new Error(
      'Popover compound components cannot be rendered outside the Popover.Root component'
    );
  }
  return context;
}

// ---------------------------------------------------------------------------
// Root context (open state + positioning data)
// ---------------------------------------------------------------------------

const RootContext = React.createContext<RootContextType | null>(null);

function useRootContext(): RootContextType {
  const context = React.useContext(RootContext);
  if (!context) {
    throw new Error(
      'Popover compound components cannot be rendered outside the Popover.Root component'
    );
  }
  return context;
}

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

function Root({ open: openProp, defaultOpen, onOpenChange: onOpenChangeProp, children }: RootProps) {
  const nativeID = React.useId();
  const [open = false, onOpenChange] = useControllableState({
    prop: openProp,
    defaultProp: defaultOpen,
    onChange: onOpenChangeProp,
  });
  const [triggerPosition, setTriggerPosition] = React.useState<LayoutPosition | null>(null);
  const [contentLayout, setContentLayout] = React.useState<LayoutRectangle | null>(null);
  const triggerRef = React.useRef<View | null>(null);
  const overlayCount = React.useRef(0);

  return (
    <InternalContext.Provider value={{ nativeID, triggerRef, overlayCount }}>
      <RootContext.Provider
        value={{
          open,
          onOpenChange,
          triggerPosition,
          setTriggerPosition,
          contentLayout,
          setContentLayout,
        }}
      >
        {children}
      </RootContext.Provider>
    </InternalContext.Provider>
  );
}

Root.displayName = 'PopoverRoot';

// ---------------------------------------------------------------------------
// Trigger
// ---------------------------------------------------------------------------

const Trigger = React.forwardRef<View, TriggerProps>(function Trigger(
  { asChild, onPress: onPressProp, disabled, ...props },
  ref
) {
  const { open, onOpenChange, setTriggerPosition } = useRootContext();
  const { triggerRef } = useInternalContext();

  const augmentedRef = useAugmentedRef<View>({
    ref,
    methods: {
      open: () => {
        onOpenChange(true);
        measureTrigger(augmentedRef.current, setTriggerPosition);
      },
      close: () => {
        setTriggerPosition(null);
        onOpenChange(false);
      },
    },
  });

  useRemeasureOnResize(open, () => augmentedRef.current, setTriggerPosition);

  React.useLayoutEffect(() => {
    triggerRef.current = augmentedRef.current;
  });

  const onPress = React.useCallback(
    (ev: GestureResponderEvent) => {
      if (disabled) return;
      measureTrigger(augmentedRef.current, setTriggerPosition);
      onOpenChange(!open);
      onPressProp?.(ev);
    },
    [augmentedRef, disabled, onOpenChange, onPressProp, open, setTriggerPosition]
  );

  const Component = asChild ? Slot : Pressable;

  return (
    <Component
      ref={augmentedRef}
      role="button"
      aria-disabled={disabled || undefined}
      onPress={onPress}
      disabled={disabled || undefined}
      {...props}
    />
  );
});

Trigger.displayName = 'PopoverTrigger';

// ---------------------------------------------------------------------------
// Portal
// ---------------------------------------------------------------------------

function Portal({ forceMount, hostName, children }: PortalProps) {
  const internalValue = useInternalContext();
  const rootValue = useRootContext();

  if (!forceMount && !rootValue.open) {
    return null;
  }

  return (
    <RNPortal hostName={hostName} name={`${internalValue.nativeID}_portal`}>
      <InternalContext.Provider value={internalValue}>
        <RootContext.Provider value={rootValue}>{children}</RootContext.Provider>
      </InternalContext.Provider>
    </RNPortal>
  );
}

Portal.displayName = 'PopoverPortal';

// ---------------------------------------------------------------------------
// Overlay
// ---------------------------------------------------------------------------

const Overlay = React.forwardRef<View, OverlayProps>(function Overlay(
  { asChild, forceMount, onPress: onPressProp, closeOnPress = true, ...props },
  ref
) {
  const { open, onOpenChange, setTriggerPosition, setContentLayout } = useRootContext();
  const { overlayCount } = useInternalContext();

  // While an Overlay renders, an outside press is the Overlay's to handle.
  React.useLayoutEffect(() => {
    if (!forceMount && !open) return;
    overlayCount.current += 1;
    return () => {
      overlayCount.current -= 1;
    };
  }, [open, forceMount, overlayCount]);

  const onPress = React.useCallback(
    (ev: GestureResponderEvent) => {
      if (closeOnPress) {
        setTriggerPosition(null);
        setContentLayout(null);
        onOpenChange(false);
      }
      onPressProp?.(ev);
    },
    [closeOnPress, onOpenChange, onPressProp, setContentLayout, setTriggerPosition]
  );

  if (!forceMount && !open) {
    return null;
  }

  const Component = asChild ? Slot : Pressable;

  return <Component ref={ref} onPress={onPress} {...props} />;
});

Overlay.displayName = 'PopoverOverlay';

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

const Content = React.forwardRef<View, ContentProps>(function Content(
  {
    asChild,
    forceMount,
    align = 'start',
    side = 'bottom',
    sideOffset = 0,
    alignOffset = 0,
    avoidCollisions = true,
    insets,
    style,
    disablePositioningStyle,
    onLayout: onLayoutProp,
    onEscapeKeyDown,
    onPointerDownOutside,
    onInteractOutside,
    ...props
  },
  ref
) {
  const { open, onOpenChange, triggerPosition, setTriggerPosition, contentLayout, setContentLayout } =
    useRootContext();
  const { nativeID, triggerRef, overlayCount } = useInternalContext();

  const contentRef = React.useRef<View | null>(null);
  const composedRef = React.useMemo(() => composeRefs(ref, contentRef), [ref]);

  const onEscapeKeyDownRef = React.useRef(onEscapeKeyDown);
  const onPointerDownOutsideRef = React.useRef(onPointerDownOutside);
  const onInteractOutsideRef = React.useRef(onInteractOutside);
  const closeRef = React.useRef(() => {});
  onEscapeKeyDownRef.current = onEscapeKeyDown;
  onPointerDownOutsideRef.current = onPointerDownOutside;
  onInteractOutsideRef.current = onInteractOutside;
  closeRef.current = () => {
    setTriggerPosition(null);
    setContentLayout(null);
    onOpenChange(false);
  };

  // Android back dismisses the topmost open layer. On web, Escape and a press outside
  // content and trigger dismiss the topmost open layer
  // (see layer-stack.ts). Mouse and pen at pointerdown; touch waits for the click (outside-press.ts),
  // so a scroll that starts outside keeps it open.
  React.useEffect(() => {
    if (open && Platform.OS === 'android') {
      return listenBackDismiss(nativeID, undefined, (event) => {
        onEscapeKeyDownRef.current?.(event);
        if (!event.defaultPrevented) closeRef.current();
      });
    }
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    pushLayer(nativeID);
    // Capture Escape before a focused react-native-web TextInput stops keydown.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !isTopLayer(nativeID)) return;
      onEscapeKeyDownRef.current?.(event);
      if (event.defaultPrevented) return;
      closeRef.current();
      event.stopPropagation();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!isTopPressLayer(nativeID) || overlayCount.current !== 0) return;
      const target = event.target;
      const contentNode = contentRef.current as unknown as Node | null;
      const triggerNode = triggerRef.current as unknown as Node | null;
      if (target instanceof Node && (contentNode?.contains(target) || triggerNode?.contains(target))) {
        return;
      }
      const outside = new CustomEvent('popover.pointerDownOutside', {
        cancelable: true,
        detail: { originalEvent: event },
      });
      onPointerDownOutsideRef.current?.(outside);
      onInteractOutsideRef.current?.(outside);
      if (!outside.defaultPrevented) closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown, true);
    const stopOutside = listenOutsidePress(onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      stopOutside();
      removeLayer(nativeID);
    };
  }, [open, nativeID, triggerRef, overlayCount]);

  const positionStyle = useRelativePosition({
    align,
    avoidCollisions,
    triggerPosition,
    contentLayout,
    alignOffset,
    insets,
    sideOffset,
    side,
    disablePositioningStyle,
  });
  const lastPositionStyle = React.useRef<typeof positionStyle | undefined>(undefined);
  if (open) lastPositionStyle.current = positionStyle;

  const onLayout = React.useCallback(
    (event: LayoutChangeEvent) => {
      setContentLayout(event.nativeEvent.layout);
      onLayoutProp?.(event);
    },
    [onLayoutProp, setContentLayout]
  );

  if (!forceMount && !open) {
    return null;
  }

  const Component = asChild ? Slot : View;

  return (
    <Component
      ref={composedRef}
      role="dialog"
      nativeID={nativeID}
      aria-labelledby={`${nativeID}_title`}
      aria-describedby={`${nativeID}_description`}
      aria-modal={true}
      style={[!open && forceMount ? lastPositionStyle.current ?? positionStyle : positionStyle, style]}
      onLayout={onLayout}
      {...props}
    />
  );
});

Content.displayName = 'PopoverContent';

// ---------------------------------------------------------------------------
// Close
// ---------------------------------------------------------------------------

const Close = React.forwardRef<View, CloseProps>(function Close(
  { asChild, onPress: onPressProp, disabled, ...props },
  ref
) {
  const { onOpenChange, setTriggerPosition, setContentLayout } = useRootContext();

  const onPress = React.useCallback(
    (ev: GestureResponderEvent) => {
      if (disabled) return;
      setTriggerPosition(null);
      setContentLayout(null);
      onOpenChange(false);
      onPressProp?.(ev);
    },
    [disabled, onOpenChange, onPressProp, setContentLayout, setTriggerPosition]
  );

  const Component = asChild ? Slot : Pressable;

  return (
    <Component
      ref={ref}
      role="button"
      aria-disabled={disabled || undefined}
      onPress={onPress}
      disabled={disabled || undefined}
      {...props}
    />
  );
});

Close.displayName = 'PopoverClose';

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export {
  Close,
  Content,
  Overlay,
  Portal,
  Root,
  Trigger,
  useRootContext,
};
