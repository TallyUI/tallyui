// WCPOS v2's orders table: six columns, a header that toggles each sort asc ↔ desc, and an "Open order" chevron.
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { Button, OrderTable, Text, useStoreOrderColumns } from '@tallyui/components';
import type { StoreOrder, StoreOrderPayment } from '@tallyui/core';

type DemoFields = Pick<StoreOrder, 'id' | 'reference' | 'status' | 'customer' | 'placedAt' | 'payments' | 'totalMinor'>
  & Partial<StoreOrder>;
const demoOrder = (fields: DemoFields): StoreOrder => ({
  lines: [], fees: [], shipping: [], coupons: [], taxLines: [], refunds: [],
  discountMinor: 0, discountTaxMinor: 0, taxMinor: 0, currency: 'USD', pricesIncludeTax: false, ...fields,
});
const cash = (amountMinor: number): StoreOrderPayment => ({ method: 'pos_cash', title: 'Cash', amountMinor });
const card = (amountMinor: number): StoreOrderPayment => ({ method: 'pos_card', title: 'Card', amountMinor });

// Eight orders over two days; '#9' and '#10' show the Order Number sort is natural, not by character.
const orders: StoreOrder[] = [
  demoOrder({ id: 'ord_9', reference: '#9', status: 'completed', customer: { id: 'cus_1', name: 'Ana Silva' },
    placedAt: '2026-12-01T09:12:00Z', payments: [cash(1250)], totalMinor: 1250 }),
  demoOrder({ id: 'ord_10', reference: '#10', status: 'refunded', customer: { id: 'cus_2', name: 'Ben Okafor' },
    placedAt: '2026-12-01T11:40:00Z', payments: [card(4800)], totalMinor: 4800, refunds: [{ id: 'ref_1', amountMinor: 4800 }] }),
  demoOrder({ id: 'ord_1001', reference: '#1001', status: 'completed', customer: null,
    placedAt: '2026-12-01T14:05:00Z', payments: [cash(899)], totalMinor: 899 }),
  demoOrder({ id: 'ord_1002', reference: '#1002', status: 'on-hold', customer: { id: 'cus_3', name: 'Chloé Martin' },
    placedAt: '2026-12-01T16:30:00Z', payments: [cash(5600), card(10000)], totalMinor: 15600 }),
  demoOrder({ id: 'ord_1004', reference: '#1004', status: 'processing', customer: { id: 'cus_4', name: 'Dev Patel' },
    placedAt: '2026-12-02T08:55:00Z', payments: [card(2347)], totalMinor: 2347 }),
  demoOrder({ id: 'ord_1007', reference: '#1007', status: 'pos-open', customer: { id: 'cus_5', name: 'Ema Novak' },
    placedAt: '2026-12-02T10:20:00Z', payments: [cash(450)], totalMinor: 450 }),
  demoOrder({ id: 'ord_1009', reference: '#1009', status: 'completed', customer: { id: 'cus_6', name: 'Finn Byrne' },
    placedAt: '2026-12-02T12:45:00Z', payments: [cash(2210), card(5000)], totalMinor: 7210 }),
  demoOrder({ id: 'ord_1010', reference: '#1010', status: 'pending', customer: { id: 'cus_7', name: 'Gia Rossi' },
    placedAt: '2026-12-02T15:10:00Z', payments: [card(3099)], totalMinor: 3099 }),
];

const dateFormat = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
// The demo keys days in UTC; a host keys them in its own zone.
const dayOf = (o: StoreOrder) => ({ key: o.placedAt.slice(0, 10), label: dayFormat.format(new Date(o.placedAt)) });

export default function OrderTableScreen() {
  const [opened, setOpened] = useState<string>();
  const [status, setStatus] = useState<string>();
  const columns = useStoreOrderColumns({ formatDate: (iso) => dateFormat.format(new Date(iso)), onFilterStatus: setStatus });
  const items = status ? orders.filter((o) => o.status === status) : orders;
  return (
    <View className="flex-1 bg-background" testID="order-table-screen">
      <Stack.Screen options={{ title: 'OrderTable' }} />
      {status ? (
        <View className="flex-row items-center gap-3 p-3">
          <Text testID="order-table-filter">Showing {status} orders</Text>
          <Button variant="outline" size="sm" testID="order-table-filter-clear" onPress={() => setStatus(undefined)}>
            <Text>Clear filter</Text>
          </Button>
        </View>
      ) : null}
      <OrderTable items={items} columns={columns} getRowId={(o) => o.id} dayOf={dayOf} onOpen={(o) => setOpened(o.id)} />
      <Text testID="order-table-opened" className="p-3 text-sm text-muted-foreground">{opened ? `Opened ${opened}` : 'No order opened'}</Text>
    </View>
  );
}
