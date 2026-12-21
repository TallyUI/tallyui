import { assert, expect, it } from 'vitest';
import type { PosOrder } from '../pos-order/types';
import { paymentLedgerRows, takingsByMethod } from '../register/expected';
import { applyOrderPayRecord, bookHeldOrderPayCash, heldOrderPayCash, heldOrderPayCashMinor, type OrderPayRecord } from './index';

const now = '2026-12-21T11:00:00Z';
const order: PosOrder = {
  id: 'local', saleId: 'sale', currency: 'EUR', sessionId: 's0', createdAt: now, updatedAt: now,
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

it('applies a record once', () => {
  const first = applyOrderPayRecord(order, record, { openSessionId: 's1' });
  assert(first.kind === 'applied');
  expect(order.payments).toStrictEqual([]);
  expect(applyOrderPayRecord(first.order, record, { openSessionId: 's2' })).toStrictEqual({ kind: 'already' });
  expect(first.order.payments).toHaveLength(2);
  expect(applyOrderPayRecord(first.order, { ...record, attemptId: 'another' }, {}))
    .toStrictEqual({ kind: 'refused', reason: 'has_payments' });
});

it('books page cash to the session open when the till learns of it', () => {
  const result = applyOrderPayRecord(order, record, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const common = { sessionId: 's1', takenAt: record.paidAt, orderPayAttemptId: record.attemptId };
  expect(result.order).toStrictEqual({ ...order, payments: [
    { ...common, id: '0193eac728a17c45baa7feca6a2dbf06-0', storePaymentId: 'p1', method: 'cash', methodId: 'cod',
      amountMinor: 600, reference: 'Cash on delivery' },
    { ...common, id: '0193eac728a17c45baa7feca6a2dbf06-1', storePaymentId: 'p2', method: 'external', methodId: 'stripe', amountMinor: 400 },
  ] });
  expect(heldOrderPayCash(result.order)).toStrictEqual([]);
  expect(bookHeldOrderPayCash(result.order, 's2')).toBe(result.order);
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
  const result = applyOrderPayRecord(order, record, {});
  assert(result.kind === 'applied');
  const { payments } = result.order;
  expect(payments.map((leg) => leg.storePaymentId)).toStrictEqual(['p1', 'p2']);
  expect(payments.reduce((sum, leg) => sum + leg.amountMinor, 0)).toBe(record.paidMinor);
  for (const leg of payments) expect(leg).not.toHaveProperty('sessionId');
  expect(heldOrderPayCash(result.order)).toStrictEqual([payments[0]]);
  expect(heldOrderPayCashMinor([result.order])).toBe(600);
  const other = { ...order, id: 'other', payments: [{ ...payments[0], amountMinor: 200 }] };
  expect(heldOrderPayCashMinor([result.order, other])).toBe(800);
});

it('books held page cash to the next session that opens', () => {
  const result = applyOrderPayRecord(order, record, {});
  assert(result.kind === 'applied');
  const held = result.order;
  const booked = bookHeldOrderPayCash(held, 's2');
  expect(booked).toStrictEqual({ ...held, payments: held.payments.map((leg) => ({ ...leg, sessionId: 's2' })) });
  expect(heldOrderPayCashMinor([held])).toBe(600);
  expect(heldOrderPayCashMinor([booked])).toBe(0);
  expect(bookHeldOrderPayCash(booked, 's3')).toBe(booked);
  expect(paymentLedgerRows([booked])).toStrictEqual([
    { session_id: 's2', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 600 },
  ]);
  expect({ ...takingsByMethod([booked], 's2') }).toStrictEqual({
    'cash:cod': { count: 1, amountMinor: 600 }, 'external:stripe': { count: 1, amountMinor: 400 },
  });
  const till = { id: 'till', method: 'cash', amountMinor: 50 } as const;
  const mixed = { ...held, payments: [till, booked.payments[0], held.payments[1]] };
  expect(heldOrderPayCash(mixed)).toStrictEqual([]);
  expect(bookHeldOrderPayCash(mixed, 's3').payments).toStrictEqual([till, booked.payments[0], { ...held.payments[1], sessionId: 's3' }]);
});

it('applies a sessions-off record with no session', () => {
  const result = applyOrderPayRecord({ ...order, sessionId: undefined }, {
    ...record, sessionId: undefined, registerId: undefined, drawerMinor: 0, payments: [{ ...cod, drawer: false }, stripe],
  }, {});
  assert(result.kind === 'applied');
  expect(result.order.payments.map((leg) => leg.method)).toStrictEqual(['external', 'external']);
  expect(heldOrderPayCashMinor([result.order])).toBe(0);
  expect(paymentLedgerRows([result.order])).toStrictEqual([]);
});

it('records no payment when the store total differs', () => {
  const coupon = { ...record, payments: [{ ...cod, amountMinor: 900 }], paidMinor: 900, drawerMinor: 900, storeTotalMinor: 900 };
  expect(applyOrderPayRecord(order, coupon, { openSessionId: 's1' })).toStrictEqual({ kind: 'store_total_differs', storeTotalMinor: 900 });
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
