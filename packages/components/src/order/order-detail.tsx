import type { ReactNode } from 'react';
import { ScrollView, Text, View, type ViewProps } from 'react-native';

import { Image } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { useIsPhone } from '../lib/use-is-phone';

import { OrderDetailActions, type OrderDetailActionsProps } from './order-detail-actions';
import { OrderStatusBadge, type OrderStatus } from './order-status-badge';


export interface OrderDetailLineItem {
  name: string;
  quantity: number;
  total: string;
  /** The line's SKU, in a chip under the name. */
  sku?: string;
  /** The chosen option values, e.g. a variation's 'Large' and 'Red', after the SKU chip in the line's sub-line. */
  options?: readonly string[];
  /** Formatted unit price, drawn muted in the Price column; on a phone (window under 768 x 480) in the line's sub-line instead. */
  unitPrice?: string;
  /** Formatted original unit price before the line's discount, drawn struck through and muted beside `unitPrice`: above it in the
   * Price column, or after it in a phone's sub-line as "<unitPrice> · <struck>". Drawn only with a `unitPrice` and when the two
   * strings differ; pass it only for a discounted line. The component compares strings and never computes it. */
  originalUnitPrice?: string;
  /** The product image, in a 28 px muted thumbnail box beside the name. */
  imageUrl?: string;
}

export interface OrderDetailFeeLine {
  name: string;
  amount: string;
  taxable?: boolean;
}

/** One tax rate's share, drawn indented under the Tax row (v2: "US 10%  $9.20"). */
export interface OrderDetailTaxLine {
  label: string;
  amount: string;
}

export interface OrderDetailReleasedPayment {
  id: string;
  amount: string;
  reference?: string;
  name: string;
  time: string;
  reason: string;
}

/** One part of the meta line: plain text, or text drawn in the foreground colour (v2's store name). */
export type OrderDetailMetaPart = string | { text: string; emphasis?: boolean };

export interface OrderDetailProps extends Omit<ViewProps, 'children'>, Omit<OrderDetailActionsProps, 'orderNumber'> {
  orderNumber: string;
  /** Default true. Pass false when the host titles the order itself, as RecordTabs' `title`, so the number is not drawn
   * twice; the head then holds only the status. `orderNumber` still names the order in the actions row's delete confirmation. */
  showOrderNumber?: boolean;
  status: OrderStatus;
  lineItems: OrderDetailLineItem[];
  feeLines?: OrderDetailFeeLine[];
  subtotal: string;
  /** Formatted tax amount. Omit to hide the row for an order that carries no tax. */
  tax?: string;
  total: string;
  /** The line under the header, v2's "when · store · cashier"; empty parts are dropped; an { emphasis: true } part draws in the foreground colour. */
  meta?: ReadonlyArray<OrderDetailMetaPart>;
  /** Drawn at the end of the meta line, e.g. v2's POS source badge. Absent: the line is as before. */
  metaAccessory?: ReactNode;
  /** Formatted discount, shown as given (pass the negative, e.g. "-$2.00"). Omit to hide the row. */
  discount?: string;
  /** Coupon codes, already joined (v2 joins with ", "), in a chip beside "Discount". */
  couponCodes?: string;
  /** Formatted shipping total. Omit to hide the row. */
  shipping?: string;
  /** Shipping method title, shown beside "Shipping" as "· <title>". */
  shippingMethod?: string;
  /** Formatted fees total. Omit to hide the row. */
  fees?: string;
  /** Formatted rows from refundPartsOf, shown below Total. */
  refundParts?: { label: string; amount: string }[];
  /** Per-rate tax breakdown, indented under the Tax row. */
  taxLines?: OrderDetailTaxLine[];
  /** Staff-only tax exemption reason, drawn under the Tax row. Never pass it to a customer-facing view.
   * Hosts set `notSent` from `taxExemptReasonDelivery(order) === 'not_sent'` in `@tallyui/pos`. */
  taxExemptReason?: { text: string; certificateId?: string; notSent?: boolean };
  customerSlot?: ReactNode;
  paymentSlot?: ReactNode;
  /** Staff-only: pass it only to a manager, never to a customer-facing view.
   * All strings are formatted by the host. */
  releasedPayments?: OrderDetailReleasedPayment[];
  footerSlot?: ReactNode;
  className?: string;
}

export function OrderDetail({
  orderNumber,
  showOrderNumber = true,
  status,
  lineItems,
  feeLines,
  subtotal,
  tax,
  total,
  meta,
  metaAccessory,
  discount,
  couponCodes,
  shipping,
  shippingMethod,
  fees,
  refundParts,
  taxLines,
  taxExemptReason,
  customerSlot,
  paymentSlot,
  releasedPayments,
  footerSlot,
  onReopen,
  onSync,
  onReceipt,
  onRefund,
  onDelete,
  onClose,
  actions,
  reopenDisabled,
  syncDisabled,
  className,
  ...viewProps
}: OrderDetailProps) {
  const t = useT();
  const showPrice = lineItems.some(item => item.unitPrice);
  // v2's useIsPhone: under 768 wide or 480 tall (the layout viewport on web, so an on-screen keyboard does not flip it).
  const phone = useIsPhone();
  const parts = meta?.filter(part => typeof part === 'string' ? part : part.text);
  const separator = t('common.detail_separator');
  // As in WCPOS v2, the 14 px medium store name shares the 13 px meta line's baseline. The badge can wrap after the separator.
  const metaLine = parts?.length ? (
    <Text testID="order-detail-meta" className="min-w-0 text-sm text-muted-foreground">
      {parts.map((part, index) => [index ? separator : '', typeof part === 'string' ? part : part.emphasis
        ? <Text key={index} testID="order-detail-meta-emphasis" className="text-base font-medium text-foreground">{part.text}</Text> : part.text])}
      {/* v2 view.tsx:63: a trailing separator leads into the accessory. */}
      {draws(metaAccessory) ? separator : null}
    </Text>
  ) : null;
  const scroll = (
    <ScrollView className={cn('flex-1', className)} {...viewProps}>
      <View className="gap-4 p-4">
        {/* As in WCPOS v2, the status sits alone on its own line at the left. */}
        <View testID="order-detail-head" className="gap-2">
          {showOrderNumber ? <Text className="text-lg font-bold text-foreground">{orderNumber}</Text> : null}
          <OrderStatusBadge testID="order-detail-status" status={status} />
        </View>
        {draws(metaAccessory) ? (
          <View testID="order-detail-meta-row" className="flex-row flex-wrap items-center">{metaLine}{metaAccessory}</View>
        ) : metaLine}

        {draws(customerSlot) ? <View>{customerSlot}</View> : null}

        <View testID="order-detail-items" className="-mx-4 border-t border-border px-4 pt-3">
          <Text className="text-base font-semibold text-foreground">{t('order_detail.items')}</Text>
          {lineItems.length === 0 && !feeLines?.length ? (
            <View testID="order-detail-no-lines" className="flex-row flex-wrap items-center gap-2 py-2">
              <Text className="text-base text-muted-foreground">{t('order_detail.no_line_items')}</Text>
            </View>
          ) : (
            <View testID="order-detail-items-head" role="row" className="-mx-4 mt-2 flex-row border-b border-border px-4 pb-2">
              <View role="columnheader" className="w-10">
                <Text className="text-xs font-medium uppercase tracking-wide text-muted-foreground" numberOfLines={1}>{t('order_detail.col_qty')}</Text>
              </View>
              <View role="columnheader" className="min-w-0 flex-1 px-2">
                <Text className="text-xs font-medium uppercase tracking-wide text-muted-foreground" numberOfLines={1}>{t('order_detail.col_item')}</Text>
              </View>
              {showPrice && !phone ? (
                <View role="columnheader" className="w-20 items-end">
                  <Text className="text-xs font-medium uppercase tracking-wide text-muted-foreground" numberOfLines={1}>{t('order_detail.col_price')}</Text>
                </View>
              ) : null}
              <View role="columnheader" className="w-20 items-end">
                <Text className="text-xs font-medium uppercase tracking-wide text-muted-foreground" numberOfLines={1}>{t('order_detail.col_total')}</Text>
              </View>
            </View>
          )}
          {lineItems.map((item, i) => {
            const options = item.options?.filter(value => value !== '');
            const original = item.unitPrice && item.originalUnitPrice && item.originalUnitPrice !== item.unitPrice ? item.originalUnitPrice : undefined;
            const struck = original ? (
              <Text testID={`order-detail-line-original-price-${i}`} className="text-xs tabular-nums text-muted-foreground/70 line-through">{original}</Text>
            ) : null;
            return (
            <View key={i} testID={`order-detail-line-${i}`}
              className={cn('flex-row items-center py-2.5', (i < lineItems.length - 1 || feeLines?.length) && 'border-b border-border/60')}>
              <View className="w-10">
                <Text className="text-sm text-foreground">{item.quantity}</Text>
              </View>
              <View className="min-w-0 flex-1 flex-row items-center gap-2 px-2">
                <View testID={`order-detail-line-thumb-${i}`} className="h-7 w-7 overflow-hidden rounded bg-muted">
                  {item.imageUrl ? (
                    <Image.Root testID={`order-detail-line-image-${i}`} source={{ uri: item.imageUrl }} alt="" contentFit="cover"
                      style={{ width: 28, height: 28 }} />
                  ) : null}
                </View>
                <View className="min-w-0 flex-1 items-start gap-1">
                  <Text className="text-base font-medium text-foreground" numberOfLines={2}>{item.name}</Text>
                  {item.sku || options?.length || (phone && item.unitPrice) ? (
                    <View testID={`order-detail-line-sub-${i}`} className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
                      {item.sku ? (
                        <View testID={`order-detail-line-sku-${i}`} className="rounded bg-primary/10 px-1.5 py-0.5">
                          <Text className="text-xs font-medium text-primary">{item.sku}</Text>
                        </View>
                      ) : null}
                      {options?.map((value, n) => (
                        <Text key={n} testID={`order-detail-line-option-${i}-${n}`} className="text-xs font-medium text-foreground/80">{value}</Text>
                      ))}
                      {phone && item.unitPrice ? (
                        <Text testID={`order-detail-line-price-${i}`} className="text-xs tabular-nums text-muted-foreground">
                          {item.unitPrice}{struck ? ' · ' : null}{struck}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </View>
              {showPrice && !phone ? (
                <View className="w-20 items-end">
                  {struck}
                  {item.unitPrice ? (
                    <Text testID={`order-detail-line-price-${i}`} className="text-sm text-muted-foreground">{item.unitPrice}</Text>
                  ) : null}
                </View>
              ) : null}
              <View className="w-20 items-end">
                <Text testID={`order-detail-line-total-${i}`} className="text-base font-bold text-foreground">{item.total}</Text>
              </View>
            </View>
            );
          })}
          {feeLines?.map((fee, i) => (
            <View key={i} testID={`order-detail-fee-line-${i}`}
              className={cn('flex-row items-center py-2.5', i < feeLines.length - 1 && 'border-b border-border/60')}>
              <View className="w-10" />
              <View className="min-w-0 flex-1 flex-row items-center gap-2 px-2">
                <View aria-hidden className="h-7 w-7 items-center justify-center rounded bg-primary/10">
                  <Text className="text-base font-semibold text-primary">+</Text>
                </View>
                <View className="min-w-0 flex-1 items-start gap-1">
                  <Text className="text-base font-medium text-foreground">{fee.name || t('order_detail.fees')}</Text>
                  <Text className="text-xs text-muted-foreground">
                    {t('order_detail.fees')}{fee.taxable ? separator + t('order_detail.taxable') : null}
                  </Text>
                </View>
              </View>
              {showPrice && !phone ? <View className="w-20 items-end" /> : null}
              <View className="w-20 items-end">
                <Text className="text-base font-bold text-foreground">{fee.amount}</Text>
              </View>
            </View>
          ))}
        </View>

        <View testID="order-detail-totals" className="-mx-4 gap-2 border-t border-border px-4 pt-3">
          <Text className="text-base font-semibold text-foreground">{t('order_detail.totals')}</Text>
          <View className="flex-row items-center justify-between">
            <Text className="text-base text-muted-foreground">{t('common.subtotal')}</Text>
            <Text className="text-base tabular-nums text-foreground">{subtotal}</Text>
          </View>
          {/* As in v2 MoneyList, gap-2 and min-w-0 flex-1 let a long coupon or method shrink the label side, never the amount. */}
          {discount ? (
            <View testID="order-detail-discount" className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <Text className="shrink text-base text-muted-foreground">{t('common.discount')}</Text>
                {couponCodes ? (
                  <View className="shrink rounded bg-primary/10 px-1.5 py-0.5">
                    <Text className="text-xs font-medium text-primary">{couponCodes}</Text>
                  </View>
                ) : null}
              </View>
              <Text className="text-base tabular-nums text-foreground">{discount}</Text>
            </View>
          ) : null}
          {shipping ? (
            <View testID="order-detail-shipping" className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <Text className="shrink text-base text-muted-foreground">{t('common.shipping')}</Text>
                {shippingMethod ? <Text className="shrink text-xs text-muted-foreground">· {shippingMethod}</Text> : null}
              </View>
              <Text className="text-base tabular-nums text-foreground">{shipping}</Text>
            </View>
          ) : null}
          {fees ? (
            <View testID="order-detail-fees" className="flex-row items-center justify-between">
              <Text className="text-base text-muted-foreground">{t('order_detail.fees')}</Text>
              <Text className="text-base tabular-nums text-foreground">{fees}</Text>
            </View>
          ) : null}
          {tax !== undefined ? (
            <View testID="order-detail-tax" className="flex-row items-center justify-between">
              <Text className="text-base text-muted-foreground">{t('common.tax')}</Text>
              <Text className="text-base tabular-nums text-foreground">{tax}</Text>
            </View>
          ) : null}
          {taxLines?.map((line, i) => (
            <View key={i} testID={`order-detail-tax-line-${i}`} className="flex-row items-center justify-between pl-3">
              <Text className="text-xs text-muted-foreground">{line.label}</Text>
              <Text className="text-xs text-muted-foreground">{line.amount}</Text>
            </View>
          ))}
          {taxExemptReason ? <View testID="order-detail-tax-exempt-reason" className="pl-3">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs text-muted-foreground">{t('order_detail.exemption_reason')}</Text>
              <Text className="shrink text-xs text-muted-foreground">{taxExemptReason.text}</Text>
            </View>
            {taxExemptReason.certificateId ? <View className="flex-row items-center justify-between">
              <Text className="text-xs text-muted-foreground">{t('order_detail.certificate')}</Text>
              <Text className="shrink text-xs text-muted-foreground">{taxExemptReason.certificateId}</Text>
            </View> : null}
            {taxExemptReason.notSent ? <Text className="text-xs text-muted-foreground">{t('order_detail.not_sent')}</Text> : null}
          </View> : null}
          <View testID="order-detail-total" className="flex-row items-center justify-between border-t border-border pt-2">
            <Text className="text-base font-semibold text-foreground">{t('common.total')}</Text>
            <Text className="text-base font-semibold tabular-nums text-foreground">{total}</Text>
          </View>
          {refundParts?.length ? <View testID="order-detail-refund-parts" className="gap-2">
            {refundParts.map((part, index) => <View key={index} className="flex-row items-center justify-between">
              <Text className="text-base text-muted-foreground">{part.label}</Text>
              <Text className="text-base tabular-nums text-foreground">{part.amount}</Text>
            </View>)}
          </View> : null}
        </View>

        {draws(paymentSlot) ? <View className="-mx-4 border-t border-border px-4 pt-3">{paymentSlot}</View> : null}
        {releasedPayments?.length ? <View testID="order-detail-released" className="-mx-4 border-t border-border px-4 pt-3">
          <Text className="text-base font-semibold text-foreground">{t('order_detail.released_title')}</Text>
          {releasedPayments.map(({ id, amount, reference, name, time, reason }) => (
            <View key={id} testID={`order-detail-released-${id}`}>
              <Text className="text-sm text-foreground">{t('order_detail.released_line', { amount, name, time, reason })}</Text>
              {reference?.trim() ? (
                <Text testID={`order-detail-released-reference-${id}`} className="text-sm text-muted-foreground">
                  {t('order_detail.released_reference', { reference })}
                </Text>
              ) : (
                <Text testID={`order-detail-released-no-reference-${id}`} className="text-sm text-foreground">
                  {t('order_detail.released_no_reference')}
                </Text>
              )}
            </View>
          ))}
        </View> : null}
        {draws(footerSlot) ? <View className="-mx-4 border-t border-border px-4 pt-3">{footerSlot}</View> : null}
      </View>
    </ScrollView>
  );
  // Keep one root so changing actions never remounts the scroll or its slots (#1640).
  return (
    <View className="flex-1">
      {scroll}
      <OrderDetailActions orderNumber={orderNumber} onReopen={onReopen} onSync={onSync} onReceipt={onReceipt}
        onRefund={onRefund} onDelete={onDelete} onClose={onClose} actions={actions}
        reopenDisabled={reopenDisabled} syncDisabled={syncDisabled} />
    </View>
  );
}
