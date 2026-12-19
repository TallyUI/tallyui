import { useState, type ReactNode } from 'react';
import { Pressable, Text, View, useWindowDimensions, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';
import { draws } from '../lib/draws';

export interface SettingsLayoutProps extends Omit<ViewProps, 'children'> {
  /** A function receives closeNav; call it from an item's onPress so a pick shows that section's content on a narrow screen. */
  navSlot: ReactNode | ((nav: { closeNav: () => void }) => ReactNode);
  contentSlot: ReactNode;
  headerSlot?: ReactNode;
  layout?: 'split' | 'stacked';
  breakpoint?: number;
  className?: string;
  /** Controls the stacked menu; absent means the layout keeps its own state. */
  navOpen?: boolean;
  onNavOpenChange?: (open: boolean) => void;
}

export function SettingsLayout({
  navSlot,
  contentSlot,
  headerSlot,
  layout: layoutProp,
  breakpoint = 768,
  className,
  navOpen,
  onNavOpenChange,
  ...viewProps
}: SettingsLayoutProps) {
  const { width } = useWindowDimensions();
  const layout = layoutProp ?? (width >= breakpoint ? 'split' : 'stacked');
  const [innerOpen, setInnerOpen] = useState(false);
  const showNav = navOpen ?? innerOpen;
  const setShowNav = (open: boolean) => {
    if (navOpen === undefined) setInnerOpen(open);
    onNavOpenChange?.(open);
  };
  const renderNav = (closeNav: () => void) => (typeof navSlot === 'function' ? navSlot({ closeNav }) : navSlot);

  return (
    <View className={cn('flex-1 bg-background', className)} {...viewProps}>
      {draws(headerSlot) ? <View className="border-b border-border">{headerSlot}</View> : null}

      {layout === 'split' ? (
        <View className="flex-1 flex-row">
          <View className="w-56 shrink-0 border-r border-border">{renderNav(() => {})}</View>
          <View className="flex-1">{contentSlot}</View>
        </View>
      ) : (
        <View className="flex-1">
          {showNav ? (
            <View className="flex-1">
              {renderNav(() => setShowNav(false))}
              <Pressable onPress={() => setShowNav(false)} className="border-t border-border p-3">
                <Text className="text-center text-sm font-medium text-primary">Done</Text>
              </Pressable>
            </View>
          ) : (
            <View className="flex-1">
              <Pressable onPress={() => setShowNav(true)} className="border-b border-border px-4 py-2">
                <Text className="text-sm font-medium text-primary">Menu</Text>
              </Pressable>
              {contentSlot}
            </View>
          )}
        </View>
      )}
    </View>
  );
}
