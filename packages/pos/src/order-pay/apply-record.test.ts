import { assert, expect, it } from 'vitest';
import type { PosOrder } from '../pos-order/types';
import { paymentLedgerRows, takingsByMethod } from '../register/expected';
import { RegisterSessionClosedError, type RegisterSessionCollection } from '../register/session-store';
import { applyOrderPayRecord, bookHeldOrderPay, heldOrderPayCash, heldOrderPayCashMinor, type OrderPayRecord } from './index';

const now = '2026-12-21T11:00:00Z';
const order: PosOrder = {
  id: 'local', saleId: 'sale', currency: 'EUR', createdAt: now, updatedAt: now,
  lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  subtotalMinor: 1000, discountMinor: 0, taxMinor: 0, totalMinor: 1000,
  commandId: 'command', syncStatus: 'pending', serverRefs: { orderId: '42', totalMinor: 1000 },
};
const cod = { id: 'p1', method: 'cod', title: 'Cash on delivery', amountMinor: 600, drawer: true };
const stripe = { id: 'p2', method: 'stripe', amountMinor: 400, drawer: false };
const record: OrderPayRecord = {
  attemptId: '0193eac7-28a1-7c45-baa7-feca6a2dbf06', saleId: 'sale', storeOrderId: '42',
  currency: 'EUR', sessionId: 's0', registerId: 'r0', paidAt: '2026-12-21T11:05:00Z',
  payments: [cod, stripe], paidMinor: 1000, drawerMinor: 600, storeTotalMinor: 1000, readTotalMinor: 1000,
};

const sessions = { storageInstance: {
  findDocumentsById: async ([id]: string[]) => [{ id, status: id === 's0' ? 'closed' : 'open' }],
} } as unknown as RegisterSessionCollection;

it('applies a record once', () => {
  const first = applyOrderPayRecord(order, record, {});
  assert(first.kind === 'applied');
  expect(order.payments).toStrictEqual([]);
  expect(applyOrderPayRecord(first.order, record, { openSessionId: 's2' })).toStrictEqual({ kind: 'already' });
  expect(first.order.payments).toHaveLength(2);
  expect(applyOrderPayRecord(first.order, { ...record, attemptId: 'another' }, { openSessionId: 's1' }))
    .toStrictEqual({ kind: 'refused', reason: 'session' });
  expect(applyOrderPayRecord(first.order, { ...record, attemptId: 'another' }, {}))
    .toStrictEqual({ kind: 'refused', reason: 'has_payments' });
});

it.each([['s0', 's1'], ['s0', undefined], [undefined, 's1']])('refuses order session %s with %s open', (sessionId, openSessionId) => {
  const sale = { ...order, sessionId };
  const before = structuredClone(sale);
  expect(applyOrderPayRecord(sale, record, { openSessionId })).toStrictEqual({ kind: 'refused', reason: 'session' });
  expect(sale).toStrictEqual(before);
});

it("counts page cash in the order's open session", async () => {
  const stamped = { ...order, sessionId: 's1' };
  const result = applyOrderPayRecord(stamped, record, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const common = { takenAt: record.paidAt, orderPayAttemptId: record.attemptId };
  expect(result.order).toStrictEqual({ ...stamped, payments: [
    { ...common, id: '0193eac728a17c45baa7feca6a2dbf06-0', storePaymentId: 'p1', method: 'cash', methodId: 'cod',
      amountMinor: 600, reference: 'Cash on delivery' },
    { ...common, id: '0193eac728a17c45baa7feca6a2dbf06-1', storePaymentId: 'p2', method: 'external', methodId: 'stripe', amountMinor: 400 },
  ] });
  expect(heldOrderPayCash(result.order, 'r1')).toStrictEqual([]);
  expect(await bookHeldOrderPay(result.order, 's2', sessions, 'r1')).toBe(result.order);
});

it('gives every page leg its own id', () => {
  const result = applyOrderPayRecord(order, { ...record, payments: [cod, { ...stripe, method: 's'.repeat(65) }] }, {});
  assert(result.kind === 'applied');
  const [cash, card] = result.order.payments;
  expect(cash.id).not.toBe(card.id);
  expect(cash.id.length).toBeLessThanOrEqual(36);
  expect(card.id.length).toBeLessThanOrEqual(36);
  expect(card.methodId).toBe('s'.repeat(64));
});

it('holds page cash as unknown when no session is open', () => {
  const result = applyOrderPayRecord(order, record, { registerId: 'r1' });
  assert(result.kind === 'applied');
  const { payments } = result.order;
  expect(result.order).not.toHaveProperty('sessionId');
  expect(payments.map((leg) => leg.storePaymentId)).toStrictEqual(['p1', 'p2']);
  expect(payments.reduce((sum, leg) => sum + leg.amountMinor, 0)).toBe(record.paidMinor);
  for (const leg of payments) expect(leg).not.toHaveProperty('sessionId');
  expect(heldOrderPayCash(result.order, 'r1')).toStrictEqual([payments[0]]);
  expect(heldOrderPayCashMinor([result.order], 'r1')).toBe(600);
  const other = { ...order, id: 'other', payments: [{ ...payments[0], amountMinor: 200 }] };
  expect(heldOrderPayCashMinor([result.order, other], 'r1')).toBe(800);
  const mixed = [result.order, { ...other, currency: 'USD' }];
  expect(heldOrderPayCashMinor(mixed, 'r1', 'EUR')).toBe(600);
  expect(heldOrderPayCashMinor(mixed, 'r1', 'eur')).toBe(600);
  expect(heldOrderPayCashMinor(mixed, 'r1')).toBe(800);
});

it('books held page cash to the next session that opens', async () => {
  const result = applyOrderPayRecord(order, record, { registerId: 'r1' });
  assert(result.kind === 'applied');
  const held = result.order;
  const booked = await bookHeldOrderPay(held, 's2', sessions, 'r1');
  expect(booked).toStrictEqual({ ...held, sessionId: 's2' });
  expect(heldOrderPayCashMinor([held], 'r1')).toBe(600);
  expect(heldOrderPayCashMinor([booked], 'r1')).toBe(0);
  expect(await bookHeldOrderPay(booked, 's3', sessions, 'r1')).toBe(booked);
  expect(paymentLedgerRows([booked])).toStrictEqual([
    { session_id: 's2', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 600 },
  ]);
  expect({ ...takingsByMethod([booked], 's2') }).toStrictEqual({
    'cash:cod': { count: 1, amountMinor: 600 }, 'external:stripe': { count: 1, amountMinor: 400 },
  });
  const till = { id: 'till', method: 'cash', amountMinor: 50 } as const;
  const mixed = { ...booked, payments: [till, booked.payments[0], held.payments[1]] };
  expect(heldOrderPayCash(mixed, 'r1')).toStrictEqual([]);
  expect((await bookHeldOrderPay(mixed, 's3', sessions, 'r1')).payments).toStrictEqual([till, booked.payments[0], held.payments[1]]);
});

it('keeps page cash held when the session is closed', async () => {
  const result = applyOrderPayRecord(order, record, { registerId: 'r1' });
  assert(result.kind === 'applied');
  await expect(bookHeldOrderPay(result.order, 's0', sessions, 'r1')).rejects.toBeInstanceOf(RegisterSessionClosedError);
  expect(heldOrderPayCashMinor([result.order], 'r1')).toBe(600);
});

it('leaves excluded sales out of held cash and never books an already counted sale', async () => {
  const result = applyOrderPayRecord(order, record, { registerId: 'r1' });
  assert(result.kind === 'applied');
  const sale = result.order;
  const excluded: PosOrder[] = [
    { ...sale, storeSettlement: { kind: 'cancel', state: 'done', attemptId: 'cancel', at: now } },
    { ...sale, syncStatus: 'rejected', error: { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } },
    { ...sale, syncStatus: 'rejected', payments: sale.payments.map((leg) => ({ ...leg, paidBackMinor: leg.amountMinor, amountMinor: 0 })) },
  ];
  for (const skipped of excluded) {
    expect(heldOrderPayCash(skipped, 'r1')).toStrictEqual([]);
    expect(await bookHeldOrderPay(skipped, 's2', sessions, 'r1')).toBe(skipped);
  }
  const counted = { ...sale, countedInClosureOf: 's0' };
  expect(await bookHeldOrderPay(counted, 's2', sessions, 'r1')).toBe(counted);
});

it("never holds or books a late sale's own till cash", async () => {
  const late: PosOrder = { ...order, lateSessionId: 's0', payments: [{ id: 'till', method: 'cash', amountMinor: 1000 }] };
  expect(heldOrderPayCashMinor([late], 'r1')).toBe(0);
  expect(await bookHeldOrderPay(late, 's2', sessions, 'r1')).toBe(late);
});

it('applies a sessions-off record with no session', async () => {
  const result = applyOrderPayRecord({ ...order, sessionId: undefined }, {
    ...record, sessionId: undefined, registerId: undefined, drawerMinor: 0, payments: [{ ...cod, drawer: false }, stripe],
  }, {});
  assert(result.kind === 'applied');
  expect(result.order.payments.map((leg) => leg.method)).toStrictEqual(['external', 'external']);
  expect(heldOrderPayCashMinor([result.order], 'r1')).toBe(0);
  expect(await bookHeldOrderPay(result.order, 's2', sessions, 'r1')).toBe(result.order);
  expect(paymentLedgerRows([result.order])).toStrictEqual([]);
});

it('records no payment when the store total differs', () => {
  const coupon = { ...record, payments: [{ ...cod, amountMinor: 900 }], paidMinor: 900, drawerMinor: 900, storeTotalMinor: 900 };
  expect(applyOrderPayRecord(order, coupon, {})).toStrictEqual({ kind: 'store_total_differs', storeTotalMinor: 900 });
  expect(order.payments).toStrictEqual([]);
});

it('refuses a record whose payments do not add up to the store total', () => {
  expect(applyOrderPayRecord(order, { ...record, storeTotalMinor: 900 }, {})).toStrictEqual({ kind: 'refused', reason: 'unclear' });
  expect(order.payments).toStrictEqual([]);
});

it('refuses a payment the store gives no id', () => {
  for (const id of [undefined, '']) {
    expect(applyOrderPayRecord(order, { ...record, payments: [cod, { ...stripe, id }] }, {}))
      .toStrictEqual({ kind: 'refused', reason: 'unclear' });
  }
  expect(order.payments).toStrictEqual([]);
});

it('refuses a currency that differs only in case', () => {
  expect(applyOrderPayRecord(order, { ...record, currency: 'eur' }, {})).toStrictEqual({ kind: 'refused', reason: 'unreadable' });
  expect(order.payments).toStrictEqual([]);
});

it('never rewrites an order that holds payments', () => {
  for (const payment of [
    { id: 'old', method: 'cash', amountMinor: 100 },
    { id: 'locked', method: 'external', storePaymentId: 'p1', amountMinor: 600 },
  ] as const) {
    const old = { ...order, payments: [{ ...payment }] };
    expect(applyOrderPayRecord(old, record, {})).toStrictEqual({ kind: 'refused', reason: 'has_payments' });
    expect(old).toStrictEqual({ ...order, payments: [payment] });
  }
});

it('refuses a record for another sale or store order', () => {
  const mismatch = { kind: 'refused', reason: 'mismatch' };
  const link = { recordId: order.id, storeOrderId: record.storeOrderId };
  const { serverRefs: _refs, ...pushed } = order;
  expect(applyOrderPayRecord(order, { ...record, saleId: 'other' }, { link })).toStrictEqual(mismatch);
  expect(applyOrderPayRecord(order, { ...record, storeOrderId: 'other' }, {})).toStrictEqual(mismatch);
  expect(applyOrderPayRecord({ ...order, serverRefs: { orderId: 'other', totalMinor: 1000 } }, record, { link })).toStrictEqual(mismatch);
  expect(applyOrderPayRecord(pushed, record, {})).toStrictEqual(mismatch);
  expect(applyOrderPayRecord(pushed, record, { link: { ...link, recordId: 'other' } })).toStrictEqual(mismatch);
  expect(applyOrderPayRecord(pushed, record, { link: { ...link, storeOrderId: 'other' } })).toStrictEqual(mismatch);
  const result = applyOrderPayRecord(pushed, record, { link });
  assert(result.kind === 'applied');
  expect(result.order).not.toHaveProperty('serverRefs');
  expect(applyOrderPayRecord(result.order, record, {})).toStrictEqual(mismatch);
  expect(pushed.payments).toStrictEqual([]);
});
