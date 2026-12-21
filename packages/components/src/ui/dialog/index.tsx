import * as React from 'react';
import { View, Text, Pressable, Animated, Dimensions, Platform, ScrollView } from 'react-native';
import { Dialog as DialogPrimitive, TextClassContext } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { MinTargetBand } from '../../scale/min-target';
import { useShortcutBlock } from '../../shell/shortcuts';
import { useOverlayMotion, SHEET_MOTION, DIALOG_MOTION } from './motion';
import { IconButton } from '../icon-button';
import { XIcon } from '../icon/x-icon';

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(function DialogOverlay({ className, ...props }, ref) {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      className={cn('fixed inset-0 z-50 bg-scrim', className)}
      {...props}
    />
  );
});
DialogOverlay.displayName = 'DialogOverlay';

/** Where the content sits: centred (the default; a full-screen flex wrapper centres it, as in v2), or a full-height sheet on the left or right edge, full width on a phone. */
// WCPOS v2's dialog surface is bg-card.
const SIDE_CLASS = {
  center: 'z-50 w-full max-w-lg max-h-full gap-4 rounded-lg border border-border bg-card p-6 shadow-lg',
  // v2's left sheets (Add Fee, Add Discount: fee.jpg, coupon.jpg) sit their title, body and footer 16 px in.
  left: 'fixed left-0 top-0 bottom-0 z-50 h-full w-full max-w-lg gap-4 rounded-none border-r border-border bg-card p-4 shadow-lg',
  right: 'fixed right-0 top-0 bottom-0 z-50 h-full w-full max-w-lg gap-4 rounded-none border-l border-border bg-card p-6 shadow-lg',
} as const;

/** The X sits 8 px above the panel's top padding so it stays level with the title, as v2's receipt.jpg; the last bare p/py/pt token is the one tailwind-merge kept. */
function closeTop(panelClass: string): 'top-2' | 'top-4' {
  const top = panelClass.split(/\s+/).filter((token) => /^(p|py|pt)-\d+(\.\d+)?$/.test(token)).pop();
  return top?.split('-')[1] === '4' ? 'top-2' : 'top-4';
}

const DialogContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    side?: keyof typeof SIDE_CLASS;
    /** v2's dialog chrome: a close X at the right, level with the title; opt-in so existing dialogs are unchanged (desk ruling 18 Nov). */
    showClose?: boolean;
    /** v2's dialog chrome: the close X's accessible name; opt-in so existing dialogs are unchanged (desk ruling 18 Nov). */
    closeLabel?: string;
  }
>(function DialogContent({ className, children, side = 'center', showClose = false, closeLabel = 'Close', ...props }, ref) {
  const { open } = DialogPrimitive.useRootContext();
  useShortcutBlock(open);
  const { mounted, scrim, panel } = useOverlayMotion(open, true, side === 'center' ? DIALOG_MOTION : SHEET_MOTION);
  const [width, setWidth] = React.useState(() => Dimensions.get('window').width);
  const panelClass = cn(SIDE_CLASS[side], className);
  const close = showClose ? (
    // v2's X is level with the title: a 16 px top padding lifts the title 8 px, so the X sits 8 px higher too (top-2).
    <View className={`absolute right-4 ${closeTop(panelClass)}`}>
      <DialogClose asChild>
        <IconButton variant="ghost" size="sm" testID={props.testID ? `${props.testID}-close` : 'dialog-close'} accessibilityLabel={closeLabel}><XIcon size={18} /><MinTargetBand square /></IconButton>
      </DialogClose>
    </View>
  ) : null;

  // WCPOS v2 panel-in-left / panel-out-left and panel-in-right / panel-out-right.
  if (side === 'left' || side === 'right') {
    if (!mounted) return null;
    const { style, ...propsWithoutStyle } = props;
    return (
      <DialogPortal forceMount>
        <Animated.View className="fixed inset-0 z-50" style={{ opacity: scrim }} pointerEvents={open ? 'auto' : 'none'}>
          {/* The scrim is no Tab stop and is hidden from screen readers; aria-modal is on the content. */}
          <DialogOverlay
            forceMount
            className="absolute inset-0"
            tabIndex={-1}
            focusable={false}
            accessible={false}
            importantForAccessibility="no"
            aria-hidden
            accessibilityElementsHidden
          />
        </Animated.View>
        <DialogPrimitive.Content forceMount asChild ref={ref} className={panelClass} {...propsWithoutStyle}>
          <Animated.View
            style={[style, { transform: [{ translateX: panel.interpolate({ inputRange: [0, 1], outputRange: side === 'left' ? [-width, 0] : [width, 0] }) }] }]}
            pointerEvents={open ? 'auto' : 'none'}
            onLayout={(e) => { if (e.nativeEvent.layout.width) setWidth(e.nativeEvent.layout.width); }}
          >
            {children}
            {close}
          </Animated.View>
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  }

  if (!mounted) return null;
  const { style, ...propsWithoutStyle } = props;
  // WCPOS v2 dialog-in / dialog-out.
  return (
    <DialogPortal forceMount>
      <Animated.View className="fixed inset-0 z-50" style={{ opacity: scrim }} pointerEvents={open ? 'auto' : 'none'}>
        {/* The scrim is no Tab stop and is hidden from screen readers; aria-modal is on the content. */}
        <DialogOverlay
          forceMount
          className="absolute inset-0"
          tabIndex={-1}
          focusable={false}
          accessible={false}
          importantForAccessibility="no"
          aria-hidden
          accessibilityElementsHidden
        />
      </Animated.View>
      {/* v2's overlay: a full-screen flex wrapper centres the panel with an 8 px inset; box-none lets clicks reach the scrim. */}
      <View className="fixed inset-0 z-50 flex items-center justify-center p-2" pointerEvents="box-none">
        <DialogPrimitive.Content forceMount asChild ref={ref} className={panelClass} {...propsWithoutStyle}>
          <Animated.View
            style={[style, { opacity: panel, transform: Platform.OS === 'web' ? [{ scale: panel.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] }) }] : undefined }]}
            pointerEvents={open ? 'auto' : 'none'}
          >
            {children}
            {close}
          </Animated.View>
        </DialogPrimitive.Content>
      </View>
    </DialogPortal>
  );
});
DialogContent.displayName = 'DialogContent';

function DialogHeader({ className, ...props }: React.ComponentPropsWithoutRef<typeof View>) {
  return (
    <View className={cn('flex flex-col gap-1.5 text-center sm:text-left', className)} {...props} />
  );
}

// react-native-web's ScrollView base style (flexGrow 1) beats a grow-0 class, so the body's flex values go in its style:
// it keeps its content height and shrinks, then scrolls, only when the capped panel is shorter (order-filter-bar.tsx does the same).
const DIALOG_BODY_FLEX = { flexGrow: 0, flexShrink: 1 } as const;

/** v2's DialogBody scrolls between the title and a footer. */
function DialogBody({ className, contentContainerClassName, style, ...props }: React.ComponentPropsWithoutRef<typeof ScrollView>) {
  return (
    <ScrollView
      className={cn('-mx-1 -my-1', className)}
      style={[DIALOG_BODY_FLEX, style]}
      contentContainerClassName={cn('gap-4 px-1 py-1', contentContainerClassName)}
      {...props}
    />
  );
}

function DialogFooter({ className, bordered = false, ...props }: React.ComponentPropsWithoutRef<typeof View> & {
  /** v2's dialog chrome: a top divider above the actions; opt-in so existing dialogs are unchanged (desk ruling 18 Nov). */
  bordered?: boolean;
}) {
  return (
    <View className={cn('flex flex-col-reverse sm:flex-row sm:justify-end sm:gap-2', bordered && 'border-t border-border pt-4', className)} {...props} />
  );
}

const TITLE_CLASS = 'text-lg font-semibold leading-none text-foreground';

/** tailwind-merge drops `leading-none` when a caller passes a text size; put it back unless the caller set a leading. */
function titleClass(className?: string) {
  const merged = cn(TITLE_CLASS, className);
  return /\bleading-/.test(merged) ? merged : `${merged} leading-none`;
}

const DialogTitle = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(function DialogTitle({ className, ...props }, ref) {
  const merged = titleClass(className);
  return (
    <TextClassContext.Provider value={merged}>
      <DialogPrimitive.Title ref={ref} className={merged} {...props} />
    </TextClassContext.Provider>
  );
});
DialogTitle.displayName = 'DialogTitle';

const DialogDescription = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(function DialogDescription({ className, ...props }, ref) {
  return (
    <DialogPrimitive.Description ref={ref} className={cn('text-sm text-muted-foreground', className)} {...props} />
  );
});
DialogDescription.displayName = 'DialogDescription';

export {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogClose,
};
