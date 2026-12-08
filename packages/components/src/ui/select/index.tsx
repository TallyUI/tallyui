import * as React from 'react';
import { View } from 'react-native';
import { Select as SelectPrimitive } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { CheckIcon } from '../icon/check-icon';
import { ChevronDownIcon } from '../icon/chevron-down-icon';
import { useShortcutBlock } from '../../shell/shortcuts';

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
  return (
    <SelectPrimitive.Trigger
      ref={ref}
      className={cn(
        'flex h-10 w-full flex-row items-center justify-between rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground web:ring-offset-background web:focus:outline-none web:focus:ring-2 web:focus:ring-ring web:focus:ring-offset-2',
        className,
      )}
      {...props}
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

const SelectContent = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(function SelectContent({ className, children, ...props }, ref) {
  const { open } = SelectPrimitive.useRootContext();
  useShortcutBlock(open); // #1545 ruling (a): a picker silences chords while open
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={ref}
        // v2's `min-w-32` floor (monorepo select/index.tsx:171-174); the primitive's
        // Content raises it to the trigger's width with an inline minWidth.
        className={cn(
          'relative z-50 min-w-[8rem] overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md',
          className,
        )}
        {...props}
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
              slot; inset-y-0 keeps it centred on a taller row. Decorative: aria-checked says it. */}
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
  return (
    <SelectPrimitive.Separator ref={ref} className={cn('-mx-1 my-1 h-px bg-muted', className)} {...props} />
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
