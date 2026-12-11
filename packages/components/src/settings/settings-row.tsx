import type { ReactNode } from 'react';
import { Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';

export interface SettingsRowProps extends Omit<ViewProps, 'children'> {
  label: string;
  description?: string;
  action?: ReactNode;
  className?: string;
  /** Classes merged after the default label text classes. */
  labelClassName?: string;
  /** Classes merged after the default description text classes. */
  descriptionClassName?: string;
}

export function SettingsRow({ label, description, action, className, labelClassName, descriptionClassName, ...viewProps }: SettingsRowProps) {
  return (
    <View className={cn('flex-row items-center gap-3 px-4 py-3', className)} {...viewProps}>
      <View className="flex-1 gap-0.5">
        <Text className={cn('text-sm font-medium text-foreground', labelClassName)}>{label}</Text>
        {description ? <Text className={cn('text-xs text-muted-foreground', descriptionClassName)}>{description}</Text> : null}
      </View>
      {action ? <View>{action}</View> : null}
    </View>
  );
}
