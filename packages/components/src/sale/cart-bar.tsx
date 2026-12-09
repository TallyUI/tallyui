import { Pressable, Text } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { buildReceiptData } from '@tallyui/pos';
import type { useSale } from '@tallyui/pos';
import { useT } from '../i18n';

/** Phone mode's cart summary (medusapos ADR 0009): the whole bar is one button; the total is the cart's own Total row. */
export function CartBar({ sale, onOpen }: { sale: ReturnType<typeof useSale>; onOpen: () => void }) {
  const formatMoney = useFormatMoney();
  const t = useT();
  const { order } = sale;
  const count = order.lineItems.reduce((sum, line) => sum + line.quantity, 0);
  const total = formatMoney({ amount: buildReceiptData(order, { storeName: '' }).totals.totalMinor, currency: order.currency });
  const items = t('pos_cart.items_count', { count });
  return <Pressable accessibilityRole="button" accessibilityLabel={count ? t('pos_cart.open_cart', { items, total }) : t('pos_cart.cart_is_empty')}
    disabled={!count} onPress={onOpen}
    className={`min-h-14 mx-3 mb-3 flex-row items-center justify-between rounded-md bg-primary px-4 py-3 ${count ? '' : 'opacity-50'}`}>
    <Text className="font-bold text-primary-foreground">{count ? t('pos_cart.cart_items', { items }) : t('pos_cart.cart_is_empty')}</Text>
    {count ? <Text className="font-bold text-primary-foreground">{total} ›</Text> : null}
  </Pressable>;
}
