import { useState, type ReactNode } from 'react';
import { ScrollView, Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';
import { hasNode } from '../lib/has-node';

import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { Text as UIText } from '../ui/text';
import { OrderStatusBadge, type OrderStatus } from './order-status-badge';

export interface OrderDetailLineItem {
  name: string;
  quantity: number;
  total: string;
}

/** One tax rate's share, drawn indented under the Tax row (v2: "US 10%  $9.20"). */
export interface OrderDetailTaxLine {
  label: string;
  amount: string;
}

/** One part of the meta line: plain text, or text drawn in the foreground colour (v2's store name). */
export type OrderDetailMetaPart = string | { text: string; emphasis?: boolean };

export interface OrderDetailProps extends Omit<ViewProps, 'children'> {
  orderNumber: string;
  status: OrderStatus;
  lineItems: OrderDetailLineItem[];
  subtotal: string;
  tax: string;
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
  /** Per-rate tax breakdown, indented under the Tax row. */
  taxLines?: OrderDetailTaxLine[];
  /** Staff-only tax exemption reason, drawn under the Tax row. Never pass it to a customer-facing view.
   * Hosts set `notSent` from `taxExemptReasonDelivery(order) === 'not_sent'` in `@tallyui/pos`. */
  taxExemptReason?: { text: string; certificateId?: string; notSent?: boolean };
  customerSlot?: ReactNode;
  paymentSlot?: ReactNode;
  footerSlot?: ReactNode;
  /** Re-open the order; draws the Re-open button in the pinned actions row. */
  onReopen?: () => void;
  /** Sync the order with the server; draws the Sync button. */
  onSync?: () => void;
  /** Show the order's receipt; draws the Receipt button. */
  onReceipt?: () => void;
  /** Refund the order; draws Refund in the actions row's destructive group. */
  onRefund?: () => void;
  /** Delete the order; draws Delete, which asks for confirmation and calls this only on confirm. */
  onDelete?: () => void;
  /** Close the view; draws Close (outline) first in the actions row's right-hand group, as v2's dialog footer does. Absent: no Close. */
  onClose?: () => void;
  /** Host buttons drawn in the actions row's right-hand group after Receipt and before Re-open, e.g. a platform's Invoice. Passing it alone draws the row. A falsy value (`null`, `undefined`, `false`, `0`, `''`) or `true`: none, and the row is as before. */
  actions?: ReactNode;
  /** Disables Re-open, e.g. while it runs or while storage is degraded. Default `false`. */
  reopenDisabled?: boolean;
  /** Disables Sync, e.g. while it runs, offline, or for an order the server has not got yet. Default `false`. */
  syncDisabled?: boolean;
  className?: string;
}

export function OrderDetail({
  orderNumber,
  status,
  lineItems,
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
  taxLines,
  taxExemptReason,
  customerSlot,
  paymentSlot,
  footerSlot,
  onReopen,
  onSync,
  onReceipt,
  onRefund,
  onDelete,
  onClose,
  actions,
  reopenDisabled = false,
  syncDisabled = false,
  className,
  ...viewProps
}: OrderDetailProps) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const hostActions = hasNode(actions);
  const parts = meta?.filter(part => typeof part === 'string' ? part : part.text);
  const metaLine = parts?.length ? (
    <Text testID="order-detail-meta" className="text-xs text-muted-foreground">
      {parts.map((part, index) => [index ? ' · ' : '', typeof part === 'string' ? part : part.emphasis
        ? <Text key={index} testID="order-detail-meta-emphasis" className="text-foreground">{part.text}</Text> : part.text])}
    </Text>
  ) : null;
  const scroll = (
    <ScrollView className={cn('flex-1', className)} {...viewProps}>
      <View className="gap-4 p-4">
        <View className="flex-row items-center justify-between">
          <Text className="text-lg font-bold text-foreground">{orderNumber}</Text>
          <OrderStatusBadge status={status} />
        </View>
        {metaAccessory != null && metaAccessory !== false ? (
          <View testID="order-detail-meta-row" className="flex-row items-center gap-2">{metaLine}{metaAccessory}</View>
        ) : metaLine}

        {hasNode(customerSlot) ? <View className="border-b border-border pb-3">{customerSlot}</View> : null}

        <View className="gap-1">
          <Text className="text-xs font-semibold text-muted-foreground">Items</Text>
          {lineItems.map((item, i) => (
            <View key={i} className="flex-row items-center justify-between py-1">
              <Text className="flex-1 text-sm text-foreground">
                {item.name} x{item.quantity}
              </Text>
              <Text className="text-sm text-foreground">{item.total}</Text>
            </View>
          ))}
        </View>

        <View className="gap-1 border-t border-border pt-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted-foreground">Subtotal</Text>
            <Text className="text-sm text-foreground">{subtotal}</Text>
          </View>
          {discount ? (
            <View testID="order-detail-discount" className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                <Text className="text-sm text-muted-foreground">Discount</Text>
                {couponCodes ? (
                  <View className="rounded bg-primary/10 px-1.5 py-0.5">
                    <Text className="text-xs font-medium text-primary">{couponCodes}</Text>
                  </View>
                ) : null}
              </View>
              <Text className="text-sm text-foreground">{discount}</Text>
            </View>
          ) : null}
          {shipping ? (
            <View testID="order-detail-shipping" className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                <Text className="text-sm text-muted-foreground">Shipping</Text>
                {shippingMethod ? <Text className="text-xs text-muted-foreground">· {shippingMethod}</Text> : null}
              </View>
              <Text className="text-sm text-foreground">{shipping}</Text>
            </View>
          ) : null}
          {fees ? (
            <View testID="order-detail-fees" className="flex-row items-center justify-between">
              <Text className="text-sm text-muted-foreground">Fees</Text>
              <Text className="text-sm text-foreground">{fees}</Text>
            </View>
          ) : null}
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted-foreground">Tax</Text>
            <Text className="text-sm text-foreground">{tax}</Text>
          </View>
          {taxLines?.map((line, i) => (
            <View key={i} testID={`order-detail-tax-line-${i}`} className="flex-row items-center justify-between pl-3">
              <Text className="text-xs text-muted-foreground">{line.label}</Text>
              <Text className="text-xs text-muted-foreground">{line.amount}</Text>
            </View>
          ))}
          {taxExemptReason ? <View testID="order-detail-tax-exempt-reason" className="pl-3">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs text-muted-foreground">Exemption reason</Text>
              <Text className="shrink text-xs text-muted-foreground">{taxExemptReason.text}</Text>
            </View>
            {taxExemptReason.certificateId ? <View className="flex-row items-center justify-between">
              <Text className="text-xs text-muted-foreground">Certificate</Text>
              <Text className="shrink text-xs text-muted-foreground">{taxExemptReason.certificateId}</Text>
            </View> : null}
            {taxExemptReason.notSent ? <Text className="text-xs text-muted-foreground">Kept on this till; not sent to the store.</Text> : null}
          </View> : null}
          <View className="flex-row items-center justify-between border-t border-border pt-2 mt-1">
            <Text className="text-sm font-bold text-foreground">Total</Text>
            <Text className="text-sm font-bold text-foreground">{total}</Text>
          </View>
        </View>

        {hasNode(paymentSlot) ? <View className="border-t border-border pt-3">{paymentSlot}</View> : null}
        {hasNode(footerSlot) ? <View className="border-t border-border pt-3">{footerSlot}</View> : null}
      </View>
    </ScrollView>
  );
  // Keep one root so changing actions never remounts the scroll or its slots (#1640).
  return (
    <View className="flex-1">
      {scroll}
      {/* v2's pinned order footer (orders/edit/view.tsx): Delete, Refund and Sync on the left; Close, Receipt and Re-open on the right. */}
      {(onDelete || onRefund || onSync || onReceipt || onReopen || onClose || hostActions) && <View testID="order-detail-actions" className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border p-4">
        <View className="min-w-0 shrink flex-row flex-wrap gap-2">
          {onDelete && <Button variant="outline" className="border-destructive" testID="order-detail-delete" onPress={() => setDeleteOpen(true)}>
            <UIText className="text-destructive">Delete</UIText></Button>}
          {onRefund && <Button variant="outline" className="border-destructive" testID="order-detail-refund" onPress={onRefund}>
            <UIText className="text-destructive">Refund</UIText></Button>}
          {onSync && <Button variant="outline" testID="order-detail-sync" onPress={onSync} disabled={syncDisabled}
            accessibilityState={{ disabled: syncDisabled }}><UIText>Sync</UIText></Button>}
        </View>
        <View className="ml-auto flex-row flex-wrap gap-2">
          {onClose && <Button variant="outline" testID="order-detail-close" onPress={onClose}><UIText>Close</UIText></Button>}
          {onReceipt && <Button variant="outline" testID="order-detail-receipt" onPress={onReceipt}><UIText>Receipt</UIText></Button>}
          {hostActions ? actions : null}
          {onReopen && <Button testID="order-detail-reopen" onPress={onReopen} disabled={reopenDisabled}
            accessibilityState={{ disabled: reopenDisabled }}><UIText>Re-open</UIText></Button>}
        </View>
      </View>}
      {onDelete && <ConfirmDialog
        testID="order-detail-delete-dialog"
        title={`Delete order ${orderNumber}`}
        description="Are you sure you want to delete this order?"
        confirmLabel="Delete"
        open={deleteOpen} onOpenChange={setDeleteOpen}
        onConfirm={onDelete}
      />}
    </View>
  );
}
