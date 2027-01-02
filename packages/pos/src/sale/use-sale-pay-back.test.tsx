import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { defaultPaymentMethods, paymentMethodOf, type PaymentRounding } from '@tallyui/core';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order, type SaleTaxInput } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { liveRecord } from '../order/order-drafts';
import type { Payment } from '../order/types';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { uuidv7 } from '../pos-order/uuidv7';
import { registerFactsLogger } from '../register/facts';
import { ensureRegister } from '../register/register-document';
import { closureSchema, registerSessionCreator } from '../register/schemas';
import { closeSession, writeClosure, type ClosureCollection, type RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import { goneLineWayOut } from './gone-line';
import { CUSTOMER_RETAX_REFUSED, REOPEN_COUPON_LINES, REOPEN_LAST_LINE, REOPEN_LEG_NOT_REFUNDABLE, REOPEN_SERVER_LEG,
  REOPEN_SESSION_CLOSED, REOPEN_PAYMENT_NO_SESSION, REOPEN_ROUNDING_CHANGED, REOPEN_LINE_UNAVAILABLE, REOPEN_LINE_UNAVAILABLE_DISCARD, REOPEN_LINE_UNAVAILABLE_CANCEL, REOPEN_LINE_STILL_SOLD, REOPENED_SALE_HAS_PAYMENT, SALE_HAS_PAYMENT, SALE_SAVING, useSale } from './use-sale';

const currency = 'EUR', registerId = 'register-a', sessionId = 'session-a', capabilities = { orderCreate: 12, cashRounding: true };
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection; closures: ClosureCollection }>;
async function openSession(id: string) {
  await db.register_sessions.insert({ id, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-05T08:00:00Z', counted_float_minor: 0 });
}
beforeEach(async () => {
  db = await createRxDatabase({ name: `salepayback${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  await openSession(sessionId);
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

type Options = Parameters<typeof useSale>[1];
type Leg = Omit<Payment, 'id'> & { id?: string };
type Fixture = { prices?: number[]; rate?: number; inclusive?: boolean; percent?: number; coupon?: number; oldEntry?: number;
  legs?: Leg[]; code?: string; fee?: number; gone?: string };
const taxProps = ({ inclusive = false, rate = 0 }: Fixture) => ({ pricesIncludeTax: inclusive, ratesPpm: { default: rate } });
const line = (productId: string, amount: number) => ({ productId, variantId: productId, name: productId, unitPrice: { amount, currency } });
const cash = (amountMinor: number): Leg => ({ method: 'cash', amountMinor });
const external = (amountMinor: number): Leg => ({ method: 'external', amountMinor });
const server = (amountMinor: number): Leg => ({ ...external(amountMinor), id: uuidv7(), captureMode: 'server', paymentIntentId: 'intent' });
function cashMethods(mode: NonNullable<PaymentRounding>['mode'] = 'nearest', incrementMinor = 5) {
  const method = paymentMethodOf('cash');
  return [{ ...method, defaults: { ...method.defaults, rounding: { mode, incrementMinor } } }, paymentMethodOf('external')];
}
const deps = (config: Fixture) => ({ orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, closures: db.closures,
  ...(config.gone ? { variantGone: (productId: string) => productId === config.gone } : {}),
  capabilities, taxContext: createTaxContext(taxProps(config)) });
async function refused(config: Fixture) {
  const builder = createOrderBuilder({ currency, taxContext: deps(config).taxContext });
  const lines = (config.prices ?? [70, 30]).map((price, index) => builder.addLine(line(`item-${index}`, price)));
  if (config.percent) builder.applyOrderDiscount({ type: 'percentage', value: config.percent });
  if (config.coupon) builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'save', lines: [{ lineId: lines[0], amountMinor: config.coupon }] }]]) });
  if (config.fee !== undefined) builder.addFee({ name: 'Fee', amountMinor: config.fee, amountIncludesTax: true, taxClass: 'standard' });
  const legs = config.legs ?? [cash(builder.getSnapshot().totalMinor + (config.oldEntry ?? 0))];
  for (const leg of legs) {
    const id = builder.addPayment({ sessionId, ...leg });
    if (config.oldEntry && leg.method === 'cash') builder.addCashRounding({ paymentId: id, minor: config.oldEntry });
  }
  const row: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId, syncStatus: 'rejected',
    error: { code: config.code ?? 'unknown_variant', message: 'x' } };
  await db.pos_orders.insert(row);
  return row;
}
function renderSale(config: Fixture = {}, opts: Partial<Options> = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...taxProps(config)}>{children}</TaxProvider>;
  return renderHook(() => useSale({ currency }, { registerId, cashierRef: 'cashier', capabilities, drafts: db.order_drafts,
    session: { id: sessionId, sessions: db.register_sessions }, onSaleCompleted: async (order) => { await db.pos_orders.insert(order); }, ...opts }), { wrapper });
}
async function resume(id: string, config: Fixture = {}, opts: Partial<Options> = {}) {
  const hook = renderSale(config, opts);
  await act(async () => { expect(await hook.result.current.resume(id)).toBeNull(); });
  return hook;
}
async function reopened(config: Fixture = {}, opts: Partial<Options> = {}, withoutCoupons = false) {
  const row = await refused(config);
  const id = await reopenRefusedOrder(row.id, deps(config), withoutCoupons ? { withoutCoupons: true } : undefined);
  return (await resume(id, config, opts)).result;
}
type Sale = ReturnType<typeof renderSale>['result'];
function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}
async function holdRemove(sale: Sale, id: string) {
  const entered = gate(), remove = gate();
  const findOne = db.order_drafts.findOne.bind(db.order_drafts);
  vi.spyOn(db.order_drafts, 'findOne').mockImplementationOnce(((draftId: string) => {
    const query = findOne(draftId), exec = query.exec;
    query.exec = (async () => {
      query.exec = exec;
      const doc = await query.exec();
      if (doc) {
        const realRemove = doc.remove.bind(doc);
        Object.defineProperty(doc, 'remove', { configurable: true, writable: true, value: doc.remove });
        vi.spyOn(doc, 'remove').mockImplementationOnce(async () => {
          entered.release(); await remove.wait;
          return realRemove();
        });
      }
      return doc;
    }) as typeof query.exec;
    return query;
  }) as typeof findOne);
  let resuming!: Promise<string | null>;
  await act(async () => { resuming = sale.current.resume(id); await entered.wait; });
  return { resuming, release: remove.release };
}
function remove(sale: Sale, index = sale.current.order.lineItems.length - 1) {
  act(() => { sale.current.remove(sale.current.order.lineItems[index].id); });
}
function withoutUpdatedAt({ updatedAt: _updatedAt, ...snapshot }: Order) {
  return snapshot;
}
it('RCS1: the sentence for payments taken before the reopening names no Cancel payment', () => {
  expect(REOPENED_SALE_HAS_PAYMENT).toBe("The payment on this sale was taken before it was reopened and can't be cancelled here. Finish the sale or park it.");
});

it.each([['a card hold alone', [server(100)]], ['cash and a card hold', [cash(40), server(60)]]] as const)(
  'RCS2: %s can be cancelled, so the sentence still says so', async (_name, legs) => {
    const sale = await reopened({ legs: [...legs] });
    expect(sale.current.order.payments.every((leg) => leg.reopened)).toBe(true);
    act(() => { expect(sale.current.setQuantity(sale.current.order.lineItems[0].id, 2)).toBe(SALE_HAS_PAYMENT); });
    expect(sale.current.error).toBe(SALE_HAS_PAYMENT);
  });

it('RCS3: once the new payment fails, only the payment from before the reopening is named', async () => {
  const sale = await reopened({ coupon: 10 }, {}, true), first = sale.current.order.lineItems[0].id;
  let id = '';
  act(() => { id = sale.current.addTender({ method: 'external', amountMinor: 10, status: 'pending' })!; });
  act(() => { expect(sale.current.setQuantity(first, 2)).toBe(SALE_HAS_PAYMENT); });
  act(() => { expect(sale.current.setTenderStatus(id, 'failed')).toBe(true); });
  expect(sale.current.error).toBe(REOPENED_SALE_HAS_PAYMENT);
  act(() => { expect(sale.current.setQuantity(first, 2)).toBe(REOPENED_SALE_HAS_PAYMENT); });
});

function expectRefused(sale: Sale, error: string, index = 0) {
  const before = sale.current.order;
  remove(sale, index);
  expect(sale.current.error).toBe(error);
  expect(withoutUpdatedAt(sale.current.order)).toStrictEqual(withoutUpdatedAt(before));
}
async function complete(sale: Sale) {
  const draft = sale.current.order;
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBeNull();
  expect(sale.current.stage.kind).toBe('receipt');
  const stored = (await db.pos_orders.findOne({ selector: { saleId: draft.id } }).exec())!.toMutableJSON();
  expect(stored.sessionId).toBe(sessionId);
  expect(stored.totalMinor).toBe(draft.totalMinor);
  const { payload } = toOrderCreateEnvelope(stored, 'dev-1');
  expect(payload.payments.map((leg) => leg.clientPaymentId)).toEqual(stored.payments.filter((leg) => leg.amountMinor > 0).map((leg) => leg.id));
  expect(payload.payments.reduce((sum, leg) => sum + leg.amountMinor, 0)).toBe(payload.totalMinor);
  for (const leg of payload.payments) {
    expect(leg.amountMinor).toBeGreaterThan(0);
    if (leg.method === 'cash') expect(leg.tenderedMinor! - leg.changeMinor!).toBe(leg.amountMinor);
  }
  for (const entry of payload.cashRoundings ?? []) expect(payload.payments.map((leg) => leg.clientPaymentId)).toContain(entry.paymentId);
  expect(payload.cashRoundings ?? []).toEqual(stored.cashRoundings ?? []);
  const paidBack = stored.payments.reduce((sum, leg) => sum + (leg.paidBackMinor ?? 0), 0);
  expect(stored.refundDueMinor).toBe(paidBack || undefined);
  return stored;
}

it('PB-M: refuses line removal while a pay-back draft is resuming', async () => {
  const row = await refused({}), id = await reopenRefusedOrder(row.id, deps({}));
  const { result: sale } = renderSale();
  const move = await holdRemove(sale, id);
  const before = sale.current.order, lineIds = before.lineItems.map(item => item.id);
  try {
    act(() => { sale.current.remove(lineIds[0]); });
    expect(sale.current.error).toBe(SALE_SAVING);
    expect(sale.current.order.lineItems.map(item => item.id)).toEqual(lineIds);
    expect(withoutUpdatedAt(sale.current.order)).toStrictEqual(withoutUpdatedAt(before));
  } finally {
    await act(async () => { move.release(); expect(await move.resuming).toBeNull(); });
  }
  expect(sale.current.order.lineItems.map(item => item.id)).toEqual(lineIds);
});

it('P1: exposes the configured payment methods or the defaults when omitted', () => {
  const methods = cashMethods();
  expect(renderSale({}, { paymentMethods: methods }).result.current.paymentMethods).toBe(methods);
  expect(renderSale().result.current.paymentMethods).toEqual(defaultPaymentMethods());
});

it.each([
  { row: 'B1', config: { prices: [103, 1], legs: [cash(50), cash(54)] }, mode: 'nearest', minor: 1, total: 104, amounts: [50, 54] },
  { row: 'B2', config: { prices: [101, 2], oldEntry: -3 }, mode: 'nearest', minor: -1, total: 100, amounts: [100] },
  { row: 'B2up', config: { prices: [101, 2], oldEntry: -3 }, mode: 'up', minor: -1, total: 100, amounts: [100] },
] satisfies { row: string; config: Fixture; mode: NonNullable<PaymentRounding>['mode']; minor: number; total: number; amounts: number[] }[])(
  '$row: re-works the rounding without asking for more or paying back cash', async ({ config, mode, minor, total, amounts }) => {
    const sale = await reopened({ ...config, gone: 'item-1' }, { paymentMethods: cashMethods(mode, 5) });
    remove(sale);
    expect(sale.current.error).toBeNull();
    const draft = sale.current.order, entries = [{ paymentId: draft.payments.at(-1)!.id, minor }];
    expect(draft.totalMinor).toBe(total);
    expect(draft.cashRoundings).toEqual(entries);
    const stored = await complete(sale);
    expect(stored).not.toHaveProperty('refundDueMinor');
    for (const leg of stored.payments) expect(leg).not.toHaveProperty('paidBackMinor');
    for (const entry of draft.cashRoundings!) {
      expect(Math.abs(entry.minor)).toBeLessThan(5);
      const owner = stored.payments[draft.payments.findIndex((leg) => leg.id === entry.paymentId)];
      expect(owner?.method).toBe('cash');
      expect(owner?.amountMinor).toBeGreaterThan(0);
    }
    const { payload } = toOrderCreateEnvelope(stored, 'dev-1');
    expect(payload.totalMinor).toBe(total);
    expect(payload.cashRoundings).toEqual([{ paymentId: stored.payments.at(-1)!.id, minor }]);
    expect(payload.payments.map((leg) => leg.amountMinor)).toEqual(amounts);
  });

it('B3: refuses removal of the last line even when a fee would keep the total positive', async () => {
  const sale = await reopened({ prices: [100], fee: 10, gone: 'item-0' });
  expectRefused(sale, REOPEN_LAST_LINE);
  expect(sale.current.order).toMatchObject({ totalMinor: 110, lineItems: [{ unitPriceMinor: 100 }], fees: [{ name: 'Fee', amountMinor: 10 }] });
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE_DISCARD);
});

it.each([
  { row: 'B5', opts: { capabilities: { orderCreate: 12 }, paymentMethods: cashMethods('nearest', 5) } },
  { row: 'B6', opts: { paymentMethods: defaultPaymentMethods() } },
])('$row: pays back one on the last cash leg without rounding', async ({ opts }) => {
  const sale = await reopened({ prices: [103, 1], legs: [cash(50), cash(54)], gone: 'item-1' }, opts);
  remove(sale);
  expect(sale.current.error).toBeNull();
  expect(sale.current.order.totalMinor).toBe(103);
  expect(sale.current.order.cashRoundings).toBeUndefined();
  const stored = await complete(sale);
  expect(stored.refundDueMinor).toBe(1);
  expect(stored.payments[1]).toMatchObject({ method: 'cash', paidBackMinor: 1, paidBackKind: 'cash_returned' });
  const { payload } = toOrderCreateEnvelope(stored, 'dev-1');
  expect(payload.cashRoundings).toBeUndefined();
  expect(payload).toMatchObject({ totalMinor: 103, payments: [{ amountMinor: 50 }, { amountMinor: 53 }] });
});

it('U1: removes a whole line, pays back cash once, and does not allow undo', async () => {
  const sale = await reopened({ gone: 'item-1' }), gone = sale.current.order.lineItems[1].id;
  const before = sale.current.removal('line', gone)!;
  remove(sale);
  expect(sale.current.removal('line', gone)).toBeNull();
  act(() => { expect(sale.current.restore(before)).toBe(REOPENED_SALE_HAS_PAYMENT); });
  const stored = await complete(sale);
  expect(stored.lines.map((item) => item.productId)).toEqual(['item-0']);
  expect(stored.payments).toMatchObject([{ method: 'cash', amountMinor: 70, paidBackMinor: 30, paidBackKind: 'cash_returned' }]);
  expect(stored.refundDueMinor).toBe(30);
});

async function reopenWithLookup(config: Fixture = {}, variantGone = (productId: string): boolean => productId === 'item-1', opts: Partial<Options> = {}) {
  const row = await refused(config);
  const id = await reopenRefusedOrder(row.id, { ...deps(config), variantGone });
  return { sale: (await resume(id, config, opts)).result, row };
}

it('R1: refusing the unmarked line leaves the order, payments and rounding untouched', async () => {
  const sale = await reopened({ gone: 'item-1' });
  const { payments, cashRoundings } = sale.current.order;
  expectRefused(sale, REOPEN_LINE_STILL_SOLD, 0);
  expect(sale.current.order.payments).toEqual(payments);
  expect(sale.current.order.cashRoundings).toEqual(cashRoundings);
});

it('R2: removing the marked line completes with 70 kept and 30 paid back in cash', async () => {
  const sale = await reopened({ gone: 'item-1' });
  remove(sale, 1);
  expect(sale.current.error).toBeNull();
  expect(sale.current.order.lineItems.map((item) => item.productId)).toEqual(['item-0']);
  expect(await complete(sale)).toMatchObject({ refundDueMinor: 30, payments: [{ method: 'cash', amountMinor: 70, paidBackMinor: 30 }] });
});

it('R3: without a variantGone lookup the pay-back removal is as before #1816', async () => {
  const sale = await reopened();
  remove(sale, 1);
  expect(sale.current.error).toBeNull();
  expect(await complete(sale)).toMatchObject({ refundDueMinor: 30, payments: [{ method: 'cash', amountMinor: 70, paidBackMinor: 30 }] });
});

it('R4: an unpaid plain sale still allows either line to be removed', () => {
  const sale = renderSale().result;
  act(() => {
    sale.current.addCustomLine({ name: 'First', priceMinor: 70 });
    sale.current.addCustomLine({ name: 'Second', priceMinor: 30 });
  });
  remove(sale, 0);
  expect(sale.current.order.lineItems.map((item) => item.name)).toEqual(['Second']);
  remove(sale, 0);
  expect(sale.current.order.lineItems).toEqual([]);
  expect(sale.current.error).toBeNull();
});

it('R5: once the marked line is off, the last line refuses REOPEN_LAST_LINE as before', async () => {
  const sale = await reopened({ gone: 'item-1' });
  remove(sale, 1);
  expect(sale.current.order.lineItems).toHaveLength(1);
  expectRefused(sale, REOPEN_LAST_LINE, 0);
});

it('R6: a lookup that marks nothing leaves removal as before #1816', async () => {
  const { sale } = await reopenWithLookup({}, () => false);
  remove(sale, 0);
  expect(sale.current.error).toBeNull();
  expect(sale.current.order.lineItems.map((item) => item.productId)).toEqual(['item-1']);
});

it('G5: a marked line prevents completion before the successor is saved', async () => {
  const onSaleCompleted = vi.fn(async (order: PosOrder) => { await db.pos_orders.insert(order); });
  const { sale } = await reopenWithLookup({}, undefined, { onSaleCompleted });
  const draft = sale.current.order;
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE);
  expect(sale.current.stage.kind).not.toBe('receipt');
  expect(await db.pos_orders.findOne({ selector: { saleId: draft.id } }).exec()).toBeNull();
  expect(onSaleCompleted).not.toHaveBeenCalled();
});

it('G6: removing the marked line permits completion and pays back the excess cash', async () => {
  const { sale } = await reopenWithLookup();
  remove(sale);
  const stored = await complete(sale);
  expect(stored.lines.map((item) => item.productId)).toEqual(['item-0']);
  expect(stored.payments).toMatchObject([{ method: 'cash', amountMinor: 70, paidBackMinor: 30, paidBackKind: 'cash_returned' }]);
  expect(stored.refundDueMinor).toBe(30);
});

it('G7: parking and resuming keeps the marked line and completion refusal', async () => {
  const { sale, row } = await reopenWithLookup();
  await act(async () => { expect(await sale.current.park()).toBeNull(); });
  await act(async () => { expect(await sale.current.resume(row.id)).toBeNull(); });
  expect(sale.current.order.lineItems[1]).toHaveProperty('unavailable', true);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE);
});

it('G8: a marked last line can neither be removed nor completed, and the refusal says discard (#1843)', async () => {
  const { sale } = await reopenWithLookup({ prices: [100] }, () => true);
  expectRefused(sale, REOPEN_LAST_LINE);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE_DISCARD);
});

it('G9: when no line is gone the original sale total completes intact', async () => {
  const { sale, row } = await reopenWithLookup({}, () => false);
  const stored = await complete(sale);
  expect(stored.totalMinor).toBe(row.totalMinor);
  expect(stored.lines.map((item) => item.productId)).toEqual(['item-0', 'item-1']);
});

it('G10: a carried coupon refuses removal and completion says discard', async () => {
  const { sale } = await reopenWithLookup({ coupon: 10 });
  expectRefused(sale, REOPEN_COUPON_LINES, 1);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE_DISCARD);
});

it('G11: a fully paid reopened sale takes no new payment (#1843)', async () => {
  const { sale } = await reopenWithLookup();
  const paymentIds = sale.current.order.payments.map((leg) => leg.id);
  const cashId = sale.current.order.payments.find((leg) => leg.method === 'cash' && leg.reopened)!.id;
  act(() => { expect(sale.current.addTender({ method: 'external', amountMinor: 10, status: 'captured' })).toBeNull(); });
  expect(sale.current.order.payments.map((leg) => leg.id)).toEqual(paymentIds);
  act(() => { expect(sale.current.voidTender(cashId)).toBe(false); });
  expect(sale.current.order.payments.find((leg) => leg.id === cashId)).toMatchObject({ reopened: true });
  const first = sale.current.order.lineItems.find((line) => line.productId === 'item-0')!;
  act(() => { expect(sale.current.setQuantity(first.id, 2)).toBe(REOPENED_SALE_HAS_PAYMENT); });
});

it('G13: completion still says remove when only one of two lines is gone', async () => {
  const { sale } = await reopenWithLookup();
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE);
});

it('G14: cancelling the new payment allows the gone line to be removed', async () => {
  const sale = await reopened({ coupon: 10, gone: 'item-1' }, {}, true);
  expect(goneLineWayOut(sale.current.order)).toBe('remove');
  let newId: string | null = null;
  act(() => { newId = sale.current.addTender({ method: 'cash', amountMinor: sale.current.order.balanceDueMinor }); });
  expect(newId).not.toBeNull();
  expect(goneLineWayOut(sale.current.order)).toBe('cancel_payment');
  expectRefused(sale, SALE_HAS_PAYMENT, 1);
  expect(sale.current.order.lineItems.map((line) => line.productId)).toEqual(['item-0', 'item-1']);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE_CANCEL);
  act(() => { expect(sale.current.voidTender(newId!)).toBe(true); });
  expect(goneLineWayOut(sale.current.order)).toBe('remove');
  remove(sale, 1);
  expect(sale.current.error).toBeNull();
  expect(sale.current.order.lineItems.map((line) => line.productId)).toEqual(['item-0']);
});

it('U5: cuts the custom refundable external method only after exhausting cash', async () => {
  const method = { ...paymentMethodOf('external'), id: 'bank' };
  const sale = await reopened({ legs: [cash(20), { ...external(80), methodId: 'bank' }], gone: 'item-1' }, { paymentMethods: [method] });
  remove(sale);
  expect((await complete(sale)).payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 20 },
    { amountMinor: 70, paidBackMinor: 10, paidBackKind: 'terminal_refund_owed' }]);
});

it.each([['U8', [server(100)]], ['U10', [cash(20), server(80)]]] as const)('%s: restores the first line when the cut reaches the reader', async (_row, legs) => {
  const sale = await reopened({ legs: [...legs], gone: 'item-0' });
  expectRefused(sale, REOPEN_SERVER_LEG);
});

it('U9: leaves the reader payment unchanged when cash covers the refund', async () => {
  const reader = server(60), sale = await reopened({ legs: [cash(40), reader], gone: 'item-1' });
  remove(sale);
  const stored = await complete(sale);
  expect(stored.payments[1]).toMatchObject(reader);
  expect(stored.payments[1]).not.toHaveProperty('paidBackMinor');
  expect(stored.payments[0].amountMinor).toBe(10);
});

it.each([['U11', [100]], ['U35', [100, 0]]] as const)('%s: refuses an empty or free remainder', async (_row, prices) => {
  expectRefused(await reopened({ prices: [...prices], gone: 'item-0' }), REOPEN_LAST_LINE);
});

it('U12, U37: a parked exact carry still blocks removal; reopening without coupons allows it', async () => {
  const config = { coupon: 10, gone: 'item-0' }, row = await refused(config);
  await reopenRefusedOrder(row.id, deps(config));
  const first = await resume(row.id);
  expectRefused(first.result, REOPEN_COUPON_LINES);
  await act(async () => { expect(await first.result.current.park()).toBeNull(); });
  first.unmount();
  await reopenRefusedOrder(row.id, deps(config));
  const second = await resume(row.id);
  expectRefused(second.result, REOPEN_COUPON_LINES);
  second.unmount();
  await reopenRefusedOrder(row.id, deps({ ...config, gone: 'item-1' }), { withoutCoupons: true });
  const dropped = (await resume(row.id)).result;
  remove(dropped);
  expect(dropped.current.error).toBeNull();
  expect(dropped.current.order.lineItems).toHaveLength(1);
});

it.each([
  ['U13 nearest', 103, 5, 'nearest', 2], ['U38 up', 101, 5, 'up', 4], ['U38 down', 104, 5, 'down', -4], ['U38 tie', 105, 10, 'nearest', 5],
] as const)('%s: re-derives the entry on the last cash leg still positive', async (_row, goods, increment, mode, delta) => {
  const sale = await reopened({ prices: [goods, 200 - goods], legs: [cash(100), cash(90), cash(10)], gone: 'item-1' }, { paymentMethods: cashMethods(mode, increment) });
  remove(sale);
  const owner = goods + delta > 100 ? 1 : 0;
  expect(sale.current.order.cashRoundings).toEqual([{ paymentId: sale.current.order.payments[owner].id, minor: delta }]);
  expect(sale.current.order.totalMinor).toBe(goods + delta);
  const stored = await complete(sale);
  expect(stored.cashRoundings).toEqual([{ paymentId: stored.payments[owner].id, minor: delta }]);
});

it('U38 zero: a write-off follows the remaining external leg', async () => {
  const sale = await reopened({ prices: [71, 29], legs: [external(70), cash(30)], gone: 'item-1' }, { paymentMethods: cashMethods() });
  remove(sale);
  expect(sale.current.order.cashRoundings).toEqual([{ paymentId: sale.current.order.payments[0].id, minor: -1 }]);
  const stored = await complete(sale);
  expect(stored.payments[1].amountMinor).toBe(0);
  expect(stored.cashRoundings).toEqual([{ paymentId: stored.payments[0].id, minor: -1 }]);
});

it.each([['U39', 0], ['U40', 1]] as const)('%s: leaves no rounding when the non-cash leg covers all goods', async (_row, oldEntry) => {
  const sale = await reopened({ prices: [70, 30 - oldEntry], legs: [cash(20), external(80)], oldEntry, gone: 'item-1' }, { paymentMethods: cashMethods() });
  if (oldEntry) expect(sale.current.order.cashRoundings?.[0].minor).toBe(oldEntry);
  remove(sale);
  expect(sale.current.order.cashRoundings).toBeUndefined();
  const stored = await complete(sale);
  expect(stored.cashRoundings).toBeUndefined();
  expect(stored.payments).toMatchObject([{ amountMinor: 0, paidBackMinor: 20 }, { amountMinor: 70, paidBackMinor: 10 }]);
});

it.each([['U14', false, 10], ['U15', true, 0], ['U16', false, 0]] as const)('%s: matches a fresh kept line, including tax and discount', async (_row, inclusive, percent) => {
  const config = { prices: [103, 97], inclusive, rate: 200000, percent }, sale = await reopened({ ...config, gone: 'item-1' });
  remove(sale);
  const fresh = createOrderBuilder({ currency, taxContext: deps(config).taxContext });
  fresh.addLine(line('item-0', 103));
  if (percent) {
    fresh.applyOrderDiscount({ type: 'fixed', value: 10 });
    expect(sale.current.order.discounts[0]).toMatchObject({ basisMinor: 200, value: 20, amountMinor: 10 });
  }
  const { totalMinor, taxMinor } = fresh.getSnapshot();
  expect(sale.current.order).toMatchObject({ totalMinor, taxMinor });
  expect(await complete(sale)).toMatchObject({ totalMinor, taxMinor });
});

it('U17: other edits keep their guards; only a same-rates customer is accepted', async () => {
  const same = deps({}).taxContext, other = deps({ rate: 200000 }).taxContext;
  const location = { taxBasedOn: 'base', addressUsed: 'base', location: { country: 'GB', state: '', postcode: '', city: '' } } as const;
  const sale = await reopened({}, { taxContextFor: (customer: SaleTaxInput) => ({ taxContext: (customer && 'id' in customer ? customer.id : undefined) === '2' ? other : same, location }) });
  const before = sale.current.order, first = before.lineItems[0].id;
  for (const edit of [() => sale.current.addCustomLine({ name: 'New', priceMinor: 30 }), () => sale.current.setQuantity(first, 2),
    () => sale.current.setUnitPrice(first, 200), () => sale.current.applyDiscount(null, { type: 'fixed', value: 1 }),
    () => sale.current.updateLine(first, { taxClass: 'reduced' }), () => sale.current.updateLine(first, { taxStatus: 'none' })]) {
    act(() => { expect(edit()).toBe(REOPENED_SALE_HAS_PAYMENT); });
    expect(sale.current.error).toBe(REOPENED_SALE_HAS_PAYMENT);
    expect(withoutUpdatedAt(sale.current.order)).toStrictEqual(withoutUpdatedAt(before));
  }
  act(() => { sale.current.setCustomer({ id: '1', name: 'Same' }); });
  expect(sale.current.order.customer?.id).toBe('1');
  expect(sale.current.order.totalMinor).toBe(before.totalMinor);
  act(() => { sale.current.setCustomer({ id: '2', name: 'Other' }); });
  expect(sale.current.error).toBe(CUSTOMER_RETAX_REFUSED);
  expect(sale.current.order.customer?.id).toBe('1');
});

it.each(['coupon_invalid', 'total_mismatch'])('U18: %s reopen is not editable', async (code) => {
  expectRefused(await reopened({ code }), REOPENED_SALE_HAS_PAYMENT);
});

it.each([false, true])('U19/U20: ordinary sale, captured leg = %s', (captured) => {
  const sale = renderSale().result;
  act(() => { sale.current.addCustomLine({ name: 'Item', priceMinor: 50 }); });
  if (captured) {
    act(() => { expect(sale.current.addTender({ method: 'cash', amountMinor: 50 })).not.toBeNull(); });
    expectRefused(sale, SALE_HAS_PAYMENT);
  } else {
    remove(sale);
    expect(sale.current.order.lineItems).toEqual([]);
    expect(sale.current.error).toBeNull();
  }
});

it('U20b: a new live leg disables pay-back removal', async () => {
  const sale = await reopened({ coupon: 10, gone: 'item-0' }, {}, true);
  act(() => { expect(sale.current.addTender({ method: 'cash', amountMinor: 10 })).not.toBeNull(); });
  expect(sale.current.order.payments.map((leg) => leg.reopened)).toEqual([true, undefined]);
  expectRefused(sale, SALE_HAS_PAYMENT);
});

it('A9: a reopened sale autosaves only a leg taken here, and clears it when that leg goes', async () => {
  const sale = await reopened({ coupon: 10, gone: 'item-0' }, {}, true);
  const draft = () => db.order_drafts.findOne(sale.current.order.id).exec();
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(liveRecord((await draft())?.toJSON().data)).toBeUndefined();
  let newId: string | null = null;
  act(() => { newId = sale.current.addTender({ method: 'external', status: 'pending', captureMode: 'manual', amountMinor: 10 }); });
  expect(newId).not.toBeNull();
  await waitFor(async () => {
    const data = (await draft())?.toJSON().data;
    expect(liveRecord(data)).toBeDefined();
    expect(JSON.parse(data).payments).toContainEqual(expect.objectContaining({ id: newId }));
  });
  act(() => { sale.current.removeTender(newId!); });
  expect(sale.current.error).toBeNull();
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  await waitFor(async () => expect(liveRecord((await draft())?.toJSON().data)).toBeUndefined());
});

async function expectSessionRefusal(sale: Sale, message = REOPEN_SESSION_CLOSED) {
  const before = sale.current.order;
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(message);
  expect(sale.current.stage.kind).toBe('cart');
  expect(sale.current.saving).toBe(false);
  expect(withoutUpdatedAt(sale.current.order)).toStrictEqual(withoutUpdatedAt(before));
  expect((await db.pos_orders.find().exec()).map((row) => row.id)).toEqual([before.id]);
  expect(await db.order_drafts.findOne(before.id).exec()).toBeNull();
}

it.each([undefined, 'session-b'])('U21/U42: park, close the session, resume with %s', async (nextId) => {
  const first = await reopened({ gone: 'item-1' }), id = first.current.order.id;
  remove(first);
  await act(async () => { expect(await first.current.park()).toBeNull(); });
  await closeSession(db.register_sessions, sessionId, { counted: { cash: 100 } });
  if (nextId) await openSession(nextId);
  const sale = (await resume(id, {}, { session: nextId ? { id: nextId, sessions: db.register_sessions } : undefined })).result;
  expect(sale.current.order.payments[0].sessionId).toBe(sessionId);
  await expectSessionRefusal(sale);
});

it('U41: even a legacy leg with no session stamp blocks completion', async () => {
  const config: Fixture = { legs: [cash(50), { ...external(50), sessionId: undefined }], gone: 'item-1' };
  const id = await reopenRefusedOrder((await refused(config)).id, deps(config));
  // #3215: a reopen gives such a leg its order's session; a copy parked before that still has none.
  const draft: Order = JSON.parse((await db.order_drafts.findOne(id).exec())!.data);
  await writeOrderDraft(db.order_drafts, { ...draft, payments: draft.payments.map(({ sessionId: own, ...leg }) =>
    leg.method === 'cash' ? { ...leg, sessionId: own } : leg) });
  const sale = (await resume(id, config)).result;
  expect(sale.current.order.payments.map((leg) => leg.sessionId)).toEqual([sessionId, undefined]);
  remove(sale);
  await expectSessionRefusal(sale);
});

it('PW41: a payment sent without a session blocks the pay-back with its own sentence: no session of it has closed', async () => {
  const config: Fixture = { legs: [cash(50), { ...external(50), sessionId: undefined, noSessionRegisterId: registerId, takenAt: '2026-12-05T07:00:00.000Z' }], gone: 'item-1' };
  const row = await refused(config);
  await (await db.pos_orders.findOne(row.id).exec(true)).incrementalPatch({ payments: row.payments.map((payment) =>
    payment.noSessionRegisterId === undefined ? payment : { ...payment, sentWithoutSession: true as const }) });
  const sale = (await resume(await reopenRefusedOrder(row.id, deps(config)), config)).result;
  expect(sale.current.order.payments.map((leg) => leg.sessionId)).toEqual([sessionId, undefined]);
  remove(sale);
  await expectSessionRefusal(sale, REOPEN_PAYMENT_NO_SESSION);
});

it('U43: an actually closed session at stamp time refuses without recording a late sale', async () => {
  const sale = await reopened({ gone: 'item-1' });
  remove(sale);
  await closeSession(db.register_sessions, sessionId, { counted: { cash: 100 } });
  const facts = vi.spyOn(registerFactsLogger, 'warn');
  await expectSessionRefusal(sale);
  expect(facts).not.toHaveBeenCalled();
});

it('U22: coupons take precedence on an after-close carry; without them it is still not editable', async () => {
  const config = { coupon: 10, gone: 'item-0' }, row = await refused(config);
  await ensureRegister(db.register_sessions, 'web');
  const closed = await closeSession(db.register_sessions, sessionId, { counted: { cash: 90 } });
  await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', counted: 90, otherTenders: {},
    movements: [], orders: [row], session: closed, softwareVersion: '1' });
  await reopenRefusedOrder(row.id, deps(config));
  const first = await resume(row.id), saved = first.result.current.order;
  expect(saved.afterClose?.sessionId).toBe(sessionId);
  expectRefused(first.result, REOPEN_COUPON_LINES);
  first.unmount();
  const { coupons: _stripped, ...stripped } = saved;
  await writeOrderDraft(db.order_drafts, { ...stripped, totalMinor: 100 });
  expectRefused((await resume(row.id)).result, REOPENED_SALE_HAS_PAYMENT);
});

it('U23: park and resume preserve the removal, discount basis, rounding and pay-back', async () => {
  const sale = await reopened({ prices: [103, 97], percent: 10, gone: 'item-1' }, { paymentMethods: cashMethods() });
  remove(sale);
  const before = sale.current.order;
  expect(before.totalMinor).toBe(95);
  await act(async () => { expect(await sale.current.park()).toBeNull(); });
  await act(async () => { expect(await sale.current.resume(before.id)).toBeNull(); });
  expect(sale.current.order.lineItems.map((item) => item.productId)).toEqual(['item-0']);
  expect(sale.current.order.reopenedFor).toBe('unknown_variant');
  expect(sale.current.order.discounts[0]).toMatchObject({ value: 20, basisMinor: 200, amountMinor: 10 });
  expect(sale.current.order.cashRoundings).toEqual([{ paymentId: before.payments[0].id, minor: 2 }]);
  expect(await complete(sale)).toMatchObject({ totalMinor: 95, refundDueMinor: 85, payments: [{ amountMinor: 95, paidBackMinor: 85 }] });
});

it('U36a: a coupon drop and removal that balance exactly need no pay-back', async () => {
  const sale = await reopened({ coupon: 30, gone: 'item-1' }, {}, true);
  remove(sale);
  const stored = await complete(sale);
  expect(stored.payments[0]).not.toHaveProperty('paidBackMinor');
  expect(stored).not.toHaveProperty('refundDueMinor');
});

it('U36b: after a coupon drop an underpaid remainder keeps its original rounding', async () => {
  const sale = await reopened({ coupon: 40, oldEntry: 1, gone: 'item-1' }, { paymentMethods: cashMethods() }, true);
  const before = sale.current.order;
  remove(sale);
  expect(sale.current.error).toBeNull();
  expect(sale.current.order.lineItems).toHaveLength(1);
  expect(sale.current.order.cashRoundings).toEqual([{ paymentId: before.payments[0].id, minor: 1 }]);
  expect(sale.current.order.balanceDueMinor).toBe(10);
  expect(sale.current.order.payments).toEqual(before.payments);
});

it.each([true, false])('U34L/U32N: the blocked external method is labelled only when known (%s)', async (known) => {
  const method = paymentMethodOf('external');
  const bank = { ...method, id: 'bank', title: 'Bank transfer', capabilities: { ...method.capabilities, refunds: { via: 'manual', partial: false } } };
  const sale = await reopened({ legs: [cash(20), { ...external(80), methodId: 'bank' }], gone: 'item-0' }, { paymentMethods: known ? [bank] : [method] });
  const fallback = "This payment method can't give a part refund, so this item can't be removed. Ask a manager.";
  expect(REOPEN_LEG_NOT_REFUNDABLE).toBe(fallback);
  expectRefused(sale, known ? "Bank transfer can't give a part refund, so this item can't be removed. Ask a manager." : fallback);
});

it('C1: a kept rounding entry prevents paying its leg back to zero', async () => {
  const sale = await reopened({ prices: [103, 2], legs: [cash(100), cash(1)], oldEntry: -2, gone: 'item-1' }, { paymentMethods: defaultPaymentMethods() });
  expectRefused(sale, REOPEN_ROUNDING_CHANGED, 1);
  expect(sale.current.order.lineItems).toHaveLength(2);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE);
});

it('C2: a capped rounding entry of a whole step refuses the removal', async () => {
  const sale = await reopened({ prices: [101, 2], oldEntry: -3, gone: 'item-1' }, { paymentMethods: cashMethods('nearest', 1) });
  expectRefused(sale, REOPEN_ROUNDING_CHANGED, 1);
});

it('C3: a reopened sale with rounding entries cannot finish without the capability', async () => {
  const sale = await reopened({ prices: [101, 2], oldEntry: -3 }, { capabilities: { orderCreate: 12 }, paymentMethods: cashMethods('nearest', 5) });
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_ROUNDING_CHANGED);
  expect(sale.current.error).not.toMatch(/^finalize:/);
  expect((await db.pos_orders.find().exec()).map((row) => row.id)).toEqual([sale.current.order.id]);
});
