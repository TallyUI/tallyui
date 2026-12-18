import * as React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Toast as ToastPrimitive } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { cva, type VariantProps } from 'class-variance-authority';

const toastVariants = cva(
  'group pointer-events-auto relative flex w-full flex-row items-center justify-between gap-4 overflow-hidden rounded-md border p-6 pr-8 shadow-lg',
  {
    variants: {
      variant: {
        default: 'border-border bg-background text-foreground',
        destructive: 'border-destructive bg-destructive text-destructive-foreground',
        success: 'border-success bg-success text-success-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

// react-native-web paints Text black unless a class sets its colour because the View's colour does not reach it.
const toastInk = {
  default: 'text-foreground',
  destructive: 'text-destructive-foreground',
  success: 'text-success-foreground',
};
const ToastInkContext = React.createContext(toastInk.default);

type ToastProps = React.ComponentPropsWithoutRef<typeof View> & VariantProps<typeof toastVariants>;

function Toast({ className, variant, ...props }: ToastProps) {
  return (
    <ToastInkContext.Provider value={toastInk[variant ?? 'default']}>
      <View className={cn(toastVariants({ variant }), className)} {...props} />
    </ToastInkContext.Provider>
  );
}

function ToastTitle({ className, ...props }: React.ComponentPropsWithoutRef<typeof Text>) {
  const ink = React.useContext(ToastInkContext);
  return <Text className={cn('text-sm font-semibold', ink, className)} {...props} />;
}

function ToastDescription({ className, ...props }: React.ComponentPropsWithoutRef<typeof Text>) {
  const ink = React.useContext(ToastInkContext);
  // Use full ink because opacity-90 put the destructive description below AA 4.5:1.
  return <Text className={cn('text-sm', ink, className)} {...props} />;
}

function ToastClose({
  className,
  iconClassName,
  ...props
}: React.ComponentPropsWithoutRef<typeof Pressable> & { iconClassName?: string }) {
  const ink = React.useContext(ToastInkContext);
  return (
    <Pressable
      className={cn(
        'absolute right-2 top-2 rounded-md p-1 web:can-hover:opacity-0 web:transition-opacity web:hover:opacity-100 web:focus:opacity-100 web:group-hover:opacity-100',
        className,
      )}
      {...props}
    >
      <Text className={cn('text-sm', ink, iconClassName)}>✕</Text>
    </Pressable>
  );
}

export { Toast, ToastTitle, ToastDescription, ToastClose, toastVariants };
export type { ToastProps };
