import * as React from 'react';
import { Pressable, type PressableProps } from 'react-native';
import { Slot } from '@tallyui/primitives';
import { TextClassContext } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { cva, type VariantProps } from 'class-variance-authority';

// WCPOS v2's default IconButton supplies the rounded-lg radius and ghost/outline hover wash.
const iconButtonVariants = cva(
  'inline-flex items-center justify-center rounded-lg web:transition-colors web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring',
  {
    variants: {
      variant: {
        // v2's primary, destructive and secondary use a tinted glyph with a 15% wash on hover and press, never a filled square. Its secondary is muted-foreground.
        default: 'web:hover:bg-primary/15 active:bg-primary/15',
        destructive: 'web:hover:bg-destructive/15 active:bg-destructive/15',
        outline: 'border border-input bg-card web:hover:bg-accent active:bg-accent',
        secondary: 'web:hover:bg-muted-foreground/15 active:bg-muted-foreground/15',
        ghost: 'web:hover:bg-accent active:bg-accent',
      },
      size: {
        sm: 'h-8 w-8',
        md: 'h-11 w-11',
        lg: 'h-12 w-12',
      },
    },
    defaultVariants: {
      variant: 'ghost',
      size: 'md',
    },
  }
);

type IconButtonProps = PressableProps & VariantProps<typeof iconButtonVariants> & {
  asChild?: boolean;
};

const glyphTints: Partial<Record<NonNullable<IconButtonProps['variant']>, string>> = { default: 'text-primary', destructive: 'text-bad', secondary: 'text-muted-foreground' };
const IconButton = React.forwardRef<React.ComponentRef<typeof Pressable>, IconButtonProps>(
  function IconButton({ className, variant, size, asChild = false, disabled, ...props }, ref) {
    const Component = asChild ? Slot : Pressable;
    const tint = variant && glyphTints[variant];

    const button = (
      <Component
        ref={ref}
        role="button"
        disabled={disabled}
        className={cn(
          iconButtonVariants({ variant, size }),
          disabled && 'opacity-50 web:pointer-events-none',
          className,
        )}
        {...props}
      />
    );
    return tint ? <TextClassContext.Provider value={tint}>{button}</TextClassContext.Provider> : button;
  }
);

IconButton.displayName = 'IconButton';

export { IconButton, iconButtonVariants };
export type { IconButtonProps };
