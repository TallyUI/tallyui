import { assert, expect, it } from 'vitest';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import type { OrderPayRecord } from '../order-pay/types';
import { countedTillPayments, drawerCountedPayments, tillPayments, zCountedPayments } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { reportOrderFromPosOrder } from '../reports/adapters';
import { deriveDrawerTerms, pagePaymentRows, paymentLedgerRows, takingsByMethod } from './expected';

const now = '2026-12-21T11:00:00Z';
const order: PosOrder = {
  id: 'local', saleId: 'sale', currency: 'EUR', sessionId: 's1', createdAt: now, updatedAt: now,
  lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  subtotalMinor: 1000, discountMinor: 0, taxMinor: 0, totalMinor: 1000,
  commandId: 'command', syncStatus: 'pending', serverRefs: { orderId: '42', totalMinor: 1000 },
};
const record: OrderPayRecord = {
  attemptId: 'attempt', saleId: 'sale', storeOrderId: '42', currency: 'EUR', sessionId: 's0', paidAt: now,
  readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000, drawerMinor: 600,
  payments: [
    { id: 'p1', method: 'cod', amountMinor: 600, drawer: true },
    { id: 'p2', method: 'stripe', amountMinor: 400, drawer: false },
  ],
};
const session = { id: 's1', countedFloatMinor: 0 };

it('keeps only captured non-cash page rows in the order session with unescaped keys', () => {
  const result = applyOrderPayRecord(order, { ...record, payments: [
    record.payments[0], { ...record.payments[1], method: 'my.gate%way', title: 'Card' },
  ] }, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const card = result.order.payments[1];
  const pageRows = pagePaymentRows([result.order, { ...order, payments: [
    { id: 'terminal', method: 'external', amountMinor: 500 },
    { ...card, amountMinor: 0, paidBackMinor: 400 },
  ] }]);
  expect(pageRows).toStrictEqual([{
    session_id: 's1', kind: 'other', method_id: 'external:my.gate%way', status: 'captured', amountMinor: 400, name: 'Card',
  }]);
  const input = { session: { ...session, countedFloatMinor: 10000 }, movements: [], ledgerRowsBySession: [] };
  expect(deriveDrawerTerms({ ...input, pageRows }).pageTenders).toStrictEqual({ 'external:my.gate%way': { amountMinor: 400, count: 1, name: 'Card' } });
  const skipped = [{ ...pageRows[0], session_id: 's0' }, { ...pageRows[0], status: 'failed' }];
  expect(deriveDrawerTerms({ ...input, pageRows: skipped })).toStrictEqual(deriveDrawerTerms(input));
  const proto = { ...pageRows[0], method_id: '__proto__' };
  const terms = deriveDrawerTerms({ ...input, pageRows: [proto, ...skipped, proto] });
  expect(terms.pageTenders).toStrictEqual({ ['__proto__']: { amountMinor: 800, count: 2, name: 'Card' } });
  expect(terms.sessionSalesMinor).toBe(800);
  expect(terms.expected).toStrictEqual({ cash: 10000 });
});

it('keeps the last captured title for each page tender', () => {
  const row = { session_id: 's1', kind: 'other', method_id: 'external:stripe', status: 'captured', amountMinor: 400, name: 'Card' };
  const terms = deriveDrawerTerms({ session, movements: [], ledgerRowsBySession: [], pageRows: [
    row, { ...row, name: 'Card (Stripe)', amountMinor: 600 }, { ...row, status: 'failed' }, { ...row, session_id: 's0' },
  ] });
  expect(terms.pageTenders).toStrictEqual({ 'external:stripe': { amountMinor: 1000, count: 2, name: 'Card (Stripe)' } });
});

it("1 key counts a page cod payment in its session's cash and reports it without a label", () => {
  const result = applyOrderPayRecord(order, record, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const ledgerRowsBySession = paymentLedgerRows([result.order]);
  expect(ledgerRowsBySession).toStrictEqual([
    { session_id: 's1', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 600 },
  ]);
  const terms = deriveDrawerTerms({ session, movements: [], ledgerRowsBySession });
  expect(terms.cashSales).toStrictEqual({ count: 1, amountMinor: 600 });
  expect(terms.expected).toStrictEqual({ cash: 600 });
  expect(takingsByMethod([result.order], 's1').cash).toStrictEqual({ count: 1, amountMinor: 600 });
  expect(reportOrderFromPosOrder(result.order).payments[0]).toStrictEqual({ method: 'cash', amountMinor: 600 });
  expect({ ...takingsByMethod([result.order], 's0') }).toStrictEqual({});
});

it("keeps page card money out of expected cash and in the session's takings by method", () => {
  const stripe = { ...record.payments[1], amountMinor: 1000 };
  const result = applyOrderPayRecord(order, { ...record, drawerMinor: 0, payments: [stripe] }, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const ledgerRowsBySession = paymentLedgerRows([result.order]);
  expect(ledgerRowsBySession).toStrictEqual([]);
  const terms = deriveDrawerTerms({ session, movements: [], ledgerRowsBySession });
  expect(terms.expected).toStrictEqual({ cash: 0 });
  expect(terms.otherTenders).toStrictEqual({});
  expect({ ...takingsByMethod([result.order], 's1') }).toStrictEqual({ 'external:stripe': { count: 1, amountMinor: 1000 } });
});

it('held page cash counts in no session', () => {
  const result = applyOrderPayRecord({ ...order, sessionId: undefined }, record, {});
  assert(result.kind === 'applied');
  const ledgerRowsBySession = paymentLedgerRows([result.order]);
  expect(ledgerRowsBySession).toStrictEqual([
    { session_id: undefined, kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 600 },
  ]);
  expect(deriveDrawerTerms({ session, movements: [], ledgerRowsBySession }).expected).toStrictEqual({ cash: 0 });
  expect(zCountedPayments(result.order)).toStrictEqual(result.order.payments);
  for (const id of ['s0', 's1']) expect({ ...takingsByMethod([result.order], id) }).toStrictEqual({});
});

it('a page leg is not a till payment', () => {
  const result = applyOrderPayRecord(order, record, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const { payments } = result.order;
  expect(tillPayments(payments)).toStrictEqual([]);
  expect(countedTillPayments(result.order)).toStrictEqual([]);
  const terminal = { id: 'till', method: 'external', amountMinor: 200 } as const;
  const mixed = { ...order, payments: [...payments, terminal] };
  expect(drawerCountedPayments(mixed)).toStrictEqual([payments[0], terminal]);
  expect(zCountedPayments(mixed)).toStrictEqual([...payments, terminal]);
});

it('counts a page leg missing its store payment id only once', () => {
  const result = applyOrderPayRecord(order, record, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const { storePaymentId: _id, ...cash } = result.order.payments[0];
  const damaged = { ...order, payments: [cash, result.order.payments[1]] };
  expect(zCountedPayments(damaged)).toStrictEqual(damaged.payments);
  expect(drawerCountedPayments(damaged)).toStrictEqual([cash]);
  expect(takingsByMethod([damaged], 's1').cash).toStrictEqual({ count: 1, amountMinor: 600 });
});

it('excludes a reversed page leg while the other leg is still being reversed', () => {
  const result = applyOrderPayRecord(order, record, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const [cash, card] = result.order.payments;
  const reversing: PosOrder = { ...result.order, storeSettlement: { kind: 'reverse', state: 'sending', attemptId: 'reverse', at: now,
    legs: [{ paymentId: cash.id, commandId: 'a', done: true }, { paymentId: card.id, commandId: 'b' }] } };
  expect(zCountedPayments(reversing)).toStrictEqual([card]);
  expect(paymentLedgerRows([reversing])).toStrictEqual([]);
  expect({ ...takingsByMethod([reversing], 's1') }).toStrictEqual({ 'external:stripe': { count: 1, amountMinor: 400 } });
});

it("a settled-away order's page cash leaves the drawer", () => {
  const result = applyOrderPayRecord(order, record, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const rejected = {
    ...result.order, syncStatus: 'rejected', error: { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } },
  } as const;
  const settled = { ...result.order, storeSettlement: { kind: 'cancel', state: 'done' } } as const;
  const discarded = { ...result.order, syncStatus: 'rejected',
    payments: result.order.payments.map((leg) => ({ ...leg, paidBackMinor: leg.amountMinor, amountMinor: 0 })) } as const;
  for (const excluded of [settled, rejected, discarded]) {
    expect(drawerCountedPayments(excluded)).toStrictEqual([]);
    expect(zCountedPayments(excluded)).toStrictEqual([]);
    expect(paymentLedgerRows([excluded])).toStrictEqual([]);
    expect({ ...takingsByMethod([excluded], 's1') }).toStrictEqual({});
  }
});
