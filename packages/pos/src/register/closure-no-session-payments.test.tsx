import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { formatMoney, type OrderCreateEnvelope, type ServerCapabilities } from '@tallyui/core';
import { afterEach, assert, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, useParkedSales } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import type { Payment } from '../order/types';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import { reverseOnStore } from '../outbox/store-settlement';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { overpaidSessionClosed, REOPEN_SESSION_CLOSED, useSale } from '../sale/use-sale';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { carryUncheckedCards } from './carry-to-check';
import { registerCommandCollection } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { takingsByMethod } from './expected';
import { openSession } from './session-store';
import { useRegisterSession } from './use-register-session';

// ADR-107, the money table: a sale of 10.00 = 6.00 taken with no session known + 4.00 cash in S2, whose float is 100.00.
// Each row goes through the real completion and the real close, and its sent body is counted as the store counts it.
let registerId = 'register';
const storeKey = 'store', float = 10000;
const settings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(settings));
// A store that declares `paymentWithoutSession`. No connector does yet (ADR-107); the rest is what WooCommerce gives for plugin 2.0.12.
const declared: ServerCapabilities = {
  orderCreate: 14, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: true, coupons: true,
  taxExempt: true, lineTax: { none: true, classes: true }, register: 5, registerTakeOver: false,
  customLineFacts: { virtual: true, downloadable: true }, orderPay: true, paymentWithoutSession: 1, customerTaxIdsCopied: true,
};
const { paymentWithoutSession: _declared, ...undeclared } = declared;

let db: RxDatabase, sessionId: string;
beforeEach(async () => {
  registerId = 'register';
  db = await createRxDatabase({ name: 'nosession' + Math.random().toString(36).slice(2),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ sessions: registerSessionCreator(), movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, commands: registerCommandCollection(), drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  await ensureRegister(db.sessions, 'web');
});
afterEach(async () => { cleanup(); await db.remove(); });

async function open() {
  sessionId = (await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: float, countedFloatMinor: float,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 } })).id;
}
/** A till's sale. `session` undefined: this till knows of no open session. */
function sale(session: string | undefined, capabilities = declared) {
  const hook = renderHook((id: string | undefined) => useSale(settings, { registerId, cashierRef: 'cashier', capabilities,
    drafts: db.drafts, orders: db.pos_orders, ...(id !== undefined ? { session: { id, sessions: db.sessions } } : {}),
    onSaleCompleted: async (sold) => { await db.pos_orders.insert(sold); } }),
  { initialProps: session, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  const { result } = hook;
  return {
    result,
    know(id: string | undefined) { hook.rerender(id); },
    line() { act(() => { expect(result.current.addCustomLine({ name: 'Item', priceMinor: 1000 })).toHaveProperty('id'); }); },
    take(amountMinor: number, method: 'cash' | 'external' = 'cash') {
      act(() => { expect(result.current.addTender({ method, amountMinor })).toEqual(expect.any(String)); });
      return result.current.order.payments.at(-1)!;
    },
    async park() {
      const { id } = result.current.order;
      await act(async () => { expect(await result.current.park()).toBeNull(); });
      return id;
    },
    async resume(id: string) { await act(async () => { expect(await result.current.resume(id)).toBeNull(); }); },
    async finish(): Promise<PosOrder> {
      await act(async () => { await result.current.complete(); });
      expect(result.current.stage.kind, result.current.error ?? '').toBe('receipt');
      return (await db.pos_orders.findOne({ selector: { syncStatus: 'pending' } }).exec()).toMutableJSON();
    },
  };
}
/** The 6.00 taken with no session known, on a sale that is then parked. */
async function parkedPart(method: 'cash' | 'external' = 'cash', capabilities = declared, amountMinor = 600) {
  const till = sale(undefined, capabilities);
  till.line();
  const outside = till.take(amountMinor, method);
  expect(outside).toMatchObject({ noSessionRegisterId: registerId, takenAt: expect.any(String) });
  expect(outside).not.toHaveProperty('sessionId');
  return { id: await till.park(), outside };
}
/** The rest, 4.00 cash in the open session. */
async function finishPart(id: string, capabilities = declared) {
  const till = sale(sessionId, capabilities);
  await till.resume(id);
  till.take(400);
  return till.finish();
}
/** The 4.00 in S2 first, then the 6.00 while the till knows no session, completed in S2. */
async function outsideLast() {
  const till = sale(sessionId);
  till.line();
  till.take(400);
  till.know(undefined);
  const outside = till.take(600);
  expect(outside).toMatchObject({ noSessionRegisterId: registerId });
  till.know(sessionId);
  return { outside, saved: await till.finish() };
}

async function register(capabilities = declared) {
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.sessions, movements: db.movements, closures: db.closures, orders: db.pos_orders, commands: db.commands,
    register: db.sessions, drafts: db.drafts, liveSale: null, currency: 'EUR', capabilities,
    storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' }, timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false,
  }));
  await waitFor(() => expect(result.current.session?.id).toBe(sessionId));
  return result;
}
type Register = Awaited<ReturnType<typeof register>>;
async function close(result: Register) {
  const id = result.current.session!.id;
  await act(async () => { await result.current.actions.closeSession({ counted: { cash: float } }); });
  const { till_expected, period_sales_total_minor, perpetual_sales_total_minor, breakdowns } = (await db.closures.findOne(id).exec()).toJSON();
  return { expected: till_expected, takings: breakdowns.payment_methods, sales: period_sales_total_minor,
    running: perpetual_sales_total_minor, list: breakdowns.taken_outside_session };
}
/** What the report of the session just closed says of its sales and of the cash counted, which is the float. */
async function countsOf() {
  const { variance, breakdowns } = (await db.closures.findOne(sessionId).exec()).toJSON();
  return { sales: breakdowns.transaction_count, variance };
}
async function next(result: Register) {
  await act(async () => { await result.current.actions.openSession({ expectedFloatMinor: float, countedFloatMinor: float }); });
  await waitFor(() => {
    expect(result.current.saleSession?.id).toEqual(expect.any(String));
    expect(result.current.saleSession!.id).not.toBe(sessionId);
  });
  sessionId = result.current.saleSession!.id;
}

type Sent = OrderCreateEnvelope['payload'];
const send = (order: PosOrder): Sent => toOrderCreateEnvelope(order, 'device', 1, { maxVersion: declared.orderCreate }).payload;
/** The store's drawer: plugin 2.0.12 counts a payment in the session its order names, and none that is sent with `noSession`. */
const storeCash = (...sent: Sent[]) => sent.flatMap((order) => order.sessionId === sessionId ? order.payments : [])
  .reduce((sum, payment) => sum + (payment.method === 'cash' && !payment.noSession ? payment.amountMinor : 0), float);
const cashTakings = (sales_minor: number) => ({ cash: { sales_minor, refunds_minor: 0 } });
const named = (payment: Payment, sale_id: string, extra: Record<string, unknown> = {}) => ({ payment_id: payment.id, sale_id,
  method: payment.method, amount_minor: payment.amountMinor, taken_at: payment.takenAt, counted: false, ...extra });
const inSales = { in_sales: true };
type Closed = Awaited<ReturnType<typeof close>>;
/** The reader's sum: the takings of every method plus the lines that say "In the sales total". */
const addsUp = ({ takings, list }: Closed) => Object.values(takings as Record<string, { sales_minor: number }>).reduce((sum, row) => sum + row.sales_minor, 0)
  + ((list ?? []) as { in_sales?: true; amount_minor: number }[]).reduce((sum, row) => sum + (row.in_sales ? row.amount_minor : 0), 0);

it('PW2 taken before S2 opened and completed in S2: named, not counted, in the sales total', async () => {
  const { id, outside } = await parkedPart();
  await open();
  const saved = await finishPart(id), body = send(saved);
  expect(saved.payments[0]).toMatchObject({ id: outside.id, sentWithoutSession: true });
  expect(saved.payments[1]).not.toHaveProperty('sentWithoutSession');
  expect(body.sessionId).toBe(sessionId);
  expect(body.payments.map((payment) => payment.noSession)).toEqual([true, undefined]);
  const one = await close(await register());
  expect(one).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000, list: [named(outside, saved.saleId!, inSales)] });
  expect(addsUp(one)).toBe(one.sales);
  expect(await countsOf()).toEqual({ sales: 1, variance: { cash: -400 } });
  expect(storeCash(body)).toBe(10400);
});

it('PW2b the same with the payment without a session recorded last', async () => {
  await open();
  const { outside, saved } = await outsideLast(), body = send(saved);
  expect(body.sessionId).toBe(sessionId);
  expect(body.payments.map((payment) => [payment.amountMinor, payment.noSession])).toEqual([[400, undefined], [600, true]]);
  expect(await close(await register())).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000,
    list: [named(outside, saved.saleId!, inSales)] });
  expect(storeCash(body)).toBe(10400);
});

it('PW3 S2 was open but the till did not know, and the sale stays parked: named, counted nowhere', async () => {
  await open();
  const { id, outside } = await parkedPart();
  expect(await close(await register())).toEqual({ expected: { cash: 10000 }, takings: {}, sales: 0, running: 0, list: [named(outside, id)] });
  expect(storeCash()).toBe(10000);
});

it('PW4 as PW3, then completed in S2: named, not counted, in the sales total', async () => {
  await open();
  const { id, outside } = await parkedPart();
  const saved = await finishPart(id);
  expect(await close(await register())).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000,
    list: [named(outside, saved.saleId!, inSales)] });
  expect(storeCash(send(saved))).toBe(10400);
});

it('PW5 as PW3, then discarded in S2 with the cash given back: named as discarded, counted nowhere', async () => {
  await open();
  const { id, outside } = await parkedPart();
  const { result: parked } = renderHook(() => useParkedSales(db.drafts));
  await act(async () => { await parked.current.discardWithApproval(id, { sessionId, approvedBy: 'mgr' }); });
  expect(await close(await register())).toEqual({ expected: { cash: 10000 }, takings: {}, sales: 0, running: 0, list: [named(outside, id, { discarded: true })] });
  expect(storeCash()).toBe(10000);
});

it('PW7 taken while S1 was being counted, completed in S2 whose float holds it: S2 lists it again, now in its sales total', async () => {
  await open();
  const result = await register(), { id, outside } = await parkedPart();
  expect(await close(result)).toEqual({ expected: { cash: 10000 }, takings: {}, sales: 0, running: 0, list: [named(outside, id)] });
  await next(result);
  const saved = await finishPart(id);
  expect(await close(result)).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000,
    list: [named(outside, saved.saleId!, inSales)] });
  expect(storeCash(send(saved))).toBe(10400);
});

it('PW8 the 6.00 by card: no card takings, the card payment is named', async () => {
  const { id, outside } = await parkedPart('external');
  await open();
  const saved = await finishPart(id), body = send(saved);
  expect(body.sessionId).toBe(sessionId);
  expect(body.payments.map((payment) => [payment.method, payment.noSession])).toEqual([['external', true], ['cash', undefined]]);
  expect(await close(await register())).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000,
    list: [named(outside, saved.saleId!, inSales)] });
  expect(storeCash(body)).toBe(10400);
});

it('PW9 the whole sale taken without a session, completed in S2: no takings, all of it on the line and in the sales total', async () => {
  const till = sale(undefined);
  till.line();
  const outside = till.take(1000), id = await till.park();
  await open();
  const here = sale(sessionId);
  await here.resume(id);
  const saved = await here.finish(), body = send(saved);
  expect(body.sessionId).toBe(sessionId);
  expect(body.payments.map((payment) => payment.noSession)).toEqual([true]);
  const one = await close(await register());
  expect(one).toEqual({ expected: { cash: 10000 }, takings: {}, sales: 1000, running: 1000, list: [named(outside, saved.saleId!, inSales)] });
  expect(addsUp(one)).toBe(one.sales);
  expect(await countsOf()).toEqual({ sales: 1, variance: { cash: 0 } });
  expect(storeCash(body)).toBe(10000);
});

it('PW10 a store that does not declare it keeps the old figures: counted by both', async () => {
  const { id, outside } = await parkedPart('cash', undeclared);
  await open();
  const saved = await finishPart(id, undeclared), body = send(saved);
  for (const payment of saved.payments) expect(payment).not.toHaveProperty('sentWithoutSession');
  for (const payment of body.payments) expect(payment).not.toHaveProperty('noSession');
  expect(await close(await register(undeclared))).toEqual({ expected: { cash: 11000 }, takings: cashTakings(1000), sales: 1000, running: 1000,
    list: [named(outside, saved.saleId!, { counted: true })] });
  expect(storeCash(body)).toBe(11000);
});

it('PW11 completed before the update, so stored without the fact: counted by both', async () => {
  const { id, outside } = await parkedPart();
  await open();
  const { id: orderId } = await finishPart(id);
  const doc = await db.pos_orders.findOne(orderId).exec();
  await doc.incrementalModify((data: PosOrder) => ({ ...data, payments: data.payments.map(({ sentWithoutSession: _fact, ...payment }) => payment) }));
  const saved: PosOrder = (await db.pos_orders.findOne(orderId).exec()).toMutableJSON(), body = send(saved);
  for (const payment of body.payments) expect(payment).not.toHaveProperty('noSession');
  expect(await close(await register())).toEqual({ expected: { cash: 11000 }, takings: cashTakings(1000), sales: 1000, running: 1000,
    list: [named(outside, saved.saleId!, { counted: true })] });
  expect(storeCash(body)).toBe(11000);
});

/** Row 2 as the store refused it. Only a sale with a coupon can be reopened after its session closed. */
async function refusedSale({ coupon = false, capabilities = declared, method = 'cash' }: { coupon?: boolean; capabilities?: ServerCapabilities; method?: 'cash' | 'external' } = {}) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const lineId = builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: coupon ? 1100 : 1000, currency: 'EUR' } });
  if (coupon) builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'save', lines: [{ lineId, amountMinor: 100 }] }]]) });
  const takenAt = new Date().toISOString();
  builder.addPayment({ method, amountMinor: 600, takenAt, noSessionRegisterId: registerId });
  builder.addPayment({ method: 'cash', amountMinor: 400, takenAt, sessionId });
  const saved: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId, syncStatus: 'rejected',
    error: { code: coupon ? 'coupon_invalid' : 'total_mismatch', message: 'Refused' } };
  await db.pos_orders.insert(saved);
  return { saved, outside: saved.payments[0] };
}
const reopen = (id: string, capabilities = declared, variantGone?: (productId: string) => boolean) => reopenRefusedOrder(id, {
  orders: db.pos_orders, sessions: db.sessions, drafts: db.drafts, closures: db.closures, capabilities, taxContext, ...(variantGone ? { variantGone } : {}) });
async function finishAgain(id: string, capabilities = declared) {
  const till = sale(sessionId, capabilities);
  await till.resume(id);
  return till.finish();
}

it.each([['PW12', declared], ['PW47 at a store that no longer declares it,', undeclared]] as const)(
  '%s refused, reopened after S2 closed and completed in S3: the 6.00 never enters S3 and is named once', async (_, later) => {
    await open();
    const { saved, outside } = await refusedSale({ coupon: true });
    const result = await register();
    expect(await close(result)).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000,
      list: [named(outside, saved.saleId!, inSales)] });
    await next(result);
    const again = await finishAgain(await reopen(saved.id, later), later);
    expect(again.payments.map(({ id, sentWithoutSession }) => [id, sentWithoutSession]))
      .toEqual([[saved.payments[0].id, true], [saved.payments[1].id, undefined]]);
    const body = send(again);
    expect(body.payments.map((payment) => payment.noSession)).toEqual([true, undefined]);
    // The sale is in S2's closed report, so it names no session, and S3 holds none of it.
    expect(body.sessionId).toBeUndefined();
    expect(await close(result)).toEqual({ expected: { cash: 10000 }, takings: {}, sales: 0, running: 1000, list: undefined });
  });

it.each([['confirms', 'captured', 0, 1000], ['refuses', 'failed', -600, 400]] as const)(
  'PW44 refused, reopened after S2 closed and completed in S3, the 6.00 by a card the store %s after S3: on the list of S3, then corrected once', async (_, state, net, sum) => {
    await open();
    const { saved, outside } = await refusedSale({ coupon: true, method: 'external' }), result = await register();
    const two = await close(result);
    expect(two).toMatchObject({ sales: 1000, list: [named(outside, saved.saleId!, inSales)] });
    const counted = sessionId;
    await next(result);
    const again = await finishAgain(await reopen(saved.id));
    // The second order joins no session, and neither does its card: only the line in the report of S2 says who sold it.
    expect(again).toMatchObject({ countedInClosureOf: counted });
    expect(again).not.toHaveProperty('sessionId');
    const answer = (patch: Partial<PosOrder>) => patchOrder(again.id, (data) => ({ ...data, syncStatus: 'applied', serverRefs: { orderId: '1', totalMinor: 1000 }, ...patch }));
    await answer({ warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: outside.id, paymentIntentId: 'pi' }] });
    await carryUncheckedCards({ orders: db.pos_orders, closures: db.closures, registerId, sessionId });
    const three = await close(result);
    expect((await breakdowns(sessionId)).cards_to_check).toEqual({ count: 1, amount_minor: 600,
      carried: [expect.objectContaining({ order_id: again.id, payment_id: outside.id, session_id: counted, closure_number: 1, amount_minor: 600 })] });
    await next(result);
    const at = new Date().toISOString();
    await answer(state === 'captured' ? { paymentOutcomes: [{ paymentId: outside.id, at, state }], captureChangedAt: at }
      : { warnings: [{ code: 'payment_capture_failed', clientPaymentId: outside.id, paymentIntentId: 'pi', holdReleased: false }], captureChangedAt: at });
    const four = await close(result), late = (await breakdowns(sessionId)).late_card_payments as { net_minor: number } | undefined;
    expect(late?.net_minor ?? 0).toBe(net);
    await next(result);
    const five = await close(result);
    expect((await breakdowns(sessionId)).late_card_payments).toBeUndefined();
    expect(two.sales + three.sales + four.sales + net + five.sales).toBe(sum);
  });

it.each([['', declared], [' at a store that no longer declares it', undeclared]] as const)('PW12b reopened while S2 is open and completed in S3%s: S2 holds the whole 10.00, S3 nothing', async (_, later) => {
  await open();
  const { saved, outside } = await refusedSale(), result = await register();
  const id = await reopen(saved.id, later);
  // S2 holds the 10.00: 4.00 in its takings and 6.00 on its line. The refused order is still S2's when S2 closes.
  const two = await close(result);
  expect(two).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000, list: [named(outside, saved.saleId!, inSales)] });
  await next(result);
  const again = await finishAgain(id, later);
  expect(again).toMatchObject({ sessionId, payments: [{ id: outside.id, sentWithoutSession: true }, { id: saved.payments[1].id }] });
  // Said to the store as the first time, whatever it declares now: S2's report has left the 6.00 out of its cash.
  expect(send(again).payments.map((payment) => payment.noSession)).toEqual([true, undefined]);
  // S3 completed it, but S2's report has the 6.00 with in_sales, and the 4.00 names S2.
  const three = await close(result);
  expect(three).toEqual({ expected: { cash: 10000 }, takings: {}, sales: 0, running: 1000, list: undefined });
  expect(two.sales + three.sales).toBe(1000);
});

// The count of S3's own late line: S3 left the unconfirmed sale out, so a confirmation after its close adds it.
it.each([
  ['fails while S3 is open', 'failed', false, [-600, undefined], [0, undefined]],
  ['is confirmed while S3 is open', 'captured', false, [undefined, undefined], [undefined, undefined]],
  ['fails after S3 closed', 'failed', true, [undefined, -600], [undefined, 0]],
  ['is confirmed after S3 closed', 'captured', true, [undefined, 0], [undefined, 1]],
] as const)('PW50 reopened while S2 is open and completed in S3, the 6.00 by a card that %s: corrected against the report of S2', async (_, state, late, nets, counts) => {
  await open();
  const { saved, outside } = await refusedSale({ method: 'external' }), result = await register(), s2 = sessionId;
  const id = await reopen(saved.id), two = await close(result);
  expect(two).toMatchObject({ sales: 1000, list: [named(outside, saved.saleId!, inSales)] });
  await next(result);
  const again = await finishAgain(id), s3 = sessionId;
  expect(again).toMatchObject({ sessionId: s3 });
  await patchOrder(again.id, (data) => ({ ...data, syncStatus: 'applied', serverRefs: { orderId: '1', totalMinor: 1000 },
    warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: outside.id, paymentIntentId: 'pi' }] }));
  const answer = () => patchOrder(again.id, (data) => {
    const at = new Date().toISOString();
    return { ...data, captureChangedAt: at, paymentOutcomes: [state === 'failed' ? { paymentId: outside.id, at, state, holdReleased: false } : { paymentId: outside.id, at, state }] };
  });
  if (!late) await answer();
  const three = await close(result);
  await next(result);
  if (late) await answer();
  const four = await close(result), after = [await breakdowns(s3), await breakdowns(sessionId)];
  const from = { session_id: s2, closure_number: 1, order_id: again.id, payment_id: outside.id };
  const lines = after.map((row) => row.late_card_payments as { net_minor: number; sale_count: number; lines: unknown[] } | undefined);
  expect(lines.map((row) => row?.net_minor)).toEqual(nets);
  expect(lines.map((row) => row?.sale_count)).toEqual(counts);
  for (const row of lines) if (row) expect(row.lines).toEqual([expect.objectContaining(from)]);
  expect(after.map((row) => row.cards_to_check)).toEqual([late ? { count: 1, amount_minor: 600, carried: [expect.objectContaining({ ...from, amount_minor: 600 })] } : undefined, undefined]);
  expect(two.sales + three.sales + four.sales + lines.reduce((sum, row) => sum + (row?.net_minor ?? 0), 0)).toBe(state === 'failed' ? 400 : 1000);
});

it('PW38 reopened and completed again in the same S2 at a store that no longer declares it: S2 has it once, still not in its cash', async () => {
  await open();
  const { saved, outside } = await refusedSale(), result = await register();
  const again = await finishAgain(await reopen(saved.id, undeclared), undeclared);
  expect(send(again).payments.map((payment) => payment.noSession)).toEqual([true, undefined]);
  const one = await close(result);
  expect(one).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000, list: [named(outside, again.saleId!, inSales)] });
  expect(await countsOf()).toEqual({ sales: 1, variance: { cash: -400 } });
});

it('PW40 the refused sale is money S2 holds for no order on the store: the 4.00, not the 6.00', async () => {
  await open();
  const { saved } = await refusedSale();
  expect({ ...takingsByMethod([saved], sessionId) }).toEqual({ cash: { amountMinor: 400, count: 1 } });
  await close(await register());
  expect((await db.closures.findOne(sessionId).exec()).toJSON().breakdowns.held_payments)
    .toEqual([{ clientPaymentId: saved.payments[1].id, method: 'cash', amountMinor: 400 }]);
});

// Row G. A guard: the card names S2 itself, on main as well.
it('PW58 at a store that does not declare it, refused, reopened after S2 closed and completed in S3, its card refused after S3: taken off S2 once, as on main', async () => {
  await open();
  const { saved, outside } = await refusedSale({ coupon: true, capabilities: undeclared, method: 'external' }), result = await register(undeclared), s2 = sessionId;
  expect((await close(result)).sales).toBe(1000);
  await next(result);
  const again = await finishAgain(await reopen(saved.id, undeclared), undeclared);
  expect(again).toMatchObject({ countedInClosureOf: s2 });
  // The store was never told that no session holds the card, so reopening counts it in the session of its order.
  expect(again.payments[0]).toMatchObject({ id: outside.id, sessionId: s2 });
  expect(again.payments[0]).not.toHaveProperty('sentWithoutSession');
  const answer = (warning: NonNullable<PosOrder['warnings']>[number], patch: Partial<PosOrder> = {}) => patchOrder(again.id, (data) => ({ ...data, syncStatus: 'applied',
    serverRefs: { orderId: '1', totalMinor: 1000 }, warnings: [warning], ...patch }));
  await answer({ code: 'payment_capture_uncertain', clientPaymentId: outside.id, paymentIntentId: 'pi' });
  await carryUncheckedCards({ orders: db.pos_orders, closures: db.closures, registerId, sessionId });
  expect((await close(result)).sales).toBe(0);
  expect((await breakdowns(sessionId)).cards_to_check).toMatchObject({ count: 1, amount_minor: 600, carried: [{ payment_id: outside.id, session_id: s2, closure_number: 1 }] });
  await next(result);
  await answer({ code: 'payment_capture_failed', clientPaymentId: outside.id, paymentIntentId: 'pi', holdReleased: false }, { captureChangedAt: new Date().toISOString() });
  await close(result);
  expect((await breakdowns(sessionId)).late_card_payments).toMatchObject({ net_minor: -600, lines: [{ session_id: s2, payment_id: outside.id, amount_minor: -600 }] });
  await next(result);
  await close(result);
  expect((await breakdowns(sessionId)).late_card_payments).toBeUndefined();
});

it('PW49 counted in S2 because the store did not declare it, then completed in S3 at one that does: not added to S3 again', async () => {
  await open();
  const { saved, outside } = await refusedSale({ capabilities: undeclared }), result = await register();
  const id = await reopen(saved.id);
  expect(await close(result)).toEqual({ expected: { cash: 11000 }, takings: cashTakings(1000), sales: 1000, running: 1000,
    list: [named(outside, saved.saleId!, { counted: true })] });
  const counted = sessionId;
  await next(result);
  const again = await finishAgain(id);
  expect(again.payments[0]).toMatchObject({ id: outside.id, sessionId: counted });
  expect(again.payments[0]).not.toHaveProperty('sentWithoutSession');
  expect(await close(result)).toEqual({ expected: { cash: 10000 }, takings: {}, sales: 0, running: 1000, list: undefined });
});

/** The store refuses a stored sale; every hook is unmounted, so no cart holds it. */
async function refuse(saved: PosOrder, code: string, line: Partial<PosOrder['lines'][number]>) {
  cleanup();
  await (await db.pos_orders.findOne(saved.id).exec()).incrementalPatch({ syncStatus: 'rejected', error: { code, message: 'Refused' },
    lines: saved.lines.map(({ custom: _custom, ...rest }) => ({ ...rest, ...line })) });
}

it('PW13 row 2, refused and discarded with all the money handed back in S2: the drawer expects its float', async () => {
  const { id } = await parkedPart();
  await open();
  const saved = await finishPart(id);
  await refuse(saved, 'unknown_variant', { productId: 'gone', variantId: 'gone' });
  const till = sale(sessionId);
  await till.resume(await reopen(saved.id, declared, (productId) => productId === 'gone'));
  await act(async () => { expect(await till.result.current.discardAndPayBack()).toBeNull(); });
  // Both payments go to 0, so S2 counts neither: 100.00, as before this change. The real drawer is 100.00 + 4.00 - 10.00 = 94.00:
  // the 6.00 that no session holds was handed back out of S2. 6.00 off, before and after.
  const { expected, sales, list } = await close(await register());
  expect({ expected, sales, list }).toEqual({ expected: { cash: 10000 }, sales: 0, list: undefined });
});

it.each([
  // The 3.00 comes off the last cash payment. That is the 4.00 of S2, so 1.00 stays in S2: 101.00, the real drawer
  // (100.00 + 4.00 - 3.00). Before this change: 107.00.
  ['first', 10100, 100, [600, 100]],
  // It comes off the 6.00, which S2 does not count, so S2 keeps its 4.00: 104.00, 3.00 over the real 101.00. Before: 107.00.
  ['last', 10400, 400, [400, 300]],
] as const)('PW14 row 2, refused and completed again in S2 at 7.00, the payment without a session recorded %s', async (place, cash, takings, amounts) => {
  let saved: PosOrder;
  if (place === 'first') {
    const { id } = await parkedPart();
    await open();
    saved = await finishPart(id);
  } else {
    await open();
    saved = (await outsideLast()).saved;
  }
  await refuse(saved, 'total_mismatch', { productId: 'item', unitPriceMinor: 700, netMinor: 700 });
  const again = await finishAgain(await reopen(saved.id)), body = send(again);
  expect(again.totalMinor).toBe(700);
  expect(again.payments.map((payment) => payment.amountMinor)).toEqual(amounts);
  const outside = again.payments[place === 'first' ? 0 : 1] as Payment;
  expect(outside).toMatchObject({ sentWithoutSession: true });
  expect(await close(await register())).toEqual({ expected: { cash }, takings: cashTakings(takings), sales: 700, running: 700,
    list: [named(outside, again.saleId!, inSales)] });
  expect(storeCash(body)).toBe(cash);
});

/** The panel's "Session sales", once it has read this session's one sale (from the same snapshot). */
async function panelSales(result: Register) {
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  return result.current.terms!.sessionSalesMinor;
}
const breakdowns = async (id: string) => (await db.closures.findOne(id).exec()).toMutableJSON().breakdowns;
const patchOrder = async (id: string, change: (data: PosOrder) => PosOrder) => { await (await db.pos_orders.findOne(id).exec()).incrementalModify(change); };

it('PW32 and PW48 row G: sold by S2 on R1, refused, reopened and completed in S3 on R2: the two reports hold the 10.00 once', async () => {
  await open();
  const { saved, outside } = await refusedSale(), first = await register(), id = await reopen(saved.id);
  const two = await close(first);
  expect(two).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000, running: 1000, list: [named(outside, saved.saleId!, inSales)] });
  cleanup();
  registerId = 'second';
  await open();
  const again = await finishAgain(id), second = await register();
  expect(again).toMatchObject({ sessionId, payments: [{ id: outside.id, sentWithoutSession: true }, { id: saved.payments[1].id }] });
  expect(await panelSales(second)).toBe(0);
  const three = await close(second);
  expect(three).toEqual({ expected: { cash: 10000 }, takings: {}, sales: 0, running: 0, list: undefined });
  expect(two.sales + three.sales).toBe(1000);
});

it.each([['row F', 600], ['row 9, all of it without a session', 1000]] as const)('PW33 %s: the panel shows the sales total of the report closed right after', async (_, amount) => {
  const { id } = await parkedPart('cash', declared, amount);
  await open();
  await (amount === 600 ? finishPart(id) : finishAgain(id));
  const result = await register();
  expect(await panelSales(result)).toBe(1000);
  expect(result.current.expected).toEqual({ cash: amount === 600 ? 10400 : 10000 });
  expect((await close(result)).sales).toBe(1000);
});

it('PW34 a card sent without a session and owed back on the terminal: a reminder of the session that sold it', async () => {
  const { id, outside } = await parkedPart('external');
  await open();
  const saved = await finishPart(id);
  await patchOrder(saved.id, (data) => ({ ...data, payments: data.payments.map((payment) => payment.id === outside.id
    ? { ...payment, paidBackMinor: 100, paidBackKind: 'terminal_refund_owed' as const } : payment) }));
  const result = await register();
  await waitFor(() => expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 1, amountMinor: 100 }));
  const two = await close(result);
  expect({ expected: two.expected, takings: two.takings, sales: two.sales }).toEqual({ expected: { cash: 10400 }, takings: cashTakings(400), sales: 1000 });
  expect((await breakdowns(sessionId)).terminal_refunds_owed).toEqual({ count: 1, amount_minor: 100 });
});

it.each([
  ['PW35 unconfirmed before S2 closed: S2 lists it, and the next opening does not carry it', true, [1, 0]],
  ['PW36 and PW46 unconfirmed only after the report of S2: carried, and listed by S3 alone', false, [0, 1]],
] as const)('%s', async (_, before, listed) => {
  const { id, outside } = await parkedPart('external');
  await open();
  const saved = await finishPart(id), result = await register(), s2 = sessionId;
  const unconfirmed = () => patchOrder(saved.id, (data) => ({ ...data, syncStatus: 'applied', serverRefs: { orderId: '1', totalMinor: 1000 },
    warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: outside.id, paymentIntentId: 'pi' }] }));
  if (before) await unconfirmed();
  expect((await close(result)).sales).toBe(before ? 400 : 1000);
  if (!before) await unconfirmed();
  await next(result);
  await carryUncheckedCards({ orders: db.pos_orders, closures: db.closures, registerId, sessionId });
  expect((await db.pos_orders.findOne(saved.id).exec()).toJSON().toCheckSessionId).toBe(before ? undefined : sessionId);
  expect((await close(result)).sales).toBe(0);
  const cards = [(await breakdowns(s2)).cards_to_check, (await breakdowns(sessionId)).cards_to_check] as ({ count: number } | undefined)[];
  expect(cards.map((row) => row?.count ?? 0)).toEqual(listed);
  // PW46: the report that takes the card over names the report that sold it.
  expect(cards[1]).toEqual(before ? undefined : { count: 1, amount_minor: 600, carried: [expect.objectContaining({ order_id: saved.id, payment_id: outside.id, session_id: s2, closure_number: 1, amount_minor: 600 })] });
});

it('PW37 paid on the order\'s web page: never sent as without a session, and in the takings of S2', async () => {
  await open();
  const { saved } = await refusedSale();
  await patchOrder(saved.id, ({ error: _error, ...data }) => {
    const applied = applyOrderPayRecord({ ...data, payments: [], syncStatus: 'applied', serverRefs: { orderId: '1', totalMinor: 1000 } }, {
      attemptId: 'attempt', saleId: saved.saleId!, storeOrderId: '1', currency: 'EUR', paidAt: new Date().toISOString(),
      readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000, drawerMinor: 0,
      payments: [{ id: 'p1', method: 'stripe', title: 'Card (Stripe)', amountMinor: 1000, drawer: false }],
    }, { registerId, openSessionId: sessionId });
    assert(applied.kind === 'applied');
    return applied.order;
  });
  const { payments }: PosOrder = (await db.pos_orders.findOne(saved.id).exec()).toMutableJSON();
  expect(payments).toHaveLength(1);
  expect(payments[0]).not.toHaveProperty('sentWithoutSession');
  expect(await close(await register())).toEqual({ expected: { cash: 10000 },
    takings: { 'external:stripe': { sales_minor: 1000, refunds_minor: 0, name: 'Card (Stripe)' } }, sales: 1000, running: 1000, list: undefined });
});

const eight = { productId: 'item', unitPriceMinor: 800, netMinor: 800 };
/** 10.00 without a session, completed in S2, refused and reopened while S2 is open. S2 stays open. */
async function refusedOnce(method: 'cash' | 'external' = 'cash') {
  const { id, outside } = await parkedPart(method, declared, 1000);
  await open();
  const first = await finishAgain(id);
  await refuse(first, 'total_mismatch', { productId: 'item' });
  return { outside, s2: sessionId, id: await reopen(first.id) };
}
/** Completed again in the open session, refused there, reopened and made 8.00. */
async function refusedTwice(id: string) {
  const again = await finishAgain(id);
  expect(again).toMatchObject({ sessionId, totalMinor: 1000 });
  await refuse(again, 'total_mismatch', eight);
  return reopen(again.id);
}
/** Completing at 8.00 in the open session is refused: nothing is stored, and the sale stays with its 10.00. */
async function expectRefused(id: string, outside: Payment) {
  const till = sale(sessionId);
  await till.resume(id);
  expect(till.result.current.order.totalMinor).toBe(800);
  const stored = await db.pos_orders.count().exec();
  await act(async () => { await till.result.current.complete(); });
  expect(till.result.current.error).toBe(overpaidSessionClosed(formatMoney({ amount: 200, currency: 'EUR' })!));
  expect(till.result.current.stage.kind).not.toBe('receipt');
  expect(await db.pos_orders.count().exec()).toBe(stored);
  expect(till.result.current.order.payments).toEqual([expect.objectContaining({ id: outside.id, amountMinor: 1000 })]);
}

it.each([['PW62 row A, in cash', 'cash'], ['PW63 row B, by card', 'external']] as const)(
  '%s: refused in S2 and again in S3, made 8.00 in S3: S3 pays nothing back, since the report of S2 sold the 10.00', async (_, method) => {
    const { outside, s2, id } = await refusedOnce(method), result = await register();
    expect(await close(result)).toMatchObject({ sales: 1000, list: [named(outside, expect.any(String), inSales)] });
    await next(result);
    expect(sessionId).not.toBe(s2);
    await expectRefused(await refusedTwice(id), outside);
  });

it('PW64 row C, both refusals and the 8.00 in S2: completed, and S2 sells 8.00', async () => {
  const { id } = await refusedOnce(), saved = await finishAgain(await refusedTwice(id));
  expect(saved).toMatchObject({ sessionId, totalMinor: 800 });
  expect((await close(await register())).sales).toBe(800);
});

it('PW65 row D, the second refusal in T on R2 while S2 is open on R1: T pays nothing back', async () => {
  const { outside, s2, id } = await refusedOnce();
  registerId = 'second';
  await open();
  await expectRefused(await refusedTwice(id), outside);
  expect((await db.sessions.findOne(s2).exec()).toJSON().status).toBe('open');
});

it.each([
  ['PW66 row E, R1 opens after the report of T: T lists the card, R1 does not', false, [1, 0]],
  ['PW67 row F, R1 opens before the report of T: R1 lists the card, T does not', true, [0, 1]],
] as const)('%s', async (_, before, listed) => {
  await open();
  const { saved, outside } = await refusedSale({ method: 'external' }), id = await reopen(saved.id);
  expect((await close(await register())).sales).toBe(1000);
  cleanup();
  registerId = 'second';
  await open();
  const again = await finishAgain(id), t = sessionId;
  expect(again).toMatchObject({ sessionId: t, payments: [{ id: outside.id, sentWithoutSession: true }, {}] });
  await patchOrder(again.id, (data) => ({ ...data, syncStatus: 'applied', serverRefs: { orderId: '1', totalMinor: 1000 },
    warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: outside.id, paymentIntentId: 'pi' }] }));
  const at = async (on: string, session?: string) => {
    cleanup();
    registerId = on;
    if (session === undefined) await open(); else sessionId = session;
    return sessionId;
  };
  let r1: string | undefined;
  if (before) {
    r1 = await at('register');
    await carryUncheckedCards({ orders: db.pos_orders, closures: db.closures, registerId, sessionId });
    await at('second', t);
  }
  await close(await register());
  r1 = await at('register', r1);
  await close(await register());
  const cards = [(await breakdowns(t)).cards_to_check, (await breakdowns(r1)).cards_to_check] as ({ count: number } | undefined)[];
  expect(cards.map((row) => row?.count ?? 0)).toEqual(listed);
});

it('PW71 every session that completed the sale stays with the payment: saved, restored, stored and reopened again in S3', async () => {
  const { s2, id } = await refusedOnce(), result = await register();
  await close(result);
  await next(result);
  const till = sale(sessionId);
  await till.resume(id);
  expect(till.result.current.order.payments[0].soldInSessionIds).toEqual([s2]);
  await till.park();
  const again = await finishAgain(id);
  expect(again).toMatchObject({ sessionId, payments: [{ sentWithoutSession: true, soldInSessionIds: [s2] }] });
  expect(sessionId).not.toBe(s2);
  await refuse(again, 'total_mismatch', { productId: 'item' });
  const last = sale(sessionId);
  await last.resume(await reopen(again.id));
  expect(last.result.current.order.payments[0].soldInSessionIds).toEqual([s2, sessionId]);
});

it('PW93 a sale completed twice in the same session holds that session once', async () => {
  const { s2, id } = await refusedOnce(), twice = await refusedTwice(id), till = sale(s2);
  await till.resume(twice);
  expect(till.result.current.order.payments[0].soldInSessionIds).toEqual([s2]);
});

/** Completed again in the open session and refused there because its only line is gone, then reopened: the sale whose discard pays all of it back. `move` runs before it is resumed. */
async function refusedGone(id: string, move = async () => {}) {
  const again = await finishAgain(id);
  expect(again).toMatchObject({ sessionId, payments: [{ amountMinor: 1000, sentWithoutSession: true }] });
  await refuse(again, 'unknown_variant', { productId: 'gone', variantId: 'gone' });
  const back = await reopen(again.id, declared, (productId) => productId === 'gone');
  await move();
  const { result: till, resume } = sale(sessionId);
  await resume(back);
  expect(till.current.discardPayBack()).toMatchObject({ totalMinor: 1000 });
  return { till, stored: async (): Promise<PosOrder> => (await db.pos_orders.findOne(again.id).exec()).toMutableJSON() };
}

it('PW73 row 1, refused in S2 and again in S3, then discarded in S3: nothing is paid back, since the report of S2 sold the 10.00', async () => {
  const { outside, s2, id } = await refusedOnce(), result = await register();
  expect((await close(result)).sales).toBe(1000);
  await next(result);
  expect(sessionId).not.toBe(s2);
  const { till, stored } = await refusedGone(id), before = await stored();
  await act(async () => { expect(await till.current.discardAndPayBack()).toBe(REOPEN_SESSION_CLOSED); });
  expect(till.current.error).toBe(REOPEN_SESSION_CLOSED);
  expect(await stored()).toStrictEqual(before);
  expect(before.payments[0]).not.toHaveProperty('paidBackMinor');
  expect(till.current.order).toMatchObject({ id: before.id, payments: [{ id: outside.id, amountMinor: 1000 }] });
});

it('PW74 row 5, both refusals and the discard in S2: the 10.00 is paid back, and S2 sells nothing', async () => {
  const { id } = await refusedOnce(), { till, stored } = await refusedGone(id);
  await act(async () => { expect(await till.current.discardAndPayBack()).toBeNull(); });
  expect((await stored()).payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 1000, paidBackKind: 'cash_returned' }]);
  expect((await close(await register())).sales).toBe(0);
});

/** From T on R2 back to R1 and its session S2, still open. */
function backTo(s2: string) {
  cleanup();
  registerId = 'register';
  sessionId = s2;
}
/** 10.00 completed and refused in S2 on R1, then T opens on R2 while S2 stays open. */
async function refusedThenT() {
  const once = await refusedOnce();
  registerId = 'second';
  await open();
  expect(sessionId).not.toBe(once.s2);
  return once;
}

it('PW82 row 5, refused in S2 and then in T, whose report sold the 10.00: S2 pays nothing back, and the two reports hold it once', async () => {
  const { outside, s2, id } = await refusedThenT(), back = await refusedTwice(id), t = await close(await register());
  expect(t).toMatchObject({ sales: 1000, list: [named(outside, expect.any(String), inSales)] });
  backTo(s2);
  await expectRefused(back, outside);
  cleanup();
  const two = await close(await register());
  expect(two.sales).toBe(0);
  expect(t.sales + two.sales).toBe(1000);
});

it('PW83 row 6, the same with T still open: S2 pays nothing back', async () => {
  const { outside, s2, id } = await refusedThenT(), back = await refusedTwice(id), t = sessionId;
  backTo(s2);
  await expectRefused(back, outside);
  expect((await db.sessions.findOne(t).exec()).toJSON().status).toBe('open');
});

it('PW84 row 7, refused in S2, in T, whose report sold the 10.00, and in S2 again: S2 pays nothing back', async () => {
  const { outside, s2, id } = await refusedThenT(), inT = await finishAgain(id);
  await refuse(inT, 'total_mismatch', { productId: 'item' });
  const back = await reopen(inT.id);
  expect((await close(await register())).sales).toBe(1000);
  backTo(s2);
  await expectRefused(await refusedTwice(back), outside);
});

it('PW85 row 5, refused in S2 and then in T, whose report sold the 10.00, then discarded in S2: nothing is paid back', async () => {
  const { outside, s2, id } = await refusedThenT();
  const { till, stored } = await refusedGone(id, async () => {
    expect((await close(await register())).sales).toBe(1000);
    backTo(s2);
  }), before = await stored();
  await act(async () => { expect(await till.current.discardAndPayBack()).toBe(REOPEN_SESSION_CLOSED); });
  expect(till.current.error).toBe(REOPEN_SESSION_CLOSED);
  expect(await stored()).toStrictEqual(before);
  expect(before.payments[0]).not.toHaveProperty('paidBackMinor');
  expect(till.current.order).toMatchObject({ id: before.id, payments: [{ id: outside.id, amountMinor: 1000 }] });
});

it.each([['in S3, after the report of S2 sold it: not sent', true], ['in S2 as well: sent', false]] as const)(
  'PW90 the 10.00 given back at the store, refused in S2 and again %s', async (_, later) => {
    const { outside, s2, id } = await refusedOnce();
    if (later) {
      const result = await register();
      expect((await close(result)).sales).toBe(1000);
      await next(result);
    }
    const again = await finishAgain(id);
    await refuse(again, 'invalid_payload', { productId: 'item' });
    await patchOrder(again.id, (data) => ({ ...data, error: { ...data.error!, data: { orderId: '115', displayId: '1001', recorded: 1 } } }));
    const stored = async (): Promise<PosOrder> => (await db.pos_orders.findOne(again.id).exec()).toMutableJSON(), before = await stored();
    expect(before).toMatchObject({ sessionId, payments: [{ id: outside.id, soldInSessionIds: [s2] }] });
    const done = { kind: 'done' as const, status: 'cancelled' }, reverse = vi.fn(async () => ({ outcome: done, voided: [outside.id] }));
    expect(await reverseOnStore({ orders: db.pos_orders, openSessionId: () => sessionId, reverse }, again.id)).toEqual(later ? { kind: 'not_offered' } : done);
    expect(reverse).toHaveBeenCalledTimes(later ? 0 : 1);
    if (later) expect(await stored()).toStrictEqual(before);
    else expect((await stored()).storeSettlement).toMatchObject({ kind: 'reverse', state: 'done' });
  });

it('PW92 row 8, completed after S2 closed and refused, then refused in S3 and made 8.00 there: S3 pays nothing back, as on main', async () => {
  const { id, outside } = await parkedPart('cash', declared, 1000);
  await open();
  await close(await register());
  const s2 = sessionId, late = await finishAgain(id);
  expect(late).toMatchObject({ lateSessionId: s2, payments: [{ sentWithoutSession: true }] });
  expect(late).not.toHaveProperty('sessionId');
  await refuse(late, 'total_mismatch', { productId: 'item' });
  const back = await reopen(late.id);
  await open();
  expect(sessionId).not.toBe(s2);
  await expectRefused(await refusedTwice(back), outside);
});
