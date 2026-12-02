// WCPOS v2's orders columns for StoreOrder rows. Ids, headers and the default set: v2
// initial-settings.json:375-490; sort fields: v2 collection-map.ts:512-565 (customer sorts by name, not id).
import { Pressable } from 'react-native';
import { minorUnitDigits, moneyToMajor, useFormatMoney, type Money, type StoreOrder } from '@tallyui/core';
import { Text } from '../ui';
import { OrderStatusBadge, orderStatusLabel, type OrderStatus } from './order-status-badge';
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
  /** Column ids to return, in the fixed order below; default the six of DEFAULT_STORE_ORDER_COLUMNS. */
  visible?: readonly string[];
  locale?: string;
}

/** The default visible columns: v2's defaults without created_via and cashier (Tally Woo's set; both can be turned on with `visible`). */
export const DEFAULT_STORE_ORDER_COLUMNS = ['status', 'number', 'customer', 'date_created', 'payment_method', 'total'] as const;

const paymentText = (o: StoreOrder) => o.payments.map((p) => p.title ?? p.method).join(' + ');
const customerName = (o: StoreOrder) => o.customer?.name ?? o.customer?.email ?? (o.customer?.id ? 'ID: ' + o.customer.id : undefined);

/** v2's orders columns for `StoreOrder` rows, in v2's order, filtered by `visible`. */
export function useStoreOrderColumns(options: StoreOrderColumnsOptions): OrderTableColumn<StoreOrder>[] {
  const { formatDate, onFilterStatus, onFilterCustomer, registerLabel, cashierLabel, locale } = options;
  const visible: readonly string[] = options.visible ?? DEFAULT_STORE_ORDER_COLUMNS;
  const formatMoney = useFormatMoney();
  const money = (m: Money) => formatMoney(m, locale) ?? moneyToMajor(m).toFixed(minorUnitDigits(m.currency));
  const columns: OrderTableColumn<StoreOrder>[] = [
    { id: 'status', header: 'Status', flex: 1.6, sortValue: (o) => o.status, render: (o) => {
      const badge = <OrderStatusBadge status={o.status as OrderStatus} />;
      return onFilterStatus ? (
        <Pressable accessibilityRole="button" accessibilityLabel={'Filter orders by ' + orderStatusLabel(o.status)}
          testID={'store-order-status-' + o.id} onPress={() => onFilterStatus(o.status)}>{badge}</Pressable>
      ) : badge;
    } },
    { id: 'number', header: 'Order Number', align: 'center', render: (o) => <Text>{o.reference}</Text>, sortValue: (o) => o.reference },
    { id: 'customer', header: 'Customer', sortValue: customerName, render: (o) => {
      const name = customerName(o) ?? 'Guest';
      const id = o.customer?.id;
      return onFilterCustomer && id ? (
        <Pressable accessibilityRole="button" accessibilityLabel={'Filter orders by ' + name} testID={'store-order-customer-' + o.id}
          onPress={() => onFilterCustomer({ id, name: o.customer?.name })}><Text>{name}</Text></Pressable>
      ) : <Text>{name}</Text>;
    } },
    { id: 'date_created', header: 'Date Created', render: (o) => <Text>{formatDate(o.placedAt)}</Text>,
      sortValue: (o) => Date.parse(o.placedAt) },
    { id: 'date_paid', header: 'Date Paid', render: (o) => <Text>{o.paidAt ? formatDate(o.paidAt) : ''}</Text>,
      sortValue: (o) => (o.paidAt ? Date.parse(o.paidAt) : undefined) },
    { id: 'created_via', header: 'Created Via', render: (o) => <Text>{o.createdVia ?? ''}</Text> },
    { id: 'cashier', header: 'Cashier',
      render: (o) => <Text>{(o.cashierId && cashierLabel?.(o.cashierId)) || o.cashierId || ''}</Text> },
    { id: 'register', header: 'Register',
      render: (o) => <Text>{(o.registerId && registerLabel?.(o.registerId)) || o.registerId || ''}</Text> },
    { id: 'payment_method', header: 'Payment Method', render: (o) => <Text>{paymentText(o)}</Text>, sortValue: paymentText },
    { id: 'total', header: 'Total', align: 'right', sortValue: (o) => o.totalMinor, render: (o) => {
      // v2 cells/total.tsx:40-52: the refunds' sum under the total, in the destructive-text ink (AA on rows, theme contrast.test.ts).
      const refunded = o.refunds.reduce((sum, r) => sum + r.amountMinor, 0);
      return (
        <>
          <Text className="text-right tabular-nums">{money({ amount: o.totalMinor, currency: o.currency })}</Text>
          {refunded > 0 ? (
            <Text className="text-right tabular-nums text-sm text-destructive-text">
              {'−' + money({ amount: refunded, currency: o.currency })}
            </Text>
          ) : null}
        </>
      );
    } },
  ];
  return columns.filter((column) => visible.includes(column.id));
}
