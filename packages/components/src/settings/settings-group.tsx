import type { ReactNode } from 'react';
import { Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';

import { draws } from '../lib/draws';
import { SettingsFlatContext } from './flat-context';

export interface SettingsGroupProps extends Omit<ViewProps, 'children'> {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  /** Classes merged after the default title text classes. */
  titleClassName?: string;
  /** Classes merged after the default description text classes. */
  descriptionClassName?: string;
  /** A muted line under the description naming the section's current value, as v2's settings sections do. */
  status?: string;
  /** Classes merged after the default status text classes. */
  statusClassName?: string;
  /** `card` (default) boxes the children in a bordered card. `flat` draws no box: the header loses its side padding and `SettingsRow`s inside lose theirs, so title and rows line up as on v2's settings page. Other children, the dividers between sections and the page card are the host's. */
  variant?: 'card' | 'flat';
}

export function SettingsGroup({ title, description, children, className, titleClassName, descriptionClassName, status, statusClassName, variant = 'card', ...viewProps }: SettingsGroupProps) {
  return (
    <View className={cn('gap-1', className)} {...viewProps}>
      {/* v2's SectionHeading has no padding and uses the section rank (14 px) for a flat page's title. The card header keeps px-4 py-2. */}
      <View className={variant === 'flat' ? undefined : 'px-4 py-2'}>
        <Text role="heading" aria-level={2} className={cn(variant === 'flat' ? 'text-base' : 'text-sm', 'font-semibold text-foreground', titleClassName)}>{title}</Text>
        {description ? <Text className={cn('text-xs text-muted-foreground', descriptionClassName)}>{description}</Text> : null}
        {status ? <Text className={cn('mt-2 text-xs text-muted-foreground', statusClassName)}>{status}</Text> : null}
      </View>
      {/* A group with nothing in it, such as Printers while loading, shows its header and no empty card, as v2's section does.
          Children that draw nothing (an empty array or fragment) get no card either. */}
      {draws(children) && (variant === 'flat'
        ? <SettingsFlatContext.Provider value={true}><View>{children}</View></SettingsFlatContext.Provider>
        : <SettingsFlatContext.Provider value={false}>
            <View className="rounded-lg border border-border bg-card">{children}</View>
          </SettingsFlatContext.Provider>)}
    </View>
  );
}
