import * as React from 'react';
import { View, Text } from 'react-native';
import { Checkbox as CheckboxPrimitive } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { MinTargetBand } from '../../scale/min-target';

const Checkbox = React.forwardRef<
  React.ComponentRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root> & { indeterminate?: boolean }
>(function Checkbox({ className, indeterminate, ...props }, ref) {
  const Indicator = indeterminate ? View : CheckboxPrimitive.Indicator;
  return (
    <CheckboxPrimitive.Root
      ref={ref}
      className={cn(
        'h-4 w-4 shrink-0 rounded-sm border border-primary web:ring-offset-background web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring web:focus-visible:ring-offset-2',
        (props.checked || indeterminate) && 'bg-primary',
        props.disabled && 'web:cursor-not-allowed opacity-50',
        className,
      )}
      {...props}
      {...(indeterminate && { 'aria-checked': 'mixed' as const })}
    >
      <Indicator className="flex items-center justify-center text-current">
        <Text className="text-xs text-primary-foreground">{indeterminate ? '−' : '\u2713'}</Text>
      </Indicator>
      <MinTargetBand square />
    </CheckboxPrimitive.Root>
  );
});
Checkbox.displayName = 'Checkbox';

export { Checkbox };
