import type { ReactNode } from 'react';
import { useFormatMoney, type Money } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { Text, HStack, VStack, type VStackProps } from '../ui';
import { useT } from '../i18n';

export interface CartTotalProps extends Omit<VStackProps, 'children'> {
  subtotal: Money;
  taxLines?: Array<{ label: string; amount: Money }>;
  discount?: Money;
  /** The fee lines' sum in the display tax mode; a "Fees" row shows when it is not 0, as WCPOS v2. */
  fees?: Money;
  /** The shipping lines' sum in the display tax mode; a "Shipping" row shows when it is not 0, as WCPOS v2. */
  shipping?: Money;
  total: Money;
  /** The display tax mode: true tags each tax row "Including tax" (the tax is already in the subtotal), false "Excluding tax", as WCPOS v2; absent draws no tag. */
  taxInclusive?: boolean;
  locale?: string;
  className?: string;
  /** Rows rendered directly under Subtotal, e.g. a platform's coupon chips. */
  afterSubtotal?: ReactNode;
  /** Draws the Total row. Pass `false` when the total shows elsewhere, e.g. v2's Checkout button. Default `true`. */
  showTotal?: boolean;
}

/**
 * Displays a cart summary: subtotal, optional discount, fees and shipping, optional tax, and an optional Total row, in the
 * receipt's order.
 *
 * ```tsx
 * <CartTotal subtotal={subtotal} discount={discount} taxLines={taxLines} total={total} />
 * ```
 */
export function CartTotal({
  subtotal,
  taxLines,
  discount,
  fees,
  shipping,
  total,
  taxInclusive,
  locale,
  className,
  afterSubtotal,
  showTotal = true,
  ...props
}: CartTotalProps) {
  const formatMoney = useFormatMoney();
  const t = useT();
  return (
    <VStack space="none" className={cn('gap-1.5 px-3 py-3', className)} {...props}>
      <Row label={t('common.subtotal')} amount={formatMoney(subtotal, locale) ?? '—'} />

      {afterSubtotal}

      {discount && discount.amount > 0 && (
        <Row label={t('common.discount')} amount={`−${formatMoney(discount, locale) ?? '—'}`} />
      )}

      {fees && fees.amount !== 0 && (
        <Row testID="cart-total-fees" label={t('pos_cart.fees')} amount={formatMoney(fees, locale) ?? '—'} />
      )}

      {shipping && shipping.amount !== 0 && (
        <Row testID="cart-total-shipping" label={t('common.shipping')} amount={formatMoney(shipping, locale) ?? '—'} />
      )}

      {taxLines?.map((line, index) => (
        <Row
          key={index}
          testID={`cart-total-tax-${index}`}
          label={line.label}
          beside={taxInclusive === undefined ? undefined : taxInclusive ? t('common.including_tax') : t('common.excluding_tax')}
          amount={formatMoney(line.amount, locale) ?? '—'}
        />
      ))}

      {showTotal && <HStack space="none" className="mt-1.5 justify-between border-t border-border pt-2">
        <Text className="font-semibold">{t('common.total')}</Text>
        <Text className="font-semibold">{formatMoney(total, locale) ?? '—'}</Text>
      </HStack>}
    </VStack>
  );
}

/** One muted label with its amount, as every CartTotal row but Total draws it; `beside` sits next to the label at the help size. */
function Row({ label, amount, testID, beside }: { label: string; amount: string; testID?: string; beside?: string }) {
  const text = <Text className="text-sm text-muted-foreground">{label}</Text>;
  return (
    <HStack testID={testID} space="none" className="justify-between">
      {beside ? (
        <HStack space="none" className="items-baseline gap-1.5">
          {text}
          <Text className="text-xs text-muted-foreground">{beside}</Text>
        </HStack>
      ) : text}
      <Text className="text-sm">{amount}</Text>
    </HStack>
  );
}
