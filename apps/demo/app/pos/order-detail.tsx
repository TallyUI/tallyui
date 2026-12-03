import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Stack } from 'expo-router';
import { Button, OrderDetail, OrderEditForm, RecordTabs, Text, type OrderEditCustomer, type OrderEditSaveResult } from '@tallyui/components';
import type { CustomerAddress, StoreOrder } from '@tallyui/core';

/** The order the screen shows, as a host holds it; the JSON tab draws it as is. The amounts are illustrative: they match the View tab, not a real tax calculation. */
const order: StoreOrder = {
  id: '35895', reference: '35895', status: 'completed', placedAt: '2026-12-02T14:30:00Z', currency: 'USD', pricesIncludeTax: false,
  customer: { id: '12', name: 'Brenda Walsh', email: 'brenda@example.com' },
  lines: [
    { id: '901', name: 'Dash Digital Watch', quantity: 1, subtotalMinor: 9200, subtotalTaxMinor: 1104, totalMinor: 8280, taxMinor: 994 },
    { id: '902', name: 'Affirm Water Bottle', quantity: 2, subtotalMinor: 1400, subtotalTaxMinor: 168, totalMinor: 1260, taxMinor: 128 },
  ],
  fees: [{ id: '903', name: 'Service fee', totalMinor: 200, taxMinor: 0 }],
  shipping: [{ id: '904', name: 'Flat rate', totalMinor: 500, taxMinor: 0, methodId: 'flat_rate' }],
  coupons: [{ code: 'SAVE10', discountMinor: 1060, discountTaxMinor: 0 }],
  taxLines: [{ label: 'US 10%', ratePpm: 100000, amountMinor: 920 }, { label: 'US AL 2%', ratePpm: 20000, amountMinor: 202 }],
  discountMinor: 1060, discountTaxMinor: 0, taxMinor: 1122, totalMinor: 11362,
  payments: [{ method: 'pos_cash', title: 'Cash', kind: 'cash', amountMinor: 11362 }],
  refunds: [],
};

const STATUS_OPTIONS = [{ value: 'pending', label: 'Pending' }, { value: 'on-hold', label: 'On hold' }, { value: 'cancelled', label: 'Cancelled' }];
const BRENDA: OrderEditCustomer = { id: '12', label: 'Brenda Walsh' };
const GUEST: OrderEditCustomer = { id: null, label: '' };

/** A mock store call: waits 300 ms, then answers what `answer` returns, or applies the change and answers `saved`. */
function store<T>(apply: (to: T) => void, answer?: (to: T) => OrderEditSaveResult<T> | undefined) {
  return ({ to }: { from: T; to: T }) => new Promise<OrderEditSaveResult<T>>((resolve) => setTimeout(() => {
    const result = answer?.(to);
    if (!result) apply(to);
    resolve(result ?? { kind: 'saved' });
  }, 300));
}

export default function OrderDetailScreen() {
  const [status, setStatus] = useState('pending');
  const [note, setNote] = useState('Leave at the side door');
  const [customer, setCustomer] = useState(BRENDA);
  const [billing, setBilling] = useState<CustomerAddress>({ firstName: 'Brenda', lastName: 'Walsh', email: 'brenda@example.com',
    address1: '12 Elm Street', city: 'Springfield', postcode: '62704', country: 'US' });
  const edit = (
    <ScrollView className="flex-1" contentContainerClassName="py-2">
      <OrderEditForm
        status={{ value: status, label: STATUS_OPTIONS.find((option) => option.value === status)?.label ?? status, options: STATUS_OPTIONS,
          onSave: store<string>(setStatus, (to) => (to === 'cancelled' ? { kind: 'refused', message: 'Cancelled needs a refund first' } : undefined)) }}
        note={{ value: note, onSave: store<string>(setNote, (to) => (to === 'conflict' ? { kind: 'conflict', fresh: 'Changed by the office' } : undefined)) }}
        customer={{ value: customer, onSave: store<OrderEditCustomer>(setCustomer), renderPicker: ({ onSelect, disabled }) => (
          <View className="flex-row gap-2">
            <Button variant="outline" size="sm" disabled={disabled} onPress={() => onSelect(BRENDA)}><Text>Brenda Walsh</Text></Button>
            <Button variant="outline" size="sm" disabled={disabled} onPress={() => onSelect(GUEST)}><Text>Guest</Text></Button>
          </View>
        ) }}
        billingAddress={{ value: billing, onSave: store<CustomerAddress>(setBilling), showEmail: true }}
      />
    </ScrollView>
  );
  return (
    <>
      <Stack.Screen options={{ title: 'OrderDetail' }} />
      <ScrollView testID="order-detail-page" className="flex-1 bg-background" contentContainerClassName="p-4">
        <View className="w-full max-w-[560px] self-end border-l border-border bg-background" style={{ height: 760 }}>
          <RecordTabs json={order} tabs={[{
            value: 'view',
            label: 'View',
            content: (
              <OrderDetail
                orderNumber="Order #35895"
                status="completed"
                meta={['Today · 14:30', 'US Store', 'Brenda Walsh']}
                lineItems={[
                  { name: 'Dash Digital Watch', quantity: 1, total: '$92.00' },
                  { name: 'Affirm Water Bottle', quantity: 2, total: '$14.00' },
                ]}
                subtotal="$106.00"
                discount="-$10.60"
                couponCodes="SAVE10"
                shipping="$5.00"
                shippingMethod="Flat rate"
                fees="$2.00"
                tax="$11.22"
                taxLines={[
                  { label: 'US 10%', amount: '$9.20' },
                  { label: 'US AL 2%', amount: '$2.02' },
                ]}
                total="$113.62"
                onReceipt={() => {}}
              />
            ),
          }, { value: 'edit', label: 'Edit', content: edit }]} />
        </View>
      </ScrollView>
    </>
  );
}
