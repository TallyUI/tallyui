import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  createOrderBuilder, finalizeOrder, orderDraftSchema, posOrderCollection, reopenRefusedOrder, REOPEN_LINE_UNAVAILABLE,
  couponPricingBasis, REOPEN_LINE_UNAVAILABLE_DISCARD, REOPEN_LINE_UNAVAILABLE_CANCEL,
  TaxProvider, taxProviderProps, useSale, type Order, type PosOrder,
} from '@tallyui/pos';
import { useT } from '../i18n';
import en from '../i18n/locales/en/components.json';
import { Cart } from '../sale/cart';
import { saleErrorText } from '../sale/sale-error-text';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { pricing } from './sale-harness';

let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; pos_drafts: RxCollection }> | undefined;
afterEach(async () => { cleanup(); await db?.remove(); db = undefined; });

async function database() {
  db = await createRxDatabase({ name: `goneline${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema }, pos_drafts: { schema: orderDraftSchema } });
  return db;
}
let till: ReturnType<typeof useSale>;
const carries = { orderCreate: 12, cashRounding: true };
function Till({ drafts, methods, cart }: { drafts: RxCollection; methods: PaymentMethodDescriptor[]; cart: boolean }) {
  till = useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier', capabilities: carries, drafts });
  const tender = useTender(till, methods);
  return <>{cart ? <Cart sale={till} /> : null}<Tender sale={till} tender={tender} methods={methods} /></>;
}
const renderTill = (drafts: RxCollection, methods: PaymentMethodDescriptor[], cart: boolean) =>
  render(<TaxProvider {...taxProviderProps(pricing)}><Till drafts={drafts} methods={methods} cart={cart} /></TaxProvider>);
const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 250000 };
type VariantGone = NonNullable<Parameters<typeof reopenRefusedOrder>[1]['variantGone']>;
async function reopened(posOrder: PosOrder, variantGone: VariantGone, withoutCoupons = false) {
  const { pos_orders, order_drafts } = await database();
  await pos_orders.insert({ ...posOrder, syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
  const id = await reopenRefusedOrder(posOrder.id, { orders: pos_orders, drafts: order_drafts, sessions: undefined as never, taxContext, variantGone }, withoutCoupons ? { withoutCoupons: true } : undefined);
  return JSON.parse(String((await order_drafts.findOne(id).exec())!.data)) as Order;
}

const secondGone: VariantGone = (_productId, variantId) => variantId === 'navy';
async function resumeSale(variantGone: VariantGone, cart: boolean, coupon?: number) {
  const currency = 'EUR';
  const builder = createOrderBuilder({ currency, taxContext });
  const first = builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Shirt', unitPrice: { amount: 1000, currency } });
  builder.addLine({ productId: 'cap', variantId: 'navy', name: 'Cap', unitPrice: { amount: 500, currency } });
  if (coupon !== undefined) builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'save', lines: [{ lineId: first, amountMinor: coupon }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const draft = await reopened(finalizeOrder(builder.getSnapshot(), { capabilities: carries }), variantGone, coupon !== undefined);
  renderTill(db!.order_drafts, [paymentMethodOf('cash')], cart);
  await act(async () => { expect(await till.resume(draft.id)).toBeNull(); });
  act(() => till.startTender('cash'));
  return till.order.lineItems;
}
const mark = (id: string) => `cart-line-${id}-unavailable`;
const completeDisabled = () => screen.getByTestId('tender-complete').getAttribute('aria-disabled') === 'true';

it('N1: Cart marks only the line whose variant is gone', async () => {
  const [first, second] = await resumeSale(secondGone, true);
  expect(screen.getByTestId(mark(second.id)).textContent).toBe("No longer sold. Remove this item to finish the sale. If it can't be removed, ask a manager.");
  expect(screen.queryByTestId(mark(first.id))).toBeNull();
});

it('N2: Tender disables Complete on a settled sale and explains why', async () => {
  await resumeSale(secondGone, false);
  expect(till.order.balanceDueMinor).toBe(0);
  expect(completeDisabled()).toBe(true);
  expect(screen.getByTestId('tender-line-unavailable').textContent).toBe(en['pos_checkout.line_unavailable']);
  expect(en['pos_checkout.line_unavailable']).toBe(REOPEN_LINE_UNAVAILABLE);
});

it('N3: removing the gone line clears both notices and enables Complete', async () => {
  const [, second] = await resumeSale(secondGone, true);
  act(() => till.remove(second.id));
  expect(till.order.balanceDueMinor).toBe(0);
  expect(screen.queryByTestId('tender-line-unavailable')).toBeNull();
  expect(completeDisabled()).toBe(false);
  await waitFor(() => expect(screen.queryByTestId(mark(second.id))).toBeNull());
});

it('N4: when both variants are still sold, no notices appear and Complete stays enabled', async () => {
  await resumeSale(() => false, true);
  expect(screen.queryAllByTestId(/^cart-line-.*-unavailable$/)).toHaveLength(0);
  expect(screen.queryByTestId('tender-line-unavailable')).toBeNull();
  expect(completeDisabled()).toBe(false);
});

it('N5: saleErrorText translates the refusal through the checkout catalogue key', () => {
  const t = ((key: string) => `T:${key}`) as never;
  expect(saleErrorText(t, REOPEN_LINE_UNAVAILABLE)).toBe('T:pos_checkout.line_unavailable');
  expect(saleErrorText(renderHook(useT).result.current, REOPEN_LINE_UNAVAILABLE)).toBe(en['pos_checkout.line_unavailable']);
});

it('N6: Cart and Tender say discard when both lines are gone', async () => {
  const lines = await resumeSale(() => true, true);
  for (const line of lines) expect(screen.getByTestId(mark(line.id)).textContent).toBe(en['pos_cart.line_unavailable_discard']);
  expect(screen.getByTestId('tender-line-unavailable').textContent).toBe(en['pos_checkout.line_unavailable_discard']);
});

it('N7: Cart and Tender still say remove when a sold line remains', async () => {
  const [, second] = await resumeSale(secondGone, true);
  expect(screen.getByTestId(mark(second.id)).textContent).toBe(en['pos_cart.line_unavailable']);
  expect(screen.getByTestId('tender-line-unavailable').textContent).toBe(en['pos_checkout.line_unavailable']);
});

it('N8: saleErrorText translates the discard refusal through its checkout key', () => {
  const t = ((key: string) => `T:${key}`) as never;
  expect(saleErrorText(t, REOPEN_LINE_UNAVAILABLE_DISCARD)).toBe('T:pos_checkout.line_unavailable_discard');
  expect(saleErrorText(renderHook(useT).result.current, REOPEN_LINE_UNAVAILABLE_DISCARD)).toBe(en['pos_checkout.line_unavailable_discard']);
  expect(en['pos_checkout.line_unavailable_discard']).toBe(REOPEN_LINE_UNAVAILABLE_DISCARD);
});

it('N9: Cart and Tender say to cancel the new payment first', async () => {
  const [, second] = await resumeSale(secondGone, true, 100);
  act(() => { expect(till.addTender({ method: 'cash', amountMinor: till.order.balanceDueMinor })).not.toBeNull(); });
  expect(screen.getByTestId(mark(second.id)).textContent).toBe(en['pos_cart.line_unavailable_cancel']);
  expect(screen.getByTestId('tender-line-unavailable').textContent).toBe(en['pos_checkout.line_unavailable_cancel']);
});

it('N10: saleErrorText translates the cancel-payment refusal through its checkout key', () => {
  const t = ((key: string) => `T:${key}`) as never;
  expect(saleErrorText(t, REOPEN_LINE_UNAVAILABLE_CANCEL)).toBe('T:pos_checkout.line_unavailable_cancel');
  expect(saleErrorText(renderHook(useT).result.current, REOPEN_LINE_UNAVAILABLE_CANCEL)).toBe(en['pos_checkout.line_unavailable_cancel']);
  expect(en['pos_checkout.line_unavailable_cancel']).toBe(REOPEN_LINE_UNAVAILABLE_CANCEL);
});
