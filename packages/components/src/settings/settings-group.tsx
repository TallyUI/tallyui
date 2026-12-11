import type { ReactNode } from 'react';
import { Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';

export interface SettingsGroupProps extends Omit<ViewProps, 'children'> {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  /** `card` (default) boxes the children in a bordered card. `flat` draws the title, description and children with no box and no side padding, for a host that frames sections itself, as v2's settings page does with one page card and dividers. */
  variant?: 'card' | 'flat';
}

export function SettingsGroup({ title, description, children, className, variant = 'card', ...viewProps }: SettingsGroupProps) {
  return (
    <View className={cn('gap-1', className)} {...viewProps}>
      <View className={variant === 'flat' ? 'gap-0.5 py-2' : 'px-4 py-2'}>
        <Text className="text-sm font-semibold text-foreground">{title}</Text>
        {description ? <Text className="text-xs text-muted-foreground">{description}</Text> : null}
      </View>
      {/* A group with nothing in it, such as Printers while loading, shows its header and no empty card, as v2's section does. */}
      {children != null && children !== false && (variant === 'flat'
        ? <View>{children}</View>
        : <View className="rounded-lg border border-border bg-card">{children}</View>)}
    </View>
  );
}
