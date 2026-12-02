// WCPOS v2's orders table: six columns, a header that toggles each sort asc ↔ desc, and an "Open order" chevron.
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { OrderStatusBadge, OrderTable, Text, type OrderStatus, type OrderTableColumn } from '@tallyui/components';
import { formatMoney } from '@tallyui/core';

interface DemoOrder {
  id: string; reference: string; status: OrderStatus; customer?: string; placedAt: string;
  payment: 'Cash' | 'Card' | 'Cash + Card'; totalMinor: number;
}

// Eight orders over two days; '#9' and '#10' show the Order Number sort is natural, not by character.
const orders: DemoOrder[] = [
  { id: 'ord_9', reference: '#9', status: 'completed', customer: 'Ana Silva', placedAt: '2026-12-01T09:12:00Z', payment: 'Cash', totalMinor: 1250 },
  { id: 'ord_10', reference: '#10', status: 'refunded', customer: 'Ben Okafor', placedAt: '2026-12-01T11:40:00Z', payment: 'Card', totalMinor: 4800 },
  { id: 'ord_1001', reference: '#1001', status: 'completed', placedAt: '2026-12-01T14:05:00Z', payment: 'Cash', totalMinor: 899 },
  { id: 'ord_1002', reference: '#1002', status: 'on-hold', customer: 'Chloé Martin', placedAt: '2026-12-01T16:30:00Z', payment: 'Cash + Card', totalMinor: 15600 },
  { id: 'ord_1004', reference: '#1004', status: 'processing', customer: 'Dev Patel', placedAt: '2026-12-02T08:55:00Z', payment: 'Card', totalMinor: 2347 },
  { id: 'ord_1007', reference: '#1007', status: 'pos-open', customer: 'Ema Novak', placedAt: '2026-12-02T10:20:00Z', payment: 'Cash', totalMinor: 450 },
  { id: 'ord_1009', reference: '#1009', status: 'completed', customer: 'Finn Byrne', placedAt: '2026-12-02T12:45:00Z', payment: 'Cash + Card', totalMinor: 7210 },
  { id: 'ord_1010', reference: '#1010', status: 'pending', customer: 'Gia Rossi', placedAt: '2026-12-02T15:10:00Z', payment: 'Card', totalMinor: 3099 },
];

const dateFormat = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
// The demo keys days in UTC; a host keys them in its own zone.
const dayOf = (o: DemoOrder) => ({ key: o.placedAt.slice(0, 10), label: dayFormat.format(new Date(o.placedAt)) });

const columns: OrderTableColumn<DemoOrder>[] = [
  { id: 'status', header: 'Status', flex: 1.6, render: (o) => <OrderStatusBadge status={o.status} />, sortValue: (o) => o.status },
  { id: 'number', header: 'Order Number', align: 'center', render: (o) => <Text>{o.reference}</Text>, sortValue: (o) => o.reference },
  { id: 'customer', header: 'Customer', render: (o) => <Text>{o.customer ?? 'Guest'}</Text>, sortValue: (o) => o.customer },
  { id: 'date_created', header: 'Date Created', render: (o) => <Text>{dateFormat.format(new Date(o.placedAt))}</Text>,
    sortValue: (o) => Date.parse(o.placedAt) },
  { id: 'payment_method', header: 'Payment Method', render: (o) => <Text>{o.payment}</Text>, sortValue: (o) => o.payment },
  { id: 'total', header: 'Total', align: 'right', render: (o) => <Text>{formatMoney({ amount: o.totalMinor, currency: 'USD' }, 'en-US')}</Text>,
    sortValue: (o) => o.totalMinor },
];

export default function OrderTableScreen() {
  const [opened, setOpened] = useState<string>();
  return (
    <View className="flex-1 bg-background" testID="order-table-screen">
      <Stack.Screen options={{ title: 'OrderTable' }} />
      <OrderTable items={orders} columns={columns} getRowId={(o) => o.id} dayOf={dayOf} onOpen={(o) => setOpened(o.id)} />
      <Text testID="order-table-opened" className="p-3 text-sm text-muted-foreground">{opened ? `Opened ${opened}` : 'No order opened'}</Text>
    </View>
  );
}
