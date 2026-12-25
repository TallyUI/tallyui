import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPaymentOutcome } from '../pos-order/capture-state';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { adoptRegisterResults, takeOverSession } from './register-adoption';
import { reconcileRegisterCommands, registerCommandCollection, type RegisterCommandCollection } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import * as store from './session-store';
import { useRegisterSession } from './use-register-session';

type Till = RxDatabase<{
  register_sessions: store.RegisterSessionCollection; cash_movements: store.CashMovementCollection;
  closures: store.ClosureCollection; pos_orders: RxCollection<PosOrder>; register_commands: RegisterCommandCollection;
}>;
const registerId = 'register', storeKey = 'store', at = '2026-12-25T10:00:00.000Z';
let db: Till;
async function database(name = `cardhook${Math.random().toString(36).slice(2)}`) {
  const created: RxDatabase = await createRxDatabase({
    name, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, register_commands: registerCommandCollection(),
  });
  await addPosOrderCollection(created);
  const till = created as unknown as Till;
  await ensureRegister(till.register_sessions, 'web');
  return till;
}
beforeEach(async () => { db = await database(); });
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await db.remove();
});

async function open(till = db) {
  return (await store.openSession(till.register_sessions, { registerId, storeKey, expectedFloatMinor: 0,
    countedFloatMinor: 0, openedBy: '7', businessDay: { year: 2026, month: 12, day: 25 } })).id;
}

async function close(id: string, till = db) {
  const { result, unmount } = renderHook(() => useRegisterSession({
    sessions: till.register_sessions, movements: till.cash_movements, closures: till.closures, orders: till.pos_orders,
    register: till.register_sessions, storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1', currency: 'EUR', tenderInProgress: false, drafts: null, liveSale: null,
  }));
  await waitFor(() => expect(result.current.session?.id).toBe(id));
  await act(async () => { await result.current.actions.closeSession({ counted: { cash: 0 } }); });
  unmount();
  return (await till.closures.findOne(id).exec(true)).toMutableJSON();
}

async function uncertainSale() {
  const sessionId = await open();
  await db.pos_orders.insert({
    id: 'sale', saleId: 'sale', sessionId, commandId: 'sale', createdAt: at, updatedAt: at, currency: 'EUR',
    customer: null, pricesIncludeTax: false, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    lines: [{ id: 'line', productId: 'item', sku: 'sku', name: 'Item', quantity: 1, unitPriceMinor: 640,
      discountMinor: 0, netMinor: 640, taxLines: [{ ratePpm: 250000, taxMicros: '160000000' }] }],
    subtotalMinor: 640, discountMinor: 0, taxMinor: 160, totalMinor: 800, syncStatus: 'applied',
    payments: [{ id: 'card', method: 'external', amountMinor: 800 }], serverRefs: { orderId: 'store', totalMinor: 800 },
    warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: 'card', paymentIntentId: 'pi' }],
  });
  return sessionId;
}

async function confirm() {
  const order = await db.pos_orders.findOne('sale').exec(true);
  await order.incrementalModify(data => {
    expect(addPaymentOutcome(data, { clientOrderId: 'sale', clientPaymentId: 'card', state: 'captured' }, at)).toBe(true);
    return data;
  });
}
const tax = { rate_ppm: 250000, net_minor: 640, tax_minor: 160 };
const adjustment = { lines: [{ payment_id: 'card', amount_minor: 800, sale_count: 1, tax_rates: [tax] }],
  in_minor: 800, out_minor: 0, net_minor: 800, sale_count: 1, tax_rates: [tax] };

it('T7 picks up an outcome stored between sessions on the next Z', async () => {
  await close(await uncertainSale());
  await confirm();
  expect((await close(await open())).breakdowns.late_card_payments).toMatchObject(adjustment);
});

it('T11 reloads the outcome from storage after restart', async () => {
  await close(await uncertainSale());
  const t = await open();
  await confirm();
  const name = db.name;
  await db.close();
  db = await database(name);
  expect((await close(t)).breakdowns.late_card_payments).toMatchObject(adjustment);
  expect((await close(await open())).breakdowns).not.toHaveProperty('late_card_payments');
});

it('T14 only the database holding the sale lists it after a takeover', async () => {
  await close(await uncertainSale());
  const prior = await open();
  const other = await database();
  try {
    const sessionId = await open(other);
    const target = { registerId, commands: other.register_commands, sessions: other.register_sessions };
    await reconcileRegisterCommands({ ...target, closures: other.closures, movements: other.cash_movements,
      host: other.register_sessions, storeKey });
    const command = () => other.register_commands.findOne(`session.open:${sessionId}`).exec(true);
    await (await command()).incrementalPatch({ syncStatus: 'rejected',
      error: { code: 'register_session_already_open', message: 'Already open', data: { sessionId: prior } } });
    await adoptRegisterResults(target);
    await takeOverSession({ ...target, sessionId, now: at, registerContract: 2 });
    expect((await command()).payload.supersedes).toBe(prior);
    await (await command()).incrementalPatch({ syncStatus: 'applied' });
    await adoptRegisterResults(target);
    await db.register_sessions.findOne(prior).incrementalPatch({ status: 'superseded' });
    await confirm();
    expect((await close(sessionId, other)).breakdowns).not.toHaveProperty('late_card_payments');
    expect((await close(await open())).breakdowns.late_card_payments).toMatchObject(adjustment);
    expect((await close(await open(other), other)).breakdowns).not.toHaveProperty('late_card_payments');
  } finally {
    await other.remove();
  }
});

it.each(['before', 'after'])('T19 stores the answer %s the order read between closing and inserting', async timing => {
  const s = await uncertainSale();
  if (timing === 'before') {
    const closeSession = store.closeSession;
    vi.spyOn(store, 'closeSession').mockImplementationOnce(async (...args) => {
      const session = await closeSession(...args);
      await confirm();
      return session;
    });
  } else {
    const writeClosure = store.writeClosure;
    vi.spyOn(store, 'writeClosure').mockImplementationOnce(async input => {
      await confirm();
      return writeClosure(input);
    });
  }
  const first = await close(s), next = await close(await open());
  const before = timing === 'before';
  expect(first.period_sales_total_minor).toBe(before ? 800 : 0);
  expect(first.breakdowns.transaction_count).toBe(before ? 1 : 0);
  expect(first.breakdowns.left_out).toStrictEqual(before ? { order_ids: [], payment_ids: [] } : { order_ids: ['sale'], payment_ids: ['card'] });
  expect(first.breakdowns.payment_methods).toStrictEqual(before ? { external: { sales_minor: 800, refunds_minor: 0 } } : {});
  expect(first.breakdowns.tax_rates).toStrictEqual(before ? { '250000:': { ...tax, name: 'Tax 25%', gross_minor: 800 } } : {});
  expect(first.breakdowns).not.toHaveProperty('late_card_payments');
  expect(next.period_sales_total_minor).toBe(0);
  expect(next.perpetual_sales_total_minor).toBe(before ? 800 : 0);
  expect(next.breakdowns.transaction_count).toBe(0);
  expect(next.breakdowns.payment_methods).toStrictEqual({});
  expect(next.breakdowns.tax_rates).toStrictEqual({});
  if (before) expect(next.breakdowns).not.toHaveProperty('late_card_payments');
  else expect(next.breakdowns.late_card_payments).toMatchObject(adjustment);
});
