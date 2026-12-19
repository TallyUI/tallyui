import { useRef, type JSX } from 'react';
import { ScrollView, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import type { OpenSale } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { GuestGlyph } from '../customer/customer-dropdown';
import { useT } from '../i18n';
import { MinTargetBand } from '../scale/min-target';
import { Avatar, avatarInitials, IconButton, ListRow, StatusBadge, Text, XIcon } from '../ui';
import { AGE_TICK_MS, STALE_AFTER_MS, saleName, saleStatus, useNowMs } from './open-sale-text';

const COUNT_FROM = 3; // v2's cart contents lead with the count from three entries.

/** Pass the same `sales` as OpenSaleTabs: `openSales(sale.order, useParkedSales(drafts).parked)`. */
export interface OpenSalesListProps {
  sales: OpenSale[];
  currency: string;
  /** Called with a row's sale id when a sale other than the current one is pressed, before `onClose`; call `sale.switchSale(id)`. */
  onSelect: (id: string) => void;
  /** Called by the close button and after any row is pressed (the current sale's row calls only this). */
  onClose: () => void;
  /** How long a sale may stay open before its age turns the warning colour, in ms. Default one hour (v2 STALE_AFTER_MS). */
  ageWarningAfterMs?: number;
  /** Merged onto the root after its own classes; a host places the list over its cart, e.g. `absolute inset-0`. */
  className?: string;
  /** Test id of the root, default `open-sales-list`. Children derive from it
   * (`${testID}-close`, `-title`, `-row-<id>`, `-name-<id>`, `-items-<id>`, `-amount-<id>`, `-age-<id>`,
   * `-chip-<id>`); without it they keep the `open-sales-` prefix. */
  testID?: string;
}

function itemLine({ lines, itemCount, firstItem }: OpenSale, t: ReturnType<typeof useT>): string {
  if (lines === undefined) {
    if (itemCount === 0) return t('open_sales.cart_empty');
    return itemCount === 1 && firstItem ? firstItem : t('pos_cart.items_count', { count: itemCount });
  }
  if (lines.length === 0) return t('open_sales.cart_empty');
  const parts = lines.map(({ name, quantity }) => quantity !== 1 ? t('open_sales.line_quantity', { name, quantity }) : name);
  const joined = parts.join(t('open_sales.item_separator'));
  return parts.length >= COUNT_FROM ? t('pos_cart.items_count', { count: parts.length }) + t('common.detail_separator') + joined : joined;
}

function ageText(delta: number, t: ReturnType<typeof useT>): string {
  if (delta < 60_000) {
    const n = Math.round(delta / 1000);
    return n < 5 ? t('open_sales.age_just_now') : t('open_sales.age_seconds', { n });
  }
  if (delta < 3_600_000) return t('open_sales.age_minutes', { n: Math.round(delta / 60_000) });
  return t('open_sales.age_hours', { n: Math.round(delta / 3_600_000) });
}

export function OpenSalesList({
  sales, currency, onSelect, onClose, ageWarningAfterMs = STALE_AFTER_MS, className, testID,
}: OpenSalesListProps): JSX.Element {
  const t = useT();
  const formatMoney = useFormatMoney();
  const now = useNowMs(AGE_TICK_MS);
  const focused = useRef(false);
  const root = testID ?? 'open-sales-list';
  const prefix = testID ?? 'open-sales';

  return (
    <View testID={root} className={cn('flex-1 bg-card', className)}>
      <View className="h-11 flex-row items-center justify-between border-b border-border px-2">
        <Text testID={`${prefix}-title`} role="heading">{t('open_sales.title')}</Text>
        <IconButton variant="ghost" size="sm" testID={`${prefix}-close`} accessibilityLabel={t('common.close')} onPress={onClose}>
          <XIcon size={16} />
          <MinTargetBand square />
        </IconButton>
      </View>
      <ScrollView className="flex-1">
        {sales.map((sale) => {
          const { id } = sale;
          const name = saleName(sale);
          const opened = Date.parse(sale.openedAt ?? '');
          const stale = now - opened >= ageWarningAfterMs;
          const status = saleStatus(sale, t, formatMoney, currency);
          return (
            <ListRow key={id} testID={`${prefix}-row-${id}`} size="sm" selected={sale.current}
              ref={(node: { focus?: (options: { preventScroll: boolean }) => void } | null) => {
                if (node && sale.current && !focused.current) {
                  focused.current = true;
                  node?.focus?.({ preventScroll: true });
                }
              }}
              onPress={() => {
                if (!sale.current) onSelect(id);
                onClose();
              }}
              leading={name ? <Avatar tone="primary" size="md" className="shrink-0" fallback={avatarInitials(name)} aria-hidden /> : <GuestGlyph size="md" />}
              trailing={
                <View className="items-end gap-0.5">
                  <Text testID={`${prefix}-amount-${id}`} className="font-semibold tabular-nums">{formatMoney({ amount: sale.totalMinor, currency })}</Text>
                  <View className="flex-row items-center gap-2">
                    {!Number.isNaN(opened) && (
                      <Text testID={`${prefix}-age-${id}`} className={stale ? 'text-xs font-semibold text-warning-text' : 'text-xs text-muted-foreground'}>
                        {ageText(Math.max(0, now - opened), t)}
                      </Text>
                    )}
                    {status && <StatusBadge testID={`${prefix}-chip-${id}`} size="caption" label={status.label} variant={status.tone} />}
                  </View>
                </View>
              }>
              <Text testID={`${prefix}-name-${id}`} numberOfLines={1} className="font-semibold">{name ?? t('common.guest')}</Text>
              <Text testID={`${prefix}-items-${id}`} numberOfLines={1} className="text-xs text-muted-foreground">{itemLine(sale, t)}</Text>
            </ListRow>
          );
        })}
      </ScrollView>
    </View>
  );
}
