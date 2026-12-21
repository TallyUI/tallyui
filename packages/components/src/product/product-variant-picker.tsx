import { Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';
import { OptionChip } from './option-chip';

export interface VariantOption {
  name: string;
  values: string[];
  /** Values in this group that no variant takes with the other current picks; drawn dimmed, still pressable. */
  dimmed?: string[];
}

export interface ProductVariantPickerProps extends Omit<ViewProps, 'children'> {
  options: VariantOption[];
  selected?: Record<string, string>;
  onSelect?: (selection: Record<string, string>) => void;
  className?: string;
}

export function ProductVariantPicker({
  options,
  selected = {},
  onSelect,
  className,
  ...viewProps
}: ProductVariantPickerProps) {
  const handleSelect = (optionName: string, value: string) => {
    onSelect?.({ ...selected, [optionName]: value });
  };

  return (
    <View className={cn('gap-3', className)} {...viewProps}>
      {options.map((option) => (
        <View key={option.name} className="gap-1.5">
          <Text className="text-xs font-semibold text-muted-foreground">{option.name}</Text>
          <View className="flex-row flex-wrap gap-2">
            {option.values.map((value) => {
              const active = selected[option.name] === value;
              return (
                <OptionChip
                  key={value}
                  testID={`variant-option-${option.name}-${value}`}
                  label={value} on={active} dimmed={!!option.dimmed?.includes(value)}
                  onPress={() => handleSelect(option.name, value)}
                />
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}
