import { Pressable, ScrollView, Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';
import { spacePressProps } from '../lib/space-press';
import { MinTargetBand, useMinTarget } from '../scale/min-target';
import { usePointer } from '../scale/use-pointer';
import { useT } from '../i18n';

export interface CategoryItem {
  id: string;
  name: string;
}

export interface CategoryNavProps extends Omit<ViewProps, 'children'> {
  categories: CategoryItem[];
  selectedId: string;
  onSelect: (id: string) => void;
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}

export function CategoryNav({
  categories,
  selectedId,
  onSelect,
  orientation = 'horizontal',
  className,
  ...viewProps
}: CategoryNavProps) {
  const t = useT();
  const isHorizontal = orientation === 'horizontal';
  // A horizontal ScrollView clips its content: under a coarse pointer the row is the band's height, so no band is cut.
  const band = useMinTarget();
  const coarse = usePointer() === 'coarse';

  const content = categories.map((cat) => {
    const active = cat.id === selectedId;
    const choose = () => onSelect(cat.id);
    return (
      <Pressable
        key={cat.id}
        testID={`category-nav-${cat.id}`}
        role="radio"
        aria-checked={active}
        onPress={choose}
        {...spacePressProps(choose)}
        className={cn(
          'rounded-md px-3 py-1.5',
          active ? 'bg-primary' : 'bg-muted',
        )}
      >
        <Text
          className={cn(
            'text-sm font-medium',
            active ? 'text-primary-foreground' : 'text-foreground',
          )}
        >
          {cat.name}
        </Text>
        {/* Stacked chips would take each other's touches, so only the horizontal row gets a band. */}
        {isHorizontal && <MinTargetBand />}
      </Pressable>
    );
  });

  if (isHorizontal) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="flex-row gap-2 px-3 py-2"
        contentContainerStyle={coarse ? { alignItems: 'center', minHeight: band } : undefined}
        className={className}
        role="radiogroup"
        accessibilityLabel={t('common.categories')}
        {...viewProps}
      >
        {content}
      </ScrollView>
    );
  }

  return (
    <View className={cn('gap-1 p-2', className)} role="radiogroup" accessibilityLabel={t('common.categories')} {...viewProps}>
      {content}
    </View>
  );
}
