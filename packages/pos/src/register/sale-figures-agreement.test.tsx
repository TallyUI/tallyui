import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { posOrderCollection } from '../pos-order/schema';
import { saleFigures } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { reportOrderFromPosOrder } from '../reports/adapters';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { openSession } from './session-store';
import { useRegisterSession } from './use-register-session';

const registerId = 'register', storeKey = 'store', at = '2026-12-24T10:00:00.000Z';
let db: RxDatabase, sessionId: string, orders: PosOrder[];

const amount = (payments: readonly { amountMinor: number }[]) => payments.reduce((sum, p) => sum + p.amountMinor, 0);

function sale(id: string, payments: PosOrder['payments'], warnings: PosOrder['warnings'] = []): PosOrder {
  const total = amount(payments);
  return {
    id, saleId: id, commandId: id, sessionId, createdAt: at, updatedAt: at, syncStatus: 'applied', warnings,
    payments, currency: 'EUR', customer: null, pricesIncludeTax: false,
    taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: total, discountMinor: 0, taxMinor: 0, totalMinor: total,
    lines: [{ id: 'line', productId: 'item', sku: 'sku', name: 'Item', quantity: 1, unitPriceMinor: total,
      discountMinor: 0, netMinor: total, taxLines: [{ ratePpm: 0, taxMicros: '0' }] }],
  };
}

beforeEach(async () => {
  db = await createRxDatabase({ name: 'figures' + Math.random().toString(36).slice(2),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ sessions: registerSessionCreator(), movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, pos_orders: posOrderCollection() });
  await ensureRegister(db.sessions, 'web');
  sessionId = (await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: 0, countedFloatMinor: 0,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 } })).id;
  orders = [
    sale('cash', [{ id: 'a', method: 'cash', amountMinor: 100 }]),
    sale('card', [{ id: 'b', method: 'external', amountMinor: 200 }]),
    sale('failed', [{ id: 'c', method: 'external', amountMinor: 400 }],
      [{ code: 'payment_capture_failed', clientPaymentId: 'c', paymentIntentId: 'pi_c', holdReleased: true }]),
    sale('uncertain', [{ id: 'd', method: 'external', amountMinor: 800 }],
      [{ code: 'payment_capture_uncertain', clientPaymentId: 'd', paymentIntentId: 'pi_d' }]),
    sale('mixed', [{ id: 'e', method: 'cash', amountMinor: 1600 }, { id: 'f', method: 'external', amountMinor: 3200 }],
      [{ code: 'payment_capture_failed', clientPaymentId: 'f', paymentIntentId: 'pi_f', holdReleased: true }]),
  ];
  for (const order of orders) await db.pos_orders.insert(order);
});
afterEach(async () => { cleanup(); await db.remove(); });

async function register() {
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.sessions, movements: db.movements, closures: db.closures, orders: db.pos_orders, register: db.sessions,
    registerId, storeKey, enabled: true, actor: { id: '7', name: 'Pat' }, currency: 'EUR',
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  }));
  await waitFor(() => expect(result.current.session?.id).toBe(sessionId));
  return result;
}

function totals() {
  const figures = orders.map(order => saleFigures(order));
  const taken = figures.flatMap(row => row.taken);
  const lines = orders.filter((_, i) => figures[i].counts).flatMap(order => order.lines);
  return {
    count: figures.filter(row => row.counts).length,
    net: lines.reduce((sum, line) => sum + line.netMinor, 0),
    taken: amount(taken),
    methods: {
      cash: { sales_minor: amount(taken.filter(p => p.method === 'cash')), refunds_minor: 0 },
      external: { sales_minor: amount(taken.filter(p => p.method === 'external')), refunds_minor: 0 },
    },
    toCheck: figures.reduce((sum, row) => sum + row.toCheckMinor, 0),
    failed: figures.reduce((sum, row) => sum + row.failedMinor, 0),
  };
}

const methods = { cash: { sales_minor: 1700, refunds_minor: 0 }, external: { sales_minor: 200, refunds_minor: 0 } };

it('G1: five sales count twice and separate takings, unconfirmed and failed money', () => {
  expect(totals()).toEqual({ count: 2, net: 300, taken: 1900, methods, toCheck: 800, failed: 3600 });
});

it('G2: the open drawer agrees with the five sales', async () => {
  const { current } = await register();
  const figures = totals();
  expect(current.salesCount).toBe(figures.count);
  expect(current.salesCount).toBe(2);
  expect(current.paymentMethods).toEqual(figures.methods);
  expect(current.paymentMethods).toEqual(methods);
  expect(current.terms?.cardsToCheck?.amountMinor).toBe(figures.toCheck);
  expect(current.terms?.cardsToCheck).toEqual({ count: 1, amountMinor: 800 });
});

it('G3: the closure agrees on transactions, tax base, takings and cards to check', async () => {
  const result = await register();
  const figures = totals();
  const { breakdowns } = await act(() => result.current.actions.closeSession({ counted: { cash: 1700, external: 200 } }));
  expect(breakdowns.transaction_count).toBe(figures.count);
  expect(breakdowns.transaction_count).toBe(2);
  const rates = Object.values(breakdowns.tax_rates as Record<string, { net_minor: number }>);
  expect(rates.reduce((sum, row) => sum + row.net_minor, 0)).toBe(figures.net);
  expect(rates).toMatchObject([{ net_minor: 300, tax_minor: 0 }]);
  expect(breakdowns.payment_methods).toEqual(figures.methods);
  expect(breakdowns.payment_methods).toEqual(methods);
  expect(breakdowns.cards_to_check).toEqual({ count: 1, amount_minor: figures.toCheck });
  expect(breakdowns.cards_to_check).toEqual({ count: 1, amount_minor: 800 });
});

it('G4: the report agrees sale by sale on payment status and takings', () => {
  const rows = orders.map(order => {
    const report = reportOrderFromPosOrder(order);
    const figures = saleFigures(order);
    expect(report.needsPayment).toBe(!figures.counts);
    expect(amount(report.payments)).toBe(amount(figures.taken));
    return [report.needsPayment, amount(report.payments)];
  });
  expect(rows).toEqual([[false, 100], [false, 200], [true, 0], [true, 0], [true, 1600]]);
});
