// WCPOS v2's orders columns for StoreOrder rows. Ids, headers and the default set: v2
// initial-settings.json:375-490; sort fields: v2 collection-map.ts:512-565 (customer sorts by name, not id).
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { minorUnitDigits, moneyToMajor, useFormatMoney, type Money, type StoreOrder } from '@tallyui/core';
import { refundPartsOf, type PosRefund } from '@tallyui/pos';
import { addressLines } from '../customer/address-lines';
import { useT } from '../i18n';
import { HelpIcon, IconButton, Text, Tooltip, TooltipContent, TooltipTrigger } from '../ui';
import { OrderStatusBadge, useOrderStatusLabel, type OrderStatus } from './order-status-badge';
import type { OrderTableColumn } from './order-table';

export interface StoreOrderColumnsOptions {
  /** Formats an ISO 8601 UTC time for a cell; the host picks the time zone. */
  formatDate(iso: string): string;
  /** When set, the status cell is a button that calls it with the platform's raw status word. */
  onFilterStatus?(status: string): void;
  /** When set, a customer with an id is a button that calls it with the order's customer. */
  onFilterCustomer?(customer: { id: string; name?: string }): void;
  registerLabel?(registerId: string): string | undefined;
  cashierLabel?(cashierId: string): string | undefined;
  /** Names a platform's created_via word and the glyph that draws it (WCPOS v2 created-via.tsx: woocommerce-pos →
   * PosIcon, 'POS Store'). An unnamed word draws v2's help glyph labelled with the word. */
  createdVia?(createdVia: string): { icon: ReactNode; label: string } | undefined;
  /** Column ids to return, in the fixed order below; default the seven of DEFAULT_STORE_ORDER_COLUMNS. */
  visible?: readonly string[];
  refunds?: readonly PosRefund[];
  locale?: string;
}

/** The seven default visible columns: v2's defaults without created_via and cashier (Tally Woo's set; both can be turned on with `visible`). */
export const DEFAULT_STORE_ORDER_COLUMNS = ['status', 'number', 'customer', 'billing', 'date_created', 'payment_method', 'total'] as const;

const paymentText = (o: StoreOrder) => o.payments.map((p) => p.title ?? p.method).join(' + ');

// v2's customer and cashier cells: an outlined, fully rounded pill holding one truncated line (orders.jpg).
const PILL = 'max-w-full self-start rounded-full border border-border px-3 py-1.5';
const pill = (text: string) => <View className={PILL}><Text numberOfLines={1} className="text-sm">{text}</Text></View>;

// WCPOS v2 created-via.tsx:58-70 uses an IconButton trigger for every source.
// The hover and press wash matches v2 icon-button/index.tsx's muted variant.
function createdViaButton(id: string, label: string, glyph: ReactNode) {
  return (
    <Tooltip delayDuration={150}>
      <TooltipTrigger asChild>
        <IconButton testID={'store-order-created-via-' + id} accessibilityLabel={label} variant="ghost" size="sm"
          className="web:hover:bg-accent/15 active:bg-accent/15">{glyph}</IconButton>
      </TooltipTrigger>
      <TooltipContent><Text>{label}</Text></TooltipContent>
    </Tooltip>
  );
}

/** v2's orders columns for `StoreOrder` rows, in v2's order, filtered by `visible`. */
export function useStoreOrderColumns(options: StoreOrderColumnsOptions): OrderTableColumn<StoreOrder>[] {
  const t = useT();
  const orderStatusLabel = useOrderStatusLabel();
  const { formatDate, onFilterStatus, onFilterCustomer, registerLabel, cashierLabel, createdVia, locale } = options;
  const visible: readonly string[] = options.visible ?? DEFAULT_STORE_ORDER_COLUMNS;
  const { customerName, total } = useOrderCells(locale, options.refunds);
  const columns: OrderTableColumn<StoreOrder>[] = [
    { id: 'status', header: t('store_order_columns.status'), flex: 1.6, sortValue: (o) => o.status, render: (o) => {
      const badge = <OrderStatusBadge status={o.status as OrderStatus} />;
      return onFilterStatus ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('store_order_columns.filter_by', { name: orderStatusLabel(o.status) })}
          testID={'store-order-status-' + o.id} onPress={() => onFilterStatus(o.status)}>{badge}</Pressable>
      ) : badge;
    } },
    { id: 'number', header: t('store_order_columns.number'), align: 'center', render: (o) => <Text>{o.reference}</Text>, sortValue: (o) => o.reference },
    { id: 'customer', header: t('store_order_columns.customer'), sortValue: customerName, render: (o) => {
      const name = customerName(o) ?? t('common.guest');
      const id = o.customer?.id;
      const chip = pill(name);
      return onFilterCustomer && id ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('store_order_columns.filter_by', { name })} testID={'store-order-customer-' + o.id}
          className="max-w-full self-start" onPress={() => onFilterCustomer({ id, name: o.customer?.name })}>{chip}</Pressable>
      ) : chip;
    } },
    // v2 orders/cells/address.tsx renders FormatAddress with showName false and nothing without an address.
    { id: 'billing', header: t('common.billing_address'), flex: 2, render: (o) => {
      const lines = o.billingAddress ? addressLines(o.billingAddress, { showName: false }) : [];
      if (lines.length === 0) return null;
      return <View testID={'store-order-billing-' + o.id}>
        {lines.map((line, index) => <Text key={index}>{line}</Text>)}
      </View>;
    } },
    { id: 'date_created', header: t('common.date_created'), render: (o) => <Text>{formatDate(o.placedAt)}</Text>,
      sortValue: (o) => Date.parse(o.placedAt) },
    { id: 'date_paid', header: t('store_order_columns.date_paid'), render: (o) => <Text>{o.paidAt ? formatDate(o.paidAt) : ''}</Text>,
      sortValue: (o) => (o.paidAt ? Date.parse(o.paidAt) : undefined) },
    // v2 initial-settings.json: a 46 px centred column with no head text; the header names it for assistive tech.
    { id: 'created_via', header: t('store_order_columns.created_via'), hideHeader: true, width: 46, align: 'center', render: (o) => {
      if (!o.createdVia) return null;
      const named = createdVia?.(o.createdVia);
      return named
        ? createdViaButton(o.id, named.label, named.icon)
        : createdViaButton(o.id, o.createdVia, <HelpIcon size={18} className="text-muted-foreground" />);
    } },
    { id: 'cashier', header: t('store_order_columns.cashier'), render: (o) => {
      const text = (o.cashierId && cashierLabel?.(o.cashierId)) || o.cashierId || '';
      return text ? pill(text) : null;
    } },
    { id: 'register', header: t('store_order_columns.register'),
      render: (o) => <Text>{(o.registerId && registerLabel?.(o.registerId)) || o.registerId || ''}</Text> },
    { id: 'payment_method', header: t('store_order_columns.payment_method'), render: (o) => <Text>{paymentText(o)}</Text>, sortValue: paymentText },
    { id: 'total', header: t('common.total'), align: 'right', sortValue: (o) => o.totalMinor, render: total },
  ];
  return columns.filter((column) => visible.includes(column.id));
}

function useOrderCells(locale?: string, refunds?: readonly PosRefund[]) {
  const t = useT();
  const formatMoney = useFormatMoney();
  const customerName = ({ customer }: StoreOrder) => customer?.name ?? customer?.email ?? (customer?.id ? t('store_order_columns.customer_id', { id: customer.id }) : undefined);
  const money = (m: Money) => formatMoney(m, locale) ?? moneyToMajor(m).toFixed(minorUnitDigits(m.currency));
  return {
    customerName,
    total(o: StoreOrder) {
      // v2 cells/total.tsx:40-52: the refunds' sum under the total, in the destructive-text ink (AA on rows, theme contrast.test.ts).
      const refunded = o.refunds.reduce((sum, r) => sum + r.amountMinor, 0);
      const parts = refunds && refundPartsOf(refunds, o.id);
      const owedMinor = parts?.owed.reduce((sum, part) => sum + part.amountMinor, 0) ?? 0;
      return (
        <>
          <Text className="text-right tabular-nums">{money({ amount: o.totalMinor, currency: o.currency })}</Text>
          {refunded > 0 ? (
            <Text className="text-right tabular-nums text-sm text-destructive-text">
              {'−' + money({ amount: refunded, currency: o.currency })}
            </Text>
          ) : null}
          {owedMinor > 0 ? <Text testID={'store-order-refund-owed-' + o.id} className="text-right tabular-nums text-sm text-muted-foreground">
            {t('orders.refund_owed_amount', { amount: money({ amount: owedMinor, currency: o.currency }) })}</Text> : null}
          {parts?.unconfirmedMinor ? <Text testID={'store-order-refund-unconfirmed-' + o.id} className="text-right tabular-nums text-sm text-muted-foreground">
            {t('orders.refund_not_confirmed_amount', { amount: money({ amount: parts.unconfirmedMinor, currency: o.currency }) })}</Text> : null}
        </>
      );
    },
  };
}

export interface StoreOrderListRowOptions extends Pick<StoreOrderColumnsOptions, 'formatDate' | 'locale' | 'refunds'> {
  /** The day alone, for a phone row (v2 row.tsx shows `day()` on a phone). Default: `formatDate`. */
  formatDay?(iso: string): string;
}

/** v2's coarse orders row for `StoreOrder`. The first line starts with `#` + reference, as in v2's orders/row.tsx.
 * Pass the result as OrderTable's `listRow`.
 */
export function useStoreOrderListRow(options: StoreOrderListRowOptions): { body(o: StoreOrder): ReactNode; trailing(o: StoreOrder): ReactNode } {
  const t = useT();
  const { formatDay, formatDate, locale } = options;
  const { customerName, total } = useOrderCells(locale, options.refunds);
  return {
    body(o) {
      const parts = [(formatDay ?? formatDate)(o.placedAt), paymentText(o)].filter(Boolean).map((p) => ' · ' + p).join('');
      return (
        <>
          <View className="flex-row items-center gap-1">
            <Text>{'#' + o.reference}</Text>
            <Text testID={'store-order-list-customer-' + o.id} numberOfLines={1} className="min-w-0 shrink">{'· ' + (customerName(o) ?? t('common.guest'))}</Text>
          </View>
          <View className="flex-row items-center gap-1">
            <OrderStatusBadge status={o.status as OrderStatus} />
            <Text testID={'store-order-list-meta-' + o.id} numberOfLines={1} className="min-w-0 shrink text-sm text-muted-foreground">{parts}</Text>
          </View>
        </>
      );
    },
    trailing: (o) => <View className="items-end">{total(o)}</View>,
  };
}
