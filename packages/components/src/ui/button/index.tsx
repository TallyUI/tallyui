import * as React from 'react';
import { Pressable, type GestureResponderEvent, type MouseEvent as HoverEvent, type PressableProps } from 'react-native';
import { TextClassContext, Slot } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { cva, type VariantProps } from 'class-variance-authority';

const buttonVariants = cva(
  'inline-flex flex-row items-center justify-center gap-2 rounded-md web:ring-offset-background web:transition-colors web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring web:focus-visible:ring-offset-2',
  {
    variants: {
      variant: {
        default: 'bg-primary active:opacity-90',
        destructive: 'bg-destructive active:opacity-90',
        outline: 'border border-input bg-card active:bg-accent',
        'outline-destructive': 'border border-destructive bg-card web:hover:bg-destructive active:bg-destructive',
        secondary: 'bg-secondary active:opacity-80',
        ghost: 'active:bg-accent',
        link: 'web:underline-offset-4 web:hover:underline',
      },
      // v2's lg is h-14 px-6 (56 px), the pane's commit button.
      size: {
        default: 'h-10 px-4 py-2',
        sm: 'h-9 rounded-md px-3',
        lg: 'h-14 rounded-md px-6',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

const buttonTextVariants = cva(
  'web:whitespace-nowrap font-medium',
  {
    variants: {
      variant: {
        default: 'text-primary-foreground',
        destructive: 'text-destructive-foreground',
        outline: 'text-foreground',
        'outline-destructive': 'text-foreground',
        secondary: 'text-secondary-foreground',
        ghost: 'text-foreground',
        link: 'text-primary',
      },
      // v2's buttonTextVariants: default 14 px (text-base), sm 13 px, lg 16 px; icon keeps 13 px.
      size: {
        default: 'text-base',
        sm: 'text-sm',
        lg: 'text-lg',
        icon: 'text-sm',
      },
      hovered: { true: '', false: '' },
      pressed: { true: '', false: '' },
    },
    compoundVariants: [
      // v2: outline-destructive fills red on hover (web) or press, so its label turns the destructive foreground.
      { variant: 'outline-destructive', hovered: true, class: 'text-destructive-foreground' },
      { variant: 'outline-destructive', pressed: true, class: 'text-destructive-foreground' },
    ],
    defaultVariants: {
      variant: 'default',
      size: 'default',
      hovered: false,
      pressed: false,
    },
  }
);

type ButtonProps = PressableProps & VariantProps<typeof buttonVariants> & {
  asChild?: boolean;
};

const Button = React.forwardRef<React.ComponentRef<typeof Pressable>, ButtonProps>(
  function Button({ className, variant, size, asChild = false, disabled, onHoverIn, onHoverOut, onPressIn, onPressOut, ...props }, ref) {
    const Component = asChild ? Slot : Pressable;
    // Only outline-destructive sets hover/press state. Always clear it so variant changes cannot leave stale state.
    const tracksState = variant === 'outline-destructive';
    const [hovered, setHovered] = React.useState(false);
    const [pressed, setPressed] = React.useState(false);

    return (
      <TextClassContext.Provider
        value={buttonTextVariants({ variant, size, hovered: tracksState && hovered && !disabled, pressed: tracksState && pressed && !disabled })}
      >
        <Component
          ref={ref}
          role="button"
          disabled={disabled}
          className={cn(
            buttonVariants({ variant, size }),
            disabled && 'opacity-50 web:pointer-events-none',
            className,
          )}
          {...props}
          onHoverIn={(event: HoverEvent) => { if (tracksState) setHovered(true); onHoverIn?.(event); }}
          onHoverOut={(event: HoverEvent) => { setHovered(false); onHoverOut?.(event); }}
          onPressIn={(event: GestureResponderEvent) => { if (tracksState) setPressed(true); onPressIn?.(event); }}
          onPressOut={(event: GestureResponderEvent) => { setPressed(false); onPressOut?.(event); }}
        />
      </TextClassContext.Provider>
    );
  }
);

Button.displayName = 'Button';

export { Button, buttonVariants, buttonTextVariants };
export type { ButtonProps };
