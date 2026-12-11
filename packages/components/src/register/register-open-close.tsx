import type { ReactNode } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { draws } from '../lib/draws';

export interface RegisterOpenCloseProps extends Omit<ViewProps, 'children'> {
  isOpen: boolean;
  onOpen?: () => void;
  onClose?: () => void;
  expectedBalance?: number;
  cashCountSlot?: ReactNode;
  notesSlot?: ReactNode;
  className?: string;
}

export function RegisterOpenClose({
  isOpen,
  onOpen,
  onClose,
  expectedBalance,
  cashCountSlot,
  notesSlot,
  className,
  ...viewProps
}: RegisterOpenCloseProps) {
  const t = useT();
  return (
    <View className={cn('gap-4 p-4', className)} {...viewProps}>
      <Text className="text-lg font-bold text-foreground">
        {isOpen ? t('register_open_close.close') : t('register_open_close.open')}
      </Text>

      {isOpen && expectedBalance != null && (
        <View className="flex-row justify-between rounded-lg bg-muted px-3 py-2">
          <Text className="text-sm text-muted-foreground">{t('register_open_close.expected_balance')}</Text>
          <Text className="text-sm font-semibold text-foreground">{expectedBalance.toFixed(2)}</Text>
        </View>
      )}

      {draws(cashCountSlot) ? <View>{cashCountSlot}</View> : null}
      {draws(notesSlot) ? <View>{notesSlot}</View> : null}

      <Pressable
        onPress={isOpen ? onClose : onOpen}
        className="items-center rounded-lg bg-primary px-4 py-3"
      >
        <Text className="text-sm font-semibold text-primary-foreground">
          {isOpen ? t('register_open_close.close') : t('register_open_close.open')}
        </Text>
      </Pressable>
    </View>
  );
}
