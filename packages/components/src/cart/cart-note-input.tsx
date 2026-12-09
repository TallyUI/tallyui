import { useState } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { useT } from '../i18n';

import { cn } from '@tallyui/theme';

export interface CartNoteInputProps extends Omit<ViewProps, 'children'> {
  value: string;
  onChangeText: (text: string) => void;
  /**
   * The note's name, shown by the collapsed link, the input's placeholder and
   * its accessibility label. WooCommerce sends the note as `customer_note`, so
   * the customer sees it.
   */
  label?: string;
  placeholder?: string;
  className?: string;
}

export function CartNoteInput({
  value,
  onChangeText,
  label,
  placeholder = label,
  className,
  ...viewProps
}: CartNoteInputProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(value.length > 0);

  if (!expanded) {
    return (
      <Pressable
        onPress={() => setExpanded(true)}
        className={cn('flex-row items-center gap-1.5 px-3 py-2', className)}
        {...viewProps}
      >
        <Text className="text-xs text-primary">{`Add ${(label ?? t('common.customer_note')).toLowerCase()}`}</Text>
      </Pressable>
    );
  }

  return (
    <View className={cn('px-3 py-2', className)} {...viewProps}>
      <FontTextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder ?? t('common.customer_note')}
        accessibilityLabel={label ?? t('common.customer_note')}
        placeholderTextColorClassName="accent-muted-foreground"
        multiline
        className="min-h-[3rem] rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground"
      />
    </View>
  );
}
