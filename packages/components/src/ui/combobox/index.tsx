import * as React from 'react';
import { View, Pressable, Text, ScrollView, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { Combobox as ComboboxPrimitive, TextClassContext } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useShortcutBlock } from '../../shell/shortcuts';
import { useFontStyle } from '../text/font-text';

const Combobox = ComboboxPrimitive.Root;

const ComboboxTrigger = React.forwardRef<
  React.ComponentRef<typeof ComboboxPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof ComboboxPrimitive.Trigger>
>(function ComboboxTrigger({ className, children, ...props }, ref) {
  return (
    <ComboboxPrimitive.Trigger
      ref={ref}
      className={cn(
        'flex h-10 w-full flex-row items-center justify-between rounded-md border border-input bg-card px-3 py-2 text-sm web:ring-offset-background web:focus:outline-none web:focus:ring-2 web:focus:ring-ring web:focus:ring-offset-2',
        className,
      )}
      {...props}
    >
      {children}
    </ComboboxPrimitive.Trigger>
  );
});
ComboboxTrigger.displayName = 'ComboboxTrigger';

const ComboboxInput = React.forwardRef<
  React.ComponentRef<typeof ComboboxPrimitive.Input>,
  React.ComponentPropsWithoutRef<typeof ComboboxPrimitive.Input>
>(function ComboboxInput({ className, style, ...props }, ref) {
  // As in the #1581 note below, the primitive renders a TextInput despite its View props.
  const placeholderProps: Pick<TextInputProps, 'placeholderTextColorClassName'> = {
    placeholderTextColorClassName: 'accent-muted-foreground',
  };
  return (
    <ComboboxPrimitive.Input
      ref={ref}
      // The primitive's Input is typed as a View but renders a TextInput, so its style is a text style (#1581).
      style={useFontStyle(className, style as StyleProp<TextStyle>) as StyleProp<ViewStyle>}
      className={cn(
        'flex-1 text-sm text-foreground web:outline-none',
        className,
      )}
      {...placeholderProps}
      {...props}
    />
  );
});
ComboboxInput.displayName = 'ComboboxInput';

const ComboboxContent = React.forwardRef<
  React.ComponentRef<typeof ComboboxPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof ComboboxPrimitive.Content>
>(function ComboboxContent({ className, children, ...props }, ref) {
  const { open } = ComboboxPrimitive.useRootContext();
  useShortcutBlock(open); // #1545 ruling (a): a picker silences chords while open
  return (
    <ComboboxPrimitive.Portal>
      <TextClassContext.Provider value="text-popover-foreground">
        <ComboboxPrimitive.Content
          ref={ref}
          className={cn(
            // v2's list size (monorepo combobox.tsx `max-h-75 w-80`): 20rem wide, 18.75rem tall at
            // most. The primitive's inline minWidth (the trigger's width) still wins over `w-80`.
            'z-50 max-h-75 w-80 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md',
            className,
          )}
          {...props}
        >
          {children}
        </ComboboxPrimitive.Content>
      </TextClassContext.Provider>
    </ComboboxPrimitive.Portal>
  );
});
ComboboxContent.displayName = 'ComboboxContent';

// v2's list (monorepo combobox.tsx ComboboxList): the part of Content that scrolls past the cap,
// so an Input placed above it in Content stays put. Not v2's flex-1 with basis 0: under a
// max-height alone that collapses a short list to 0 (Chromium, react-native-web). Grow 0,
// shrink 1 keeps a short list at its natural height and shrinks a long one to fit the cap.
const ComboboxList = React.forwardRef<
  ScrollView,
  React.ComponentPropsWithoutRef<typeof ScrollView>
>(function ComboboxList({ className, style, ...props }, ref) {
  return (
    // "handled": the first tap on an item, with the Input's keyboard up on native, selects it
    // instead of only closing the keyboard.
    <ScrollView ref={ref} keyboardShouldPersistTaps="handled" className={cn(className)}
      style={[{ flexGrow: 0, flexShrink: 1 }, style]} {...props} />
  );
});
ComboboxList.displayName = 'ComboboxList';

const ComboboxItem = React.forwardRef<
  React.ComponentRef<typeof ComboboxPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof ComboboxPrimitive.Item>
>(function ComboboxItem({ className, ...props }, ref) {
  return (
    <ComboboxPrimitive.Item
      ref={ref}
      className={cn(
        'relative flex cursor-default select-none flex-row items-center rounded-sm px-2 py-1.5 text-sm outline-none web:focus:bg-accent web:focus:text-accent-foreground',
        className,
      )}
      {...props}
    />
  );
});
ComboboxItem.displayName = 'ComboboxItem';

const ComboboxEmpty = React.forwardRef<
  View,
  React.ComponentPropsWithoutRef<typeof View>
>(function ComboboxEmpty({ className, ...props }, ref) {
  return (
    <View ref={ref} className={cn('py-6 text-center', className)} {...props}>
      <Text className="text-sm text-muted-foreground">No results found.</Text>
    </View>
  );
});
ComboboxEmpty.displayName = 'ComboboxEmpty';

export {
  Combobox, ComboboxTrigger, ComboboxInput, ComboboxContent, ComboboxList, ComboboxItem, ComboboxEmpty,
};
