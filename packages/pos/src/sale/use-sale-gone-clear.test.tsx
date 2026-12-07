import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as orderApi from '../order';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { uuidv7 } from '../pos-order/uuidv7';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import * as goneLine from './gone-line';
import { DISCARD_PAY_BACK_DONE, DISCARD_PAY_BACK_FAILED, REOPEN_DISCARD_PAY_BACK_UNAVAILABLE, REOPEN_LINE_UNAVAILABLE, REOPEN_LINE_UNAVAILABLE_DISCARD, useSale } from './use-sale';

const currency = 'EUR', registerId = 'register-a', sessionId = 'session-a', capabilities = { orderCreate: 12, cashRounding: true };
const taxProps = { pricesIncludeTax: false, ratesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProps);
const onlyA = (productId: string): boolean => productId === 'A';
const allGone = () => true, allSold = () => false;
type Lookup = Parameters<typeof useSale>[1]['variantGone'];
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;

beforeEach(async () => {
  db = await createRxDatabase({ name: `goneclear${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderApi.orderDraftSchema }, register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-05T08:00:00Z', counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

async function draft(variantGone = onlyA, coupon = 0, code = 'unknown_variant', options?: { withoutCoupons: true }, rounding = 0) {
  const builder = orderApi.createOrderBuilder({ currency, taxContext });
  const lines = ['A', 'B'].map((productId, index) => builder.addLine({ productId, variantId: `v-${productId}`, name: productId,
    unitPrice: { amount: [70, 30][index], currency } }));
  if (coupon) builder.setCoupons(['save'], { kind: 'store-priced', basis: orderApi.couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'save', lines: [{ lineId: lines[0], amountMinor: coupon }] }]]) });
  const paymentId = builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor + rounding, sessionId });
  if (rounding) builder.addCashRounding({ paymentId, minor: rounding });
  const row: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId, syncStatus: 'rejected', error: { code, message: 'x' } };
  await db.pos_orders.insert(row);
  await reopenRefusedOrder(row.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, capabilities, taxContext, variantGone }, options);
  return row;
}
function renderSale(saleCapabilities = capabilities) {
  const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...taxProps}>{children}</TaxProvider>;
  return renderHook(({ variantGone }: { variantGone: Lookup }) => useSale({ currency }, { registerId, cashierRef: 'cashier', capabilities: saleCapabilities, variantGone,
    drafts: db.order_drafts, orders: db.pos_orders, session: { id: sessionId, sessions: db.register_sessions },
    onSaleCompleted: async (order) => { await db.pos_orders.insert(order); } }), { wrapper, initialProps: { variantGone: undefined as Lookup } });
}
type Sale = ReturnType<typeof renderSale>['result'];
async function resume(sale: Sale, id: string) {
  await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
}
async function reopened(variantGone = onlyA, coupon = 0) {
  const row = await draft(variantGone, coupon), { result: sale, rerender } = renderSale();
  await resume(sale, row.id);
  return { row, sale, rerender };
}
async function complete(sale: Sale) {
  const saleId = sale.current.order.id;
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBeNull();
  expect(sale.current.stage.kind).toBe('receipt');
  return (await db.pos_orders.findOne({ selector: { saleId } }).exec())!.toJSON();
}

it('V1: undefined leaves the reopened mark untouched through renders', async () => {
  const { sale, rerender } = await reopened();
  const before = sale.current.order;
  rerender({ variantGone: undefined });
  expect(sale.current.order).toBe(before);
  expect(sale.current.order.lineItems[0].unavailable).toBe(true);
});

it('V2: a loaded catalogue clears the mark and the gone-line hint', async () => {
  const { sale, rerender } = await reopened();
  expect(goneLine.goneLineWayOut(sale.current.order)).toBe('remove');
  rerender({ variantGone: allSold });
  expect(sale.current.order.lineItems[0]).not.toHaveProperty('unavailable');
  expect(goneLine.goneLineWayOut(sale.current.order)).toBeNull();
});

it('V3: a still-gone variant keeps its mark', async () => {
  const { sale, rerender } = await reopened();
  const lookup = vi.fn(onlyA);
  rerender({ variantGone: lookup });
  expect(lookup).toHaveBeenCalledWith('A', 'v-A');
  expect(sale.current.order.lineItems[0].unavailable).toBe(true);
});

it('V4: a changed catalogue clears A without marking B', async () => {
  const { sale, rerender } = await reopened();
  expect(sale.current.order.lineItems.map((line) => line.unavailable)).toEqual([true, undefined]);
  rerender({ variantGone: (productId) => productId === 'B' });
  for (const line of sale.current.order.lineItems) expect(line).not.toHaveProperty('unavailable');
});

it('V5: neither a new sale nor another reopen code invokes clearUnavailable', async () => {
  const row = await draft(allGone, 0, 'total_mismatch');
  const created = vi.spyOn(orderApi, 'createOrderBuilder'), restored = vi.spyOn(orderApi, 'restoreOrderDraft');
  const { result: sale, rerender } = renderSale();
  const fresh = sale.current.order, freshClear = vi.spyOn(created.mock.results[0].value, 'clearUnavailable');
  rerender({ variantGone: allSold });
  expect(sale.current.order).toBe(fresh);
  expect(freshClear).not.toHaveBeenCalled();
  rerender({ variantGone: undefined });
  await resume(sale, row.id);
  const other = sale.current.order, otherClear = vi.spyOn(restored.mock.results[0].value, 'clearUnavailable');
  rerender({ variantGone: allSold });
  expect(sale.current.order).toBe(other);
  expect(otherClear).not.toHaveBeenCalled();
});

it('V6: no catalogue check runs on a receipt; a subsequent live draft is checked', async () => {
  const { sale, rerender } = await reopened(allSold);
  await complete(sale);
  const check = vi.spyOn(goneLine, 'goneMarksToClear'), receipt = sale.current.order;
  rerender({ variantGone: allSold });
  expect(check).not.toHaveBeenCalled();
  expect(sale.current.order).toBe(receipt);
  act(() => { sale.current.newSale(); });
  const next = await draft();
  await resume(sale, next.id);
  expect(sale.current.order.lineItems[0]).not.toHaveProperty('unavailable');
});

it('V7: a check skipped while complete is in flight clears on the next idle render', async () => {
  const { sale, rerender } = await reopened();
  let pending!: Promise<void>;
  act(() => { pending = sale.current.complete(); rerender({ variantGone: allSold }); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE);
  expect(sale.current.order.lineItems[0].unavailable).toBe(true);
  await act(async () => { await pending; });
  rerender({ variantGone: allSold });
  expect(sale.current.order.lineItems[0]).not.toHaveProperty('unavailable');
});

it('V8: clearing B alone on a paid all-marked sale is held; discard pays back the full total', async () => {
  const { sale, row, rerender } = await reopened(allGone);
  expect(goneLine.goneLineWayOut(sale.current.order)).toBe('discard');
  rerender({ variantGone: onlyA });
  expect(sale.current.order.lineItems[1]).toMatchObject({ productId: 'B', unavailable: true });
  expect(goneLine.goneLineWayOut(sale.current.order)).toBe('discard');
  expect(sale.current.discardPayBack()).toMatchObject({ totalMinor: row.totalMinor });
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBeNull(); });
  expect((await db.pos_orders.findOne(row.id).exec())!.toJSON().payments).toMatchObject([{ paidBackMinor: row.totalMinor, paidBackKind: 'cash_returned' }]);
});

it('V9: clearing every mark allows the full original sale with no pay-back', async () => {
  const { sale, row, rerender } = await reopened(allGone);
  expect(goneLine.goneLineWayOut(sale.current.order)).toBe('discard');
  rerender({ variantGone: allSold });
  expect(goneLine.goneLineWayOut(sale.current.order)).toBeNull();
  const successor = await complete(sale);
  expect(successor.totalMinor).toBe(row.totalMinor);
  expect(successor.lines.map((line) => line.productId)).toEqual(['A', 'B']);
  expect(successor.payments).toMatchObject([{ method: 'cash', amountMinor: row.totalMinor }]);
  expect(successor.payments[0]).not.toHaveProperty('paidBackMinor');
  expect(successor).not.toHaveProperty('refundDueMinor');
});

it('V10: clearing a coupon sale leaves its carried coupon and full payment on the successor', async () => {
  const { sale, row, rerender } = await reopened(onlyA, 10);
  expect(goneLine.goneLineWayOut(sale.current.order)).toBe('discard');
  rerender({ variantGone: allSold });
  expect(goneLine.goneLineWayOut(sale.current.order)).toBeNull();
  const successor = await complete(sale);
  expect(successor.coupons).toMatchObject([{ code: 'save', couponId: 'save', discountMinor: 10, carried: true }]);
  expect(successor.totalMinor).toBe(row.totalMinor);
  expect(successor.payments).toMatchObject([{ method: 'cash', amountMinor: row.payments[0].amountMinor }]);
  expect(successor.payments[0]).not.toHaveProperty('paidBackMinor');
});

it('V11: a clear invalidates an open discard preview without changing the original or resetting the sale', async () => {
  const { sale, row, rerender } = await reopened(allGone);
  expect(sale.current.discardPayBack()).toStrictEqual({ cuts: [{ paymentId: sale.current.order.payments[0].id, minor: 100, kind: 'cash_returned' }], totalMinor: 100 });
  rerender({ variantGone: allSold });
  expect(sale.current.discardPayBack()).toBeNull();
  const live = sale.current.order, original = (await db.pos_orders.findOne(row.id).exec())!.toJSON();
  for (const leg of original.payments) expect(leg).not.toHaveProperty('paidBackMinor');
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBe(REOPEN_DISCARD_PAY_BACK_UNAVAILABLE); });
  expect((await db.pos_orders.findOne(row.id).exec())!.toJSON()).toStrictEqual(original);
  expect(sale.current.order).toBe(live);
});

it('V12: a check waits during park, then clears the resumed sale without rewriting the draft', async () => {
  const { sale, row, rerender } = await reopened();
  let parking!: Promise<string | null>;
  act(() => { parking = sale.current.park(); rerender({ variantGone: allSold }); });
  expect(sale.current.order.lineItems[0].unavailable).toBe(true);
  await act(async () => { expect(await parking).toBeNull(); });
  const parked = (await db.order_drafts.findOne(row.id).exec())!;
  expect(JSON.parse(parked.toJSON().data).lineItems[0].unavailable).toBe(true);
  const operations: string[] = [], subscription = db.order_drafts.$.subscribe((event) => operations.push(event.operation));
  await resume(sale, row.id);
  expect(sale.current.order.lineItems[0]).not.toHaveProperty('unavailable');
  expect(operations).toEqual(['DELETE']);
  subscription.unsubscribe();
});

it('V13: the last mark clearing drops the stale gone-line error and publishes no paidBack event', async () => {
  const { sale, rerender } = await reopened();
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE);
  rerender({ variantGone: allSold });
  expect(sale.current.order.lineItems[0]).not.toHaveProperty('unavailable');
  expect(sale.current.error).toBeNull();
  expect(sale.current.paidBack).toBeNull();
});

it('V14: a new lookup giving the same answers does not clear twice or replace the snapshot', async () => {
  const restored = vi.spyOn(orderApi, 'restoreOrderDraft');
  const { sale, rerender } = await reopened();
  const clear = vi.spyOn(restored.mock.results[0].value, 'clearUnavailable');
  rerender({ variantGone: allSold });
  expect(clear).toHaveBeenCalledTimes(1);
  const cleared = sale.current.order;
  rerender({ variantGone: () => false });
  expect(clear).toHaveBeenCalledTimes(1);
  expect(sale.current.order).toBe(cleared);
});

it('V15: after the original records a pay-back, a failed discard keeps both marks and cannot complete', async () => {
  const { sale, row, rerender } = await reopened(allGone);
  const original = (await db.pos_orders.findOne(row.id).exec())!;
  const modify = original.incrementalModify;
  Object.defineProperty(original, 'incrementalModify', { value: async (...args: Parameters<typeof modify>) => {
    await modify(...args);
    throw new Error('failed after the write');
  } });
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBe(DISCARD_PAY_BACK_FAILED); });
  expect((await db.pos_orders.findOne(row.id).exec())!.toJSON().payments[0].paidBackMinor).toBeGreaterThan(0);
  rerender({ variantGone: allSold });
  expect(sale.current.order.lineItems.map((line) => line.unavailable)).toEqual([true, true]);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(REOPEN_LINE_UNAVAILABLE_DISCARD);
  expect((await db.pos_orders.find().exec()).map((doc) => doc.id)).toEqual([row.id]);
});

it('V16: with a new live payment on an all-marked sale, a partial clear is still held', async () => {
  const row = await draft(allGone, 10, 'unknown_variant', { withoutCoupons: true });
  const { result: sale, rerender } = renderSale();
  await resume(sale, row.id);
  act(() => { expect(sale.current.addTender({ method: 'cash', amountMinor: 10 })).not.toBeNull(); });
  expect(sale.current.order.payments.map((leg) => leg.reopened)).toEqual([true, undefined]);
  expect(goneLine.goneLineWayOut(sale.current.order)).toBe('discard');
  rerender({ variantGone: onlyA });
  expect(sale.current.order.lineItems.map((line) => line.unavailable)).toEqual([true, true]);
  expect(goneLine.goneLineWayOut(sale.current.order)).toBe('discard');
});

it('V17: after park and resume, a paid-back original prevents completion even after a full clear', async () => {
  const { sale, row, rerender } = await reopened(allGone);
  const original = (await db.pos_orders.findOne(row.id).exec())!;
  const modify = original.incrementalModify;
  Object.defineProperty(original, 'incrementalModify', { value: async (...args: Parameters<typeof modify>) => {
    await modify(...args);
    throw new Error('failed after the write');
  } });
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBe(DISCARD_PAY_BACK_FAILED); });
  expect((await db.pos_orders.findOne(row.id).exec())!.toJSON().payments[0].paidBackMinor).toBeGreaterThan(0);
  await act(async () => { expect(await sale.current.park()).toBeNull(); });
  await resume(sale, row.id);
  rerender({ variantGone: allSold });
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(DISCARD_PAY_BACK_DONE);
  expect(sale.current.stage.kind).not.toBe('receipt');
  expect((await db.pos_orders.find().exec()).map((doc) => doc.id)).toEqual([row.id]);
  expect(sale.current.order.id).not.toBe(row.id);
  expect(sale.current.order.lineItems).toHaveLength(0);
  expect(await db.order_drafts.findOne(row.id).exec()).toBeNull();
});

it('V18: without cash rounding, old rounding entries hold a full clear', async () => {
  const row = await draft(allGone, 2, 'unknown_variant', undefined, 2);
  const { result: sale, rerender } = renderSale({ ...capabilities, cashRounding: false });
  await resume(sale, row.id);
  expect(sale.current.order.cashRoundings).toEqual([{ paymentId: sale.current.order.payments[0].id, minor: 2 }]);
  rerender({ variantGone: allSold });
  expect(sale.current.order.lineItems.map((line) => line.unavailable)).toEqual([true, true]);
});
