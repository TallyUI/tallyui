import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { paymentMethodOf } from '@tallyui/core';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import type { Payment } from '../order/types';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { uuidv7 } from '../pos-order/uuidv7';
import { closingByRegister } from '../register/closing';
import { ensureRegister } from '../register/register-document';
import { closureSchema, registerSessionCreator } from '../register/schemas';
import { closeSession, writeClosure, type ClosureCollection, type RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import { goneLineWayOut } from './gone-line';
import { DISCARD_PAY_BACK_DONE, DISCARD_PAY_BACK_FAILED, DISCARD_SERVER_LEG, discardLegNotRefundable, REGISTER_CLOSING, REOPEN_DISCARD_PAY_BACK,
  REOPEN_DISCARD_PAY_BACK_UNAVAILABLE, REOPEN_SESSION_CLOSED, SALE_PARTLY_PAID, SALE_SAVING, useSale } from './use-sale';

const currency = 'EUR', registerId = 'register-a', sessionId = 'session-a', float = 200, capabilities = { orderCreate: 12, cashRounding: true };
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection; closures: ClosureCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `salediscard${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-05T08:00:00Z', counted_float_minor: float });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

type Options = Parameters<typeof useSale>[1];
type Leg = Omit<Payment, 'id'> & { id?: string };
type Fixture = { prices?: number[]; coupon?: number; rounding?: number; rate?: number; legs?: Leg[] };
const taxProps = ({ rate = 0 }: Fixture) => ({ pricesIncludeTax: true, ratesPpm: { default: rate } });
const cash = (amountMinor: number): Leg => ({ method: 'cash', amountMinor });
const card = (amountMinor: number): Leg => ({ method: 'external', amountMinor });
const mixed = { legs: [cash(40), card(60)] };
const deps = (config: Fixture) => ({ orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, closures: db.closures,
  variantGone: (productId: string) => productId === 'item-0', capabilities, taxContext: createTaxContext(taxProps(config)) });
async function refused(config: Fixture) {
  const builder = createOrderBuilder({ currency, taxContext: deps(config).taxContext });
  const lines = (config.prices ?? [100]).map((amount, index) => {
    const productId = `item-${index}`;
    return builder.addLine({ productId, variantId: productId, name: productId, unitPrice: { amount, currency } });
  });
  if (config.coupon) builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'save', lines: [{ lineId: lines[0], amountMinor: config.coupon }] }]]) });
  for (const leg of config.legs ?? [cash(builder.getSnapshot().totalMinor + (config.rounding ?? 0))]) {
    const id = builder.addPayment({ sessionId, ...leg });
    if (config.rounding && leg.method === 'cash') builder.addCashRounding({ paymentId: id, minor: config.rounding });
  }
  const row: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId, syncStatus: 'rejected',
    error: { code: 'unknown_variant', message: 'x' } };
  await db.pos_orders.insert(row);
  return row;
}
function renderSale(config: Fixture = {}, opts: Partial<Options> = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...taxProps(config)}>{children}</TaxProvider>;
  return renderHook(() => useSale({ currency }, { registerId, cashierRef: 'cashier', capabilities, drafts: db.order_drafts, orders: db.pos_orders,
    session: { id: sessionId, sessions: db.register_sessions }, onSaleCompleted: async (order) => { await db.pos_orders.insert(order); }, ...opts }), { wrapper }).result;
}
async function resume(id: string, config: Fixture = {}, opts: Partial<Options> = {}) {
  const sale = renderSale(config, opts);
  await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
  return sale;
}
async function reopened(config: Fixture = {}, opts: Partial<Options> = {}, withoutCoupons = false) {
  const row = await refused(config);
  const id = await reopenRefusedOrder(row.id, deps(config), withoutCoupons ? { withoutCoupons: true } : undefined);
  return { sale: await resume(id, config, opts), row };
}
async function stored(id: string) { return (await db.pos_orders.findOne(id).exec())!.toJSON(); }
type Sale = ReturnType<typeof renderSale>;
async function payBack(sale: Sale) {
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBeNull(); });
  expect(sale.current.error).toBeNull();
}
async function expectRefused(sale: Sale, message: string, id = sale.current.order.id) {
  const original = await stored(id), live = sale.current.order;
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBe(message); });
  expect(sale.current.error).toBe(message);
  expect(sale.current.order).toStrictEqual(live);
  expect(await stored(id)).toStrictEqual(original);
}
async function closeRegister() {
  await ensureRegister(db.register_sessions, 'web');
  const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: float } });
  const closure = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', counted: float, otherTenders: {},
    movements: [], orders: (await db.pos_orders.find().exec()).map((doc) => doc.toMutableJSON()), session, softwareVersion: '1' });
  return closure.toJSON();
}

it('D1: discarding returns all cash, resets the sale and removes its drawer expectation', async () => {
  const { sale, row } = await reopened({ legs: [{ ...cash(100), tenderedMinor: 120, changeMinor: 20 }] });
  const draft = sale.current.order;
  expect(draft.payments[0].id).toBe(row.payments[0].id);
  expect(sale.current.discardPayBack()).toStrictEqual({ cuts: [{ paymentId: draft.payments[0].id, minor: 100, kind: 'cash_returned' }], totalMinor: 100 });
  await writeOrderDraft(db.order_drafts, draft);
  await payBack(sale);
  expect((await stored(row.id)).payments).toMatchObject([{ id: row.payments[0].id, amountMinor: 0, changeMinor: 120, paidBackMinor: 100, paidBackKind: 'cash_returned' }]);
  expect(await db.order_drafts.findOne(row.id).exec()).toBeNull();
  expect(sale.current.order.id).not.toBe(row.id);
  expect(sale.current.order).toMatchObject({ lineItems: [], payments: [] });
  expect((await closeRegister()).till_expected.cash).toBe(float);
});

it('D2: a full manual card pay-back stays listed as owed on the Z', async () => {
  const method = paymentMethodOf('external');
  method.capabilities.refunds = { via: 'manual', partial: true };
  const { sale, row } = await reopened({ legs: [card(100)] }, { paymentMethods: [method] });
  await payBack(sale);
  expect((await stored(row.id)).payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 100, paidBackKind: 'terminal_refund_owed' }]);
  expect((await closeRegister()).breakdowns.terminal_refunds_owed).toStrictEqual({ count: 1, amount_minor: 100 });
});

it('D3: split cash and card are cut in full on their own stored leg ids', async () => {
  const { sale, row } = await reopened(mixed);
  await payBack(sale);
  expect((await stored(row.id)).payments).toMatchObject([
    { id: row.payments[0].id, amountMinor: 0, paidBackMinor: 40, paidBackKind: 'cash_returned' },
    { id: row.payments[1].id, amountMinor: 0, paidBackMinor: 60, paidBackKind: 'terminal_refund_owed' },
  ]);
});

it('D4: a carried coupon requires discard even with a surviving line', async () => {
  const { sale, row } = await reopened({ prices: [70, 30], coupon: 10 });
  expect(sale.current.order.coupons?.[0].carried).toBe(true);
  expect(goneLineWayOut(sale.current.order)).toBe('discard');
  await payBack(sale);
  expect((await stored(row.id)).payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 90, paidBackKind: 'cash_returned' }]);
});

it('D5: a card method that disallows partial refunds allows full discard', async () => {
  const method = paymentMethodOf('external');
  method.capabilities.refunds = { via: 'manual', partial: false };
  const { sale, row } = await reopened({ legs: [card(100)] }, { paymentMethods: [method] });
  await payBack(sale);
  expect((await stored(row.id)).payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 100, paidBackKind: 'terminal_refund_owed' }]);
});

it('D6: a nonrefundable method refuses by title without paying back the cash leg', async () => {
  const method = paymentMethodOf('external');
  method.capabilities.refunds = { via: 'none', partial: true };
  const { sale } = await reopened(mixed, { paymentMethods: [{ ...method, title: 'Desk card' }] });
  const message = discardLegNotRefundable('Desk card');
  expect(message).toBe("Desk card can't be refunded from the till. Ask a manager.");
  expect(sale.current.discardPayBack()).toStrictEqual({ refusal: message });
  await expectRefused(sale, message);
});

it('D7: a server leg blocks the whole discard', async () => {
  const { sale } = await reopened({ legs: [cash(40), { ...card(60), id: uuidv7(), captureMode: 'server', paymentIntentId: 'intent' }] });
  expect(sale.current.discardPayBack()).toStrictEqual({ refusal: DISCARD_SERVER_LEG });
  await expectRefused(sale, DISCARD_SERVER_LEG);
});

it('D8: the cut includes cash rounding, but the Z no longer does', async () => {
  const { sale, row } = await reopened({ prices: [103], rounding: 2 });
  expect(sale.current.order.cashRoundings).toEqual([{ paymentId: sale.current.order.payments[0].id, minor: 2 }]);
  await payBack(sale);
  expect((await stored(row.id)).payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 105 }]);
  expect((await closeRegister()).breakdowns).not.toHaveProperty('cash_rounding_minor');
});

it('D9: a simultaneous second discard refuses while the first pays back each leg once', async () => {
  const { sale, row } = await reopened(mixed);
  await act(async () => { expect(await Promise.all([sale.current.discardAndPayBack(), sale.current.discardAndPayBack()])).toEqual([null, SALE_SAVING]); });
  expect(sale.current.error).toBeNull();
  expect((await stored(row.id)).payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 40, changeMinor: 40 }, { amountMinor: 0, paidBackMinor: 60 }]);
});

it('D10: resuming a stale draft cannot pay back the original twice', async () => {
  const { sale } = await reopened(mixed), stale = sale.current.order;
  await payBack(sale);
  await writeOrderDraft(db.order_drafts, stale);
  await act(async () => { expect(await sale.current.resume(stale.id)).toBeNull(); });
  await writeOrderDraft(db.order_drafts, stale);
  const original = await stored(stale.id);
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBe(DISCARD_PAY_BACK_DONE); });
  expect(sale.current.order.id).not.toBe(stale.id);
  expect(sale.current.order.payments).toStrictEqual([]);
  expect(sale.current.error).toBe(DISCARD_PAY_BACK_DONE);
  expect(await db.order_drafts.findOne(stale.id).exec()).toBeNull();
  expect(await stored(stale.id)).toStrictEqual(original);
});

it('D10b: a sale another order already finished is not paid back, and stays in the cart', async () => {
  const { sale, row } = await reopened(mixed);
  await db.pos_orders.insert({ ...row, id: uuidv7(), commandId: uuidv7(), saleId: row.id, syncStatus: 'pending', error: undefined });
  expect(sale.current.discardPayBack()).toMatchObject({ totalMinor: 100 });
  await expectRefused(sale, DISCARD_PAY_BACK_DONE);
});

it('D11: a throwing original write leaves both the stored order and live draft unchanged', async () => {
  const { sale } = await reopened(mixed);
  const failWrite = vi.fn(() => { throw new Error('pay-back write failed'); });
  db.pos_orders.preSave(failWrite, false);
  await expectRefused(sale, DISCARD_PAY_BACK_FAILED);
  expect(failWrite).toHaveBeenCalledOnce();
});

it('D12: a leg from another session or a closed session blocks all cuts', async () => {
  const other = await reopened({ legs: [cash(40), { ...card(60), sessionId: 'other' }] });
  await expectRefused(other.sale, REOPEN_SESSION_CLOSED);
  const { sale } = await reopened();
  await closeSession(db.register_sessions, sessionId, { counted: { cash: float } });
  await expectRefused(sale, REOPEN_SESSION_CLOSED);
});

it('D13: an after-close carry refuses even the preview', async () => {
  const config = { coupon: 10 }, row = await refused(config);
  await closeRegister();
  await reopenRefusedOrder(row.id, deps(config));
  const sale = await resume(row.id, config);
  expect(sale.current.order.afterClose?.sessionId).toBe(sessionId);
  expect(sale.current.discardPayBack()).toStrictEqual({ refusal: REOPEN_SESSION_CLOSED });
  await expectRefused(sale, REOPEN_SESSION_CLOSED);
});

it('D14: neither remove, cancel_payment, nor a fresh sale offers discard pay-back', async () => {
  const { sale, row } = await reopened({ prices: [70, 30], coupon: 10 }, {}, true);
  expect(goneLineWayOut(sale.current.order)).toBe('remove');
  expect(sale.current.discardPayBack()).toBeNull();
  await expectRefused(sale, REOPEN_DISCARD_PAY_BACK_UNAVAILABLE);
  act(() => { expect(sale.current.addTender({ method: 'cash', amountMinor: 10 })).not.toBeNull(); });
  expect(goneLineWayOut(sale.current.order)).toBe('cancel_payment');
  expect(sale.current.discardPayBack()).toBeNull();
  await expectRefused(sale, REOPEN_DISCARD_PAY_BACK_UNAVAILABLE);
  const fresh = renderSale();
  expect(fresh.current.discardPayBack()).toBeNull();
  await expectRefused(fresh, REOPEN_DISCARD_PAY_BACK_UNAVAILABLE, row.id);
});

it('D15: closeSale distinguishes a discard pay-back from an ordinary partly paid sale', async () => {
  const { sale, row } = await reopened(), draft = sale.current.order, original = await stored(row.id);
  expect(sale.current.closeSale()).toBe(REOPEN_DISCARD_PAY_BACK);
  expect(sale.current.order).toStrictEqual(draft);
  expect(await stored(row.id)).toStrictEqual(original);
  const partly = await reopened({ prices: [70, 30], coupon: 10 }, {}, true);
  expect(partly.sale.current.order.balanceDueMinor).toBe(10);
  expect(partly.sale.current.closeSale()).toBe(SALE_PARTLY_PAID);
});

it('D16: the mixed original leaves drawer, transactions, taxes and takings but retains the card refund owed', async () => {
  const { sale, row } = await reopened({ ...mixed, rate: 200000 });
  expect(row.taxMinor).toBeGreaterThan(0);
  await payBack(sale);
  expect((await stored(row.id)).attentionHandledFor).toBe(row.commandId);
  const closure = await closeRegister();
  expect(closure.till_expected.cash).toBe(float);
  expect(closure.breakdowns.transaction_count).toBe(0);
  expect(closure.breakdowns.tax_rates).toStrictEqual({});
  expect(closure.breakdowns.payment_methods).toStrictEqual({});
  expect(closure.breakdowns.terminal_refunds_owed).toStrictEqual({ count: 1, amount_minor: 60 });
});

it('D17: reopening and discarding works entirely offline', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  const { sale, row } = await reopened(mixed);
  await payBack(sale);
  expect((await db.pos_orders.find().exec()).map((doc) => doc.id)).toEqual([row.id]);
  expect(fetch).not.toHaveBeenCalled();
});

it('D18: without orders, the preview works but discard refuses without writing', async () => {
  const { sale } = await reopened({}, { orders: undefined });
  expect(sale.current.discardPayBack()).toStrictEqual({ cuts: [{ paymentId: sale.current.order.payments[0].id, minor: 100, kind: 'cash_returned' }], totalMinor: 100 });
  await expectRefused(sale, DISCARD_PAY_BACK_FAILED);
});

it('D19: a skipped zero cash leg does not keep the paid-back original on the Z', async () => {
  const { sale, row } = await reopened({ legs: [cash(100), cash(0)] });
  await payBack(sale);
  const { payments } = await stored(row.id);
  expect(payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 100 }, { amountMinor: 0 }]);
  expect(payments[1]).not.toHaveProperty('paidBackMinor');
  const closure = await closeRegister();
  expect(closure.breakdowns.transaction_count).toBe(0);
  expect(closure.till_expected.cash).toBe(float);
});

it('D20: only a successful discard publishes the total and terminal refunds', async () => {
  const { sale } = await reopened(mixed, { paymentMethods: [{ ...paymentMethodOf('external'), title: ' Desk card ' }] });
  const draft = sale.current.order;
  await payBack(sale);
  const event = { currency, totalMinor: 100, refunds: [{ minor: 60, method: 'Desk card' }], seq: 1 };
  expect(sale.current.paidBack).toStrictEqual(event);
  await writeOrderDraft(db.order_drafts, draft);
  await act(async () => { expect(await sale.current.resume(draft.id)).toBeNull(); });
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBe(DISCARD_PAY_BACK_DONE); });
  expect(sale.current.paidBack).toStrictEqual(event);
});

it('D21: a close in flight refuses the discard; after it ends the discard goes through', async () => {
  const { sale } = await reopened();
  closingByRegister.set(registerId, new Map([[db, new Promise(() => {}) as never]]));
  try {
    await expectRefused(sale, REGISTER_CLOSING);
    expect(sale.current.paidBack).toBeNull();
  } finally {
    closingByRegister.delete(registerId);
  }
  await payBack(sale);
});

it('D22: a discard while park() is writing refuses with SALE_SAVING', async () => {
  const { sale, row } = await reopened();
  const original = await stored(row.id);
  await act(async () => {
    const parking = sale.current.park();
    expect(await sale.current.discardAndPayBack()).toBe(SALE_SAVING);
    expect(await parking).toBeNull();
  });
  expect((await stored(row.id)).payments).toStrictEqual(original.payments);
});

it('PW20: a payment sent without a session is paid back while the session of its sale is open, and not after', async () => {
  const config: Fixture = { legs: [{ ...cash(40), sessionId: undefined, noSessionRegisterId: registerId, takenAt: '2026-12-05T07:00:00.000Z' }, cash(60)] };
  const reopenedSale = async () => {
    const row = await refused(config);
    await (await db.pos_orders.findOne(row.id).exec(true)).incrementalPatch({ payments: row.payments.map((payment) =>
      payment.noSessionRegisterId === undefined ? payment : { ...payment, sentWithoutSession: true as const }) });
    return { sale: await resume(await reopenRefusedOrder(row.id, deps(config)), config), row };
  };
  const { sale, row } = await reopenedSale();
  await payBack(sale);
  expect((await stored(row.id)).payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 40 }, { amountMinor: 0, paidBackMinor: 60 }]);
  const later = await reopenedSale();
  await closeSession(db.register_sessions, sessionId, { counted: { cash: float } });
  await expectRefused(later.sale, REOPEN_SESSION_CLOSED);
});
