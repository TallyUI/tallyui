import * as React from 'react';
import { View } from 'react-native';
import { Progress as ProgressPrimitive } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';

type ProgressProps = React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>;

const Progress = React.forwardRef<
  React.ComponentRef<typeof ProgressPrimitive.Root>,
  ProgressProps
>(function Progress({ className, value, max = 100, ...props }, ref) {
  /** Kept within the bar, so what is announced and what is drawn agree. Null stays indeterminate. */
  const shown = value == null ? value : Math.min(Math.max(value || 0, 0), max);
  return (
    <ProgressPrimitive.Root
      ref={ref}
      value={shown}
      max={max}
      className={cn('relative h-4 w-full overflow-hidden rounded-full bg-secondary', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className="h-full w-full flex-1 rounded-full bg-primary web:transition-all"
        style={{ transform: `translateX(-${100 - (max > 0 ? ((shown ?? 0) / max) * 100 : 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
});
Progress.displayName = 'Progress';

export { Progress };
export type { ProgressProps };
