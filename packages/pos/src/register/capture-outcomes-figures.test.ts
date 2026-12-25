// @vitest-environment node
import { expect, it } from 'vitest';
import { addPaymentOutcome } from '../pos-order/capture-state';
import { saleFigures } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { reportOrderFromPosOrder } from '../reports/adapters';
import { deriveExpected, paymentLedgerRows, toCheckLedgerRows } from './expected';

const session = { id: 'open', countedFloatMinor: 0 };
const at = '2026-12-24T10:00:00.000Z';
const card = { id: 'a', method: 'external', amountMinor: 800 } as const;
const amount = (rows: readonly { amountMinor: number }[]) => rows.reduce((sum, row) => sum + row.amountMinor, 0);

function sale(...payments: PosOrder['payments']): PosOrder {
  const totalMinor = amount(payments), netMinor = totalMinor - 100;
  return {
    id: 'sale', saleId: 'sale', commandId: 'command', sessionId: session.id, createdAt: at, updatedAt: at,
    syncStatus: 'applied', serverRefs: { orderId: 'store', totalMinor }, payments,
    warnings: payments.filter(p => p.method === 'external').map(p => ({
      code: 'payment_capture_uncertain', clientPaymentId: p.id, paymentIntentId: 'pi_' + p.id,
    })),
    currency: 'EUR', customer: null, pricesIncludeTax: false,
    taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: netMinor, discountMinor: 0, taxMinor: 100, totalMinor,
    lines: [{ id: 'line', productId: 'item', sku: 'sku', name: 'Item', quantity: 1, unitPriceMinor: netMinor,
      discountMinor: 0, netMinor, taxLines: [{ ratePpm: Math.round(100_000_000 / netMinor), taxMicros: '1000000' }] }],
  };
}

function answer(order: PosOrder, state: 'captured' | 'failed', clientPaymentId = card.id as string) {
  const ids = { clientOrderId: order.id, clientPaymentId };
  expect(addPaymentOutcome(order, state === 'captured' ? { ...ids, state } : { ...ids, state, holdReleased: true }, at)).toBe(true);
}

function check(order: PosOrder, counts: boolean, cash: number, external: number, toCheck: number, failed: number) {
  const figures = saleFigures(order);
  expect(figures.counts).toBe(counts);
  expect(amount(figures.taken)).toBe(cash + external);
  expect(figures.toCheckMinor).toBe(toCheck);
  expect(figures.failedMinor).toBe(failed);
  const ledger = paymentLedgerRows([order]), uncertain = toCheckLedgerRows([order]);
  expect(amount(uncertain)).toBe(toCheck);
  expect(deriveExpected({ session, movements: [], ledgerRowsBySession: [...ledger, ...uncertain] }))
    .toEqual(external ? { cash, external } : { cash });
  const report = reportOrderFromPosOrder(order);
  expect(report.needsPayment).toBe(!counts);
  expect(amount(report.payments)).toBe(cash + external);
  expect(report.needsPayment ? 0 : report.taxMinor).toBe(counts ? 100 : 0);
}

it('R27: the card, transaction and tax count only after capture', () => {
  const order = sale(card);
  check(order, false, 0, 0, 800, 0);
  answer(order, 'captured');
  check(order, true, 0, 800, 0, 0);
});

it('R28: failed money leaves to-check and stays out of takings', () => {
  const order = sale(card);
  answer(order, 'failed');
  check(order, false, 0, 0, 0, 800);
});

it('R29: split sale cash stays taken and expected in all three states', () => {
  const order = sale({ id: 'cash', method: 'cash', amountMinor: 500 }, card);
  check(order, false, 500, 0, 800, 0);
  const failed = structuredClone(order);
  answer(failed, 'failed');
  check(failed, false, 500, 0, 0, 800);
  answer(order, 'captured');
  check(order, true, 500, 800, 0, 0);
});

it('R30: one card counts immediately, the transaction only after both are captured', () => {
  const order = sale(card, { ...card, id: 'b', amountMinor: 400 });
  check(order, false, 0, 0, 1200, 0);
  answer(order, 'captured');
  check(order, false, 0, 800, 400, 0);
  answer(order, 'captured', 'b');
  check(order, true, 0, 1200, 0, 0);
});
