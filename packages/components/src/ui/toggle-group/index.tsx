import * as React from 'react';
import { ToggleGroup as ToggleGroupPrimitive, toggleGroupUtils, TextClassContext } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { type VariantProps } from 'class-variance-authority';
import { toggleVariants, toggleTextVariants } from '../toggle';

type ToggleGroupProps = React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Root> &
  { attached?: boolean } &
  VariantProps<typeof toggleVariants>;

const ToggleGroupIndexContext = React.createContext(0);
const ToggleGroupContext = React.createContext<Pick<ToggleGroupProps, 'variant' | 'size' | 'attached'>>({
  size: 'default',
  variant: 'default',
});

const ToggleGroup = React.forwardRef<
  React.ComponentRef<typeof ToggleGroupPrimitive.Root>,
  ToggleGroupProps
>(function ToggleGroup({ className, variant, size, attached, children, ...props }, ref) {
  // v2 segmented-control/index.tsx:90,134 uses 14 px labels and a 44 px minimum including the border so wrapped labels can grow the group.
  return (
    <ToggleGroupPrimitive.Root
      ref={ref}
      className={cn(attached ? 'flex flex-row items-stretch min-h-ctl gap-0 rounded-lg border border-border bg-card overflow-hidden' : 'flex flex-row items-center justify-center gap-1', className)}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size, attached }}>
        {attached ? React.Children.toArray(children).map((child, index) => (
          <ToggleGroupIndexContext.Provider key={index} value={index}>{child}</ToggleGroupIndexContext.Provider>
        )) : children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  );
});
ToggleGroup.displayName = 'ToggleGroup';

type ToggleGroupItemProps = React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleVariants>;

const ToggleGroupItem = React.forwardRef<
  React.ComponentRef<typeof ToggleGroupPrimitive.Item>,
  ToggleGroupItemProps
>(function ToggleGroupItem({ className, variant, size, ...props }, ref) {
  const context = React.useContext(ToggleGroupContext);
  const index = React.useContext(ToggleGroupIndexContext);
  const pressed = toggleGroupUtils.getIsSelected(ToggleGroupPrimitive.useRootContext().value, props.value);

  return (
    <TextClassContext.Provider
      value={cn(toggleTextVariants({
        variant: variant || context.variant,
        size: size || context.size,
      }), context.attached && 'text-base', context.attached && (pressed ? 'text-selected-foreground' : 'text-muted-foreground'))}
    >
      <ToggleGroupPrimitive.Item
        ref={ref}
        className={cn(
          toggleVariants({
            variant: variant || context.variant,
            size: size || context.size,
          }),
          context.attached && 'flex-1 rounded-none border-0 h-auto py-1.5',
          // The group's overflow-hidden clips an outset ring, so attached items draw it inset.
          context.attached && 'web:focus-visible:ring-inset web:focus-visible:ring-offset-0',
          context.attached && index > 0 && 'border-l border-border',
          context.attached && !pressed && 'web:hover:bg-accent',
          pressed && (context.attached ? 'bg-selected web:hover:bg-selected' : 'bg-muted text-accent-foreground'),
          className,
        )}
        {...props}
      />
    </TextClassContext.Provider>
  );
});
ToggleGroupItem.displayName = 'ToggleGroupItem';

export { ToggleGroup, ToggleGroupItem };
export type { ToggleGroupProps, ToggleGroupItemProps };
