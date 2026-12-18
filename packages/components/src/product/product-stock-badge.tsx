import { View } from 'react-native';

import { useProductStock } from '@tallyui/core';
import type { StockStatus } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useIntlLocale, useT } from '../i18n';
import { Text, HStack, type HStackProps } from '../ui';

export interface ProductStockBadgeProps extends Omit<HStackProps, 'children'> {
  /** The raw RxDB product document (connector-specific shape) */
  doc: any;
  /** Whether to show the quantity alongside the status */
  showQuantity?: boolean;
  /** Append when reconciled stock was last confirmed, if the provider gives it (default true) */
  showAsOf?: boolean;
  /** Replaces the status word; the dot and colours still follow the status. The catalogue tile's out-of-stock mark passes "Sold out", as v2's tile words do. */
  label?: string;
  /** 'pill' (default) draws the status-tinted rounded badge; 'plain' draws only the dot and the word, as v2's Products table does. */
  variant?: 'pill' | 'plain';
  className?: string;
}

/** The catalogue keys of the stock-status words every stock display uses (catalogue rows, the badge, the variations popover). */
export const STOCK_STATUS_KEYS = {
  in_stock: 'common.in_stock',
  out_of_stock: 'common.out_of_stock',
  backorder: 'common.on_backorder',
  unknown: 'common.unknown',
} as const satisfies Record<StockStatus, string>;

const STATUS_STYLES: Record<StockStatus, { badge: string; dot: string; text: string }> = {
  in_stock: {
    badge: 'bg-success/15',
    dot: 'bg-success',
    text: 'text-foreground',
  },
  out_of_stock: {
    badge: 'bg-destructive/15',
    dot: 'bg-destructive',
    text: 'text-foreground',
  },
  backorder: {
    badge: 'bg-warning/15',
    dot: 'bg-warning',
    text: 'text-foreground',
  },
  unknown: {
    badge: 'bg-muted/15',
    dot: 'bg-muted',
    text: 'text-muted-foreground',
  },
};

/** Local HH:MM when `iso` is today, otherwise a short local date. */
function formatAsOf(iso: string, locale: string): string {
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

/**
 * Displays a visual stock status badge for a product.
 *
 * Shows a label (In Stock / Out of Stock / On Backorder) with a dot carrying the colour
 * with an optional quantity count. When the ConnectorProvider is given a
 * reconciled stock overlay, it shows that stock and when it was confirmed.
 *
 * ```tsx
 * <ProductStockBadge doc={productDocument} showQuantity />
 * ```
 */
export function ProductStockBadge({ doc, showQuantity = false, showAsOf = true, label, variant = 'pill', className, ...props }: ProductStockBadgeProps) {
  const t = useT();
  const locale = useIntlLocale();
  const { status, quantity, asOf } = useProductStock(doc);
  const word = label ?? t(STOCK_STATUS_KEYS[status] ?? STOCK_STATUS_KEYS.unknown);
  const styles = STATUS_STYLES[status] ?? STATUS_STYLES.unknown;

  return (
    <HStack
      space="none"
      className={cn('gap-1.5 self-start', variant === 'plain' ? 'items-center' : ['rounded-xl px-2 py-1', styles.badge], className)}
      {...props}
    >
      <View className={cn(variant === 'plain' ? 'h-2 w-2' : 'h-1.5 w-1.5', 'rounded-full', styles.dot)} />
      <Text className={cn(variant === 'plain' ? 'text-sm font-normal' : 'text-xs font-semibold', styles.text)}>
        {word}
        {status !== 'out_of_stock' && showQuantity && quantity != null ? ` (${quantity})` : ''}
        {asOf && showAsOf ? <Text className="text-xs font-normal text-muted-foreground">{`${t('common.detail_separator')}${t('pos_products.stock_as_of', { time: formatAsOf(asOf, locale) })}`}</Text> : null}
      </Text>
    </HStack>
  );
}
