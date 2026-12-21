import { assert, expect, it } from 'vitest';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import type { OrderPayRecord } from '../order-pay/types';
import { countedTillPayments, drawerCountedPayments, tillPayments, zCountedPayments } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { deriveDrawerTerms, paymentLedgerRows, takingsByMethod } from './expected';

const now = '2026-12-21T11:00:00Z';
const order: PosOrder = {
  id: 'local', saleId: 'sale', currency: 'EUR', sessionId: 's0', createdAt: now, updatedAt: now,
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

it("counts a page cod payment in its session's cash", () => {
  const result = applyOrderPayRecord(order, record, { openSessionId: 's1' });
  assert(result.kind === 'applied');
  const ledgerRowsBySession = paymentLedgerRows([result.order]);
  expect(ledgerRowsBySession).toStrictEqual([
    { session_id: 's1', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 600 },
  ]);
  const terms = deriveDrawerTerms({ session, movements: [], ledgerRowsBySession });
  expect(terms.cashSales).toStrictEqual({ count: 1, amountMinor: 600 });
  expect(terms.expected).toStrictEqual({ cash: 600 });
  expect(takingsByMethod([result.order], 's1')['cash:cod']).toStrictEqual({ count: 1, amountMinor: 600 });
  expect({ ...takingsByMethod([result.order], 's0') }).toStrictEqual({});
});

it("keeps page card money out of expected cash and in the Z's method totals", () => {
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
  const result = applyOrderPayRecord(order, record, {});
  assert(result.kind === 'applied');
  expect(paymentLedgerRows([result.order])).toStrictEqual([]);
  expect(zCountedPayments(result.order)).toStrictEqual([]);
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
  expect(drawerCountedPayments(mixed)).toStrictEqual([terminal, payments[0]]);
  expect(zCountedPayments(mixed)).toStrictEqual([terminal, ...payments]);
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
