import { useContext, type ReactNode } from 'react';
import { Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';

import { draws } from '../lib/draws';
import { SettingsFlatContext } from './flat-context';

export interface SettingsRowProps extends Omit<ViewProps, 'children'> {
  label: string;
  /** A short mark hung under the label without moving the row, e.g. "Saved". For a row without a `description`, which it would cover. */
  labelMark?: ReactNode;
  description?: string;
  action?: ReactNode;
  className?: string;
  /** Classes merged after the default label text classes. */
  labelClassName?: string;
  /** Classes merged after the label column's defaults (`flex-1 gap-0.5`), e.g. a fixed width for a form-style row. */
  labelColumnClassName?: string;
  /** Classes for the View that holds `action` (none by default), e.g. `lg:flex-1` so the action spans the rest of the row. */
  actionClassName?: string;
  /** Classes merged after the default description text classes. */
  descriptionClassName?: string;
}

export function SettingsRow({ label, labelMark, description, action, className, labelClassName, labelColumnClassName, actionClassName, descriptionClassName, ...viewProps }: SettingsRowProps) {
  const flat = useContext(SettingsFlatContext);
  const hasMark = draws(labelMark);
  // v2's PropertyRow uses min-h-ctl py-1 for a 44 px line, 52 px with a 44 px field.
  return (
    <View className={cn('flex-row items-center gap-3', flat ? 'min-h-11 py-1' : 'py-3 px-4', className)} {...viewProps}>
      <View className={cn('flex-1', !hasMark && 'gap-0.5', labelColumnClassName)}>
        <Text className={cn('text-sm font-medium text-foreground', labelClassName)}>{label}</Text>
        {hasMark ? (
          <View className="h-0 self-start overflow-visible" pointerEvents="none">
            <View className="absolute left-0 top-0">{labelMark}</View>
          </View>
        ) : null}
        {description ? <Text className={cn('text-xs text-muted-foreground', descriptionClassName)}>{description}</Text> : null}
      </View>
      {draws(action) ? <View className={actionClassName}>{action}</View> : null}
    </View>
  );
}
