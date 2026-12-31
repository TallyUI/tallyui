// A fake in-memory store, not a platform: the screen edits it through useOrderEdit and reads the View tab back from it.
import { useState, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Button, OrderCustomer, OrderDetail, OrderDetailActions, OrderEditForm, PosIcon, RecordTabs, RefundModal, SalePayments, StatusBadge, Text, type OrderEditCustomer, type OrderStatus,
} from '@tallyui/components';
import {
  decideOrderEdit, defaultPaymentMethods, formatMoney, type OrderEdit, type OrderEditAddress, type OrderEditField, type OrderEditSnapshot, type StoreOrder,
  type SyncContext,
} from '@tallyui/core';
import { useOrderEdit, type CorrectTenderInput, type PosOrder } from '@tallyui/pos';

const square = (fill: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${fill}"/></svg>`)}`;
const watchThumb = square('#1f2937');
const bottleThumb = square('#2563eb');

/**
 * A fake in-memory store with an `orderEdit` surface and `getOrders`, not a platform. It recalculates the order's tax from the
 * billing postcode as a store might on a pending or on-hold order; the numbers are illustrative.
 */
const US_TAX = { label: 'US 10%', ratePpm: 100000, amountMinor: 920 };
const AL_TAX = { label: 'US AL 2%', ratePpm: 20000, amountMinor: 202 };
/** The order's total before tax: the literal's 11362 less its 1122 of tax. */
const TOTAL_BEFORE_TAX_MINOR = 11362 - 1122;
const order: StoreOrder = {
  id: '35895', reference: '35895', status: 'pending', placedAt: '2026-12-02T14:30:00Z', currency: 'USD', pricesIncludeTax: false,
  customer: { id: '12', name: 'Brenda Walsh', email: 'brenda@example.com' },
  lines: [
    { id: '901', name: 'Dash Digital Watch', quantity: 1, subtotalMinor: 9200, subtotalTaxMinor: 1104, totalMinor: 8280, taxMinor: 994 },
    { id: '902', name: 'Affirm Water Bottle', quantity: 2, subtotalMinor: 1400, subtotalTaxMinor: 168, totalMinor: 1260, taxMinor: 128 },
  ],
  fees: [{ id: '903', name: 'Service fee', totalMinor: 200, taxMinor: 0 }],
  shipping: [{ id: '904', name: 'Flat rate', totalMinor: 500, taxMinor: 0, methodId: 'flat_rate' }],
  coupons: [{ code: 'SAVE10', discountMinor: 1060, discountTaxMinor: 0 }],
  taxLines: [{ ...US_TAX }, { ...AL_TAX }],
  discountMinor: 1060, discountTaxMinor: 0, taxMinor: 1122, totalMinor: 11362,
  payments: [{ method: 'pos_cash', title: 'Cash', kind: 'cash', amountMinor: 11362 }],
  refunds: [],
};
const BRENDA: OrderEditCustomer = { id: '12', label: 'Brenda Walsh' };
const GUEST: OrderEditCustomer = { id: null, label: '' };
let note = 'Leave at the side door';
let customer: OrderEditCustomer = BRENDA;
let billing: OrderEditAddress = { firstName: 'Brenda', lastName: 'Walsh', email: 'brenda@example.com',
  address1: '12 Elm Street', city: 'Mobile', state: 'AL', postcode: '36602', country: 'US' };
let shipping: OrderEditAddress = {};
let revision = 1;

const STATUS_OPTIONS = [{ value: 'pending', label: 'Pending' }, { value: 'on-hold', label: 'On hold' }];
const fields: readonly OrderEditField[] = ['customerNote', 'customer', 'billingAddress', 'shippingAddress', 'status'];
const wait = () => new Promise((resolve) => setTimeout(resolve, 300));

function snapshot(): OrderEditSnapshot {
  return {
    customerNote: note, customer, billingAddress: billing, shippingAddress: shipping,
    status: { value: order.status, label: STATUS_OPTIONS.find((option) => option.value === order.status)?.label ?? order.status,
      options: STATUS_OPTIONS, unavailable: [{ value: 'cancelled', label: 'Cancelled', reason: 'Refund the payment first' }] },
    revision: String(revision),
  };
}

function recalculate() {
  if (order.status !== 'pending' && order.status !== 'on-hold') return;
  order.taxLines = [{ ...US_TAX }, ...(/^3[56]/.test(billing.postcode ?? '') ? [{ ...AL_TAX }] : [])];
  order.taxMinor = order.taxLines.reduce((sum, line) => sum + line.amountMinor, 0);
  order.totalMinor = TOTAL_BEFORE_TAX_MINOR + order.taxMinor;
}

const orderEdit: OrderEdit = {
  fields,
  async read(_context, orderId) {
    await wait();
    return orderId === order.id ? snapshot() : null;
  },
  async update(_context, orderId, change) {
    await wait();
    if (change.field === 'customerNote' && change.to === 'refuse') return { status: 'refused', code: 'invalid', message: 'The store refused this note' };
    if (change.field === 'customerNote' && change.to === 'conflict') note = 'Changed by the office';
    const decision = decideOrderEdit(change, orderId === order.id ? snapshot() : null, fields);
    if (!('action' in decision)) return decision;
    switch (change.field) {
      case 'customerNote': note = change.to; break;
      case 'customer':
        customer = change.to;
        order.customer = change.to.id === null ? null : { ...order.customer, id: change.to.id, name: change.to.label };
        break;
      case 'billingAddress': billing = { ...change.to }; break;
      case 'shippingAddress': shipping = { ...change.to }; break;
      case 'status': order.status = change.to; break;
    }
    revision += 1;
    recalculate();
    return { status: 'saved', snapshot: snapshot() };
  },
};

async function getOrders(_context: SyncContext, ids: readonly string[]): Promise<StoreOrder[]> {
  await wait();
  return ids.includes(order.id) ? [structuredClone({ ...order, billingAddress: billing, customerNote: note })] : [];
}

const connector = { orderEdit, getOrders };
const viewOnly = { getOrders };
const context: SyncContext = { connectorId: 'demo', baseUrl: 'https://demo.invalid', headers: {} };
const lock = { online: true, storageDegraded: false, rows: [] };

/** The staff member who rang the order up: v2's header meta names the cashier, not the customer. A StoreOrder carries no cashier, so the demo states it. */
const CASHIER = 'Brenda Walsh';

/** The statuses the fake can produce; any other shows as pending. */
const SHOWN_STATUSES: readonly OrderStatus[] = ['pending', 'on-hold'];
const shownStatus = (status: string): OrderStatus => SHOWN_STATUSES.find((known) => known === status) ?? 'pending';

/** The till's own record of the sale, in the session that is open: what `SalePayments` reads. */
const TILL = { registerId: 'register-1', session: { id: 'session-1', status: 'open' } };
const PLACED_AT = '2026-12-02T14:30:00Z';
const TILL_SALE: PosOrder = {
  id: 'till-sale', createdAt: PLACED_AT, updatedAt: PLACED_AT, currency: 'USD', pricesIncludeTax: false, lines: [], customer: null,
  subtotalMinor: 11362, totalMinor: 11362, taxMinor: 0, discountMinor: 0, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
  sessionId: TILL.session.id, registerId: TILL.registerId, commandId: 'command-1', syncStatus: 'applied', serverRefs: { orderId: '35895', displayId: '35895', totalMinor: 11362 },
  payments: [{ id: 'payment-1', method: 'cash', amountMinor: 11362, tenderedMinor: 12000, changeMinor: 638, sessionId: TILL.session.id, takenAt: PLACED_AT }],
};

const EDIT_STATES = { reading: 'Reading the order…', read_failed: 'Could not read the order', not_found: 'This order is not in the store' };

const renderPicker = ({ onSelect, disabled }: { onSelect: (next: OrderEditCustomer) => void; disabled: boolean }): ReactNode => (
  <View className="flex-row gap-2">
    <Button variant="outline" size="sm" disabled={disabled} onPress={() => onSelect(BRENDA)}><Text>Brenda Walsh</Text></Button>
    <Button variant="outline" size="sm" disabled={disabled} onPress={() => onSelect(GUEST)}><Text>Guest</Text></Button>
  </View>
);

export default function OrderDetailScreen() {
  const router = useRouter();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/pos'));
  const { edit: editParam } = useLocalSearchParams<{ edit?: string }>();
  const [initial] = useState(() => structuredClone({ ...order, billingAddress: billing, customerNote: note }));
  const result = useOrderEdit({ connector: editParam === 'off' ? viewOnly : connector, context, orderId: '35895', order: initial, lock });
  const shown = result.order ?? initial;
  const money = (amount: number) => formatMoney({ amount, currency: shown.currency }) ?? '';
  const { edit } = result;
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundNote, setRefundNote] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [copied, setCopied] = useState(false);
  const [tillSale, setTillSale] = useState(TILL_SALE);
  // A fake answer that always says yes: it writes the change on the till's sale, much as the outbox does.
  const changeMethod = async ({ paymentId, to, by }: CorrectTenderInput) => {
    await wait();
    setTillSale((sale) => ({ ...sale, payments: sale.payments.map((payment) => (payment.id !== paymentId ? payment : {
      id: payment.id, method: to.method, methodId: to.methodId, amountMinor: payment.amountMinor, sessionId: payment.sessionId, takenAt: payment.takenAt,
      correctedFrom: [...(payment.correctedFrom ?? []), { method: payment.method, methodId: payment.methodId, by, at: new Date().toISOString(), storePaymentId: 'demo' }],
    })) }));
    return { kind: 'done' as const, paymentId: 'demo', methodId: to.methodId };
  };
  // v2's JSON tab copy: the web clipboard, a rejection ignored; native shows the note only.
  const copyText = (text: string) => {
    if (Platform.OS === 'web') globalThis.navigator?.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
  };
  const editContent = edit.kind === 'open'
    ? (
      <ScrollView className="flex-1" contentContainerClassName="py-2">
        <OrderEditForm {...edit.form} shippingFollowsBilling customer={edit.form.customer && { ...edit.form.customer, renderPicker }} />
      </ScrollView>
    )
    : edit.kind === 'none' ? null : <Text className="px-4 py-3 text-sm text-muted-foreground">{EDIT_STATES[edit.kind]}</Text>;
  return (
    <>
      <Stack.Screen options={{ title: 'OrderDetail' }} />
      <ScrollView testID="order-detail-page" className="flex-1 bg-background" contentContainerClassName="p-4">
        <View className="w-full max-w-[560px] self-end border-l border-border bg-background" style={{ height: 760 }}>
          {/* Stubs: the demo deletes and re-opens nothing; each shows a note. */}
          <RecordTabs title="Order #35895" onClose={close} json={shown} copyText={copyText} footer={
            <OrderDetailActions orderNumber="Order #35895"
              onDelete={() => setActionNote('Deleted Order #35895 (demo: nothing was sent)')}
              onRefund={() => setRefundOpen(true)}
              onReceipt={() => {}}
              onSync={() => {}}
              syncDisabled={editParam === 'off'}
              onReopen={() => setActionNote('Re-opened Order #35895 (demo: nothing was sent)')}
              onClose={close}
            />
          } tabs={[{
            value: 'view',
            label: 'View',
            content: (
              <OrderDetail
                orderNumber="Order #35895"
                showOrderNumber={false}
                status={shownStatus(shown.status)}
                meta={['Today · 14:30', { text: 'US Store', emphasis: true }, CASHIER]}
                metaAccessory={<PosIcon size={18} className="text-muted-foreground" accessibilityLabel="POS Store" />}
                // Literals that agree with the fixture order's lines (watch 8280 of 9200; bottle 1260 of 1400 for 2), not computed.
                lineItems={[
                  { name: 'Dash Digital Watch', quantity: 1, sku: '24-MG02', unitPrice: '$82.80', originalUnitPrice: '$92.00', total: '$82.80', imageUrl: watchThumb },
                  { name: 'Affirm Water Bottle', quantity: 2, sku: '24-UG06', unitPrice: '$6.30', originalUnitPrice: '$7.00', total: '$12.60', imageUrl: bottleThumb },
                ]}
                feeLines={[{ name: 'Service fee', amount: '$2.00' }]}
                subtotal="$106.00"
                discount="-$10.60"
                couponCodes="SAVE10"
                shipping="$5.00"
                shippingMethod="Flat rate"
                fees="$2.00"
                tax={money(shown.taxMinor)}
                taxLines={shown.taxLines.map((line) => ({ label: line.label, amount: money(line.amountMinor) }))}
                total={money(shown.totalMinor)}
                // As in v2's order view, the store recorded these payments, so each shows as Captured and the order as Paid in full. The demo computes nothing.
                paymentSlot={<>
                  <View testID="order-detail-payments" className="gap-1">
                    <Text className="text-base font-semibold text-foreground">{shown.payments.length > 1 ? 'Payments' : 'Payment'}</Text>
                    {shown.payments.map((payment, index) => (
                      <View key={payment.id ?? index} testID={`order-detail-payment-${index}`} className="flex-row items-center justify-between gap-2 border-b border-border py-2">
                        <Text className="flex-1 text-base text-foreground">{payment.title ?? payment.method}</Text>
                        <Text className="text-sm tabular-nums text-foreground">{money(payment.amountMinor)}</Text>
                        <StatusBadge label="Captured" variant="ok" />
                      </View>
                    ))}
                    <Text testID="order-detail-paid-in-full" className="text-sm text-success">Paid in full</Text>
                  </View>
                  <Text className="pt-3 text-base font-semibold text-foreground">Taken on this till</Text>
                  <SalePayments order={tillSale} paymentMethods={defaultPaymentMethods()} offered till={TILL} cashier={{ id: '1', name: CASHIER }} onChange={changeMethod} />
                </>}
                // A host shows this list to a manager only.
                releasedPayments={[
                  { id: 'card-1', amount: '$50.00', reference: 'PAY-35895', name: 'Ana', time: 'Dec 2 at 14:31', reason: 'Reader offline' },
                  { id: 'card-2', amount: '$63.62', name: 'Ana', time: 'Dec 2 at 14:33', reason: 'Reader timed out' },
                ]}
                footerSlot={
                  <View className="gap-1">
                    <OrderCustomer order={shown} />
                    {refundNote ? <Text testID="order-detail-refund-note" className="text-sm text-foreground">{refundNote}</Text> : null}
                    {actionNote ? <Text testID="order-detail-action-note" className="text-sm text-foreground">{actionNote}</Text> : null}
                  </View>
                }
              />
            ),
          }, ...(edit.kind === 'none' ? [] : [{ value: 'edit', label: 'Edit', content: editContent }])]} />
          {copied ? <Text testID="order-detail-copied" className="px-4 py-2 text-xs text-muted-foreground">Copied to clipboard</Text> : null}
        </View>
      </ScrollView>
      {/* A stub: the demo sends nothing and keeps no refund, so a second refund starts from the same lines. */}
      <RefundModal
        open={refundOpen}
        onOpenChange={setRefundOpen}
        lines={shown.lines}
        refunds={[]}
        currency={shown.currency}
        orderReference={shown.reference}
        orderTotalMinor={shown.totalMinor}
        refundableShippingMinor={shown.shipping.reduce((sum, line) => sum + line.totalMinor + line.taxMinor, 0)}
        shippingLines={shown.shipping}
        orderTaxLines={shown.taxLines}
        online
        onConfirm={async (refund) => {
          await wait();
          setRefundOpen(false);
          setRefundNote(`Refunded ${money(refund.totalMinor)} (demo: nothing was sent)`);
        }}
      />
    </>
  );
}
