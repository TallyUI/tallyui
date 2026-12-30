// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { canCancelOnStore, canPayRestOnStore, canReverseOnStore, posOrderCollection, TILL_SESSION_CLOSED, uuidv7, type PosOrder } from '../pos-order';
import { deriveExpected, paymentLedgerRows } from '../register/expected';
import { cancelOnStore, reverseOnStore } from './store-settlement';
const session = { id: 's1', countedFloatMinor: 10000 }, cash = { id: 'cash', method: 'cash' as const, amountMinor: 1000 };
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder> }>, orders: RxCollection<PosOrder>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `settlesession${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  ({ pos_orders: orders } = await db.addCollections({ pos_orders: posOrderCollection() }));
});
afterEach(async () => { await db.remove(); });
const stored = async (id: string) => (await orders.findOne(id).exec())!.toJSON() as PosOrder;
const expectedOf = async (id: string) => deriveExpected({ session, movements: [], refunds: [], ledgerRowsBySession: paymentLedgerRows([await stored(id)]) });
it.each([
  ['R1', 'reverse', 'closed', 'done'], ['R2', 'cancel', 'closed', 'done'], ['R2b', 'cancel', 'closed', 'retry'],
  ['R3', 'reverse', 'replay', 'done'], ['R3b', 'cancel', 'replay', 'done'], ['R4', 'reverse', 'open', 'done'],
] as const)('%s: %s with session %s and answer %s', async (_name, kind, phase, result) => {
  const id = uuidv7(), at = new Date().toISOString(), replay = phase === 'replay', control = phase === 'open';
  let before: PosOrder['storeSettlement'] = { kind, state: 'sending', at, attemptId: uuidv7(), ...(kind === 'reverse' && { legs: [{ paymentId: cash.id, commandId: uuidv7() }] }) };
  await orders.insert({ id, sessionId: 's1', commandId: uuidv7(), createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ id: 'line', productId: 'shirt', name: 'Shirt', sku: 'BLUE', quantity: 1, unitPriceMinor: 2000, discountMinor: 0, netMinor: 2000, taxLines: [] }],
    payments: [cash, { ...cash, id: 'rest' }], customer: null, totalMinor: 2000, subtotalMinor: 2000, discountMinor: 0, taxMinor: 0, syncStatus: 'rejected',
    error: { code: 'invalid_payload', message: 'part paid', data: { orderId: '115', displayId: '1001', ...(kind === 'reverse' && { recorded: 1 }) } },
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...(replay && { storeSettlement: before }) });
  let open: string | undefined = replay ? 's2' : 's1', frozenZ = await expectedOf(id);
  const outcome = result === 'done' ? { kind: result, status: 'cancelled' } : { kind: result, reason: 'network' };
  const cancel = vi.fn(async () => { if (!control) open = undefined; frozenZ = await expectedOf(id); before = (await stored(id)).storeSettlement; return outcome; });
  const reverse = vi.fn(async () => ({ outcome: await cancel(), voided: [cash.id] })), deps = { orders, openSessionId: () => open };
  const landed = kind === 'reverse' ? await reverseOnStore({ ...deps, reverse }, id) : await cancelOnStore({ ...deps, cancel }, id);
  expect(kind === 'reverse' ? reverse : cancel).toHaveBeenCalledTimes(replay ? 0 : 1);
  expect(landed).toEqual(control ? outcome : { kind: 'not_offered' }); expect(frozenZ).toEqual({ cash: 12000 });
  expect(await expectedOf(id)).toEqual(control ? { cash: 10000 } : frozenZ);
  const order = await stored(id), settlement = order.storeSettlement!;
  expect(settlement).toMatchObject({ kind, attemptId: before!.attemptId, ...(control ? { state: 'done' } : { state: 'refused', code: TILL_SESSION_CLOSED }) });
  expect(settlement.legs).toEqual(control ? [{ ...before!.legs![0], done: true }] : before!.legs);
  expect([canCancelOnStore(order), canReverseOnStore(order), canPayRestOnStore(order)]).toEqual([false, false, false]);
});

it.each([['s1', 1, { kind: 'done', status: 'cancelled' }], ['s2', 0, { kind: 'not_offered' }]] as const)(
  'PW20: with %s open, a sale with a payment sent without a session is reversed by its own session only', async (open, calls, landed) => {
    const id = uuidv7(), at = new Date().toISOString();
    await orders.insert({ id, sessionId: 's1', commandId: uuidv7(), createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
      lines: [{ id: 'line', productId: 'shirt', name: 'Shirt', sku: 'BLUE', quantity: 1, unitPriceMinor: 2000, discountMinor: 0, netMinor: 2000, taxLines: [] }],
      payments: [{ ...cash, noSessionRegisterId: 'register', takenAt: at, sentWithoutSession: true }, { ...cash, id: 'rest', sessionId: 's1' }],
      customer: null, totalMinor: 2000, subtotalMinor: 2000, discountMinor: 0, taxMinor: 0, syncStatus: 'rejected',
      error: { code: 'invalid_payload', message: 'part paid', data: { orderId: '115', displayId: '1001', recorded: 1 } },
      taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' } });
    const reverse = vi.fn(async () => ({ outcome: { kind: 'done' as const, status: 'cancelled' }, voided: [cash.id] }));
    expect(await reverseOnStore({ orders, openSessionId: () => open, reverse }, id)).toEqual(landed);
    expect(reverse).toHaveBeenCalledTimes(calls);
  });

it.each([
  ['PW75', 'reverse', 'none', 's2', ['s1']], ['PW75', 'reverse', 'replay', 's2', ['s1']], ['PW75', 'cancel', 'none', 's2', ['s1']], ['PW75', 'cancel', 'replay', 's2', ['s1']],
  ['PW86', 'reverse', 'none', 's1', ['s2']], ['PW86', 'cancel', 'none', 's1', ['s2']], ['PW86', 'reverse', 'none', 's2', ['s2', 's1']], ['PW86', 'cancel', 'none', 's2', ['s2', 's1']],
] as const)(
  '%s: %s with settlement %s: s2 is open, but the sale of %s, sent without a session and completed before in %j, was also completed in s1', async (_, kind, settlement, sessionId, soldIn) => {
    const id = uuidv7(), at = new Date().toISOString();
    const sending: NonNullable<PosOrder['storeSettlement']> = { kind, state: 'sending', at, attemptId: uuidv7(),
      ...(kind === 'reverse' && { legs: [{ paymentId: cash.id, commandId: uuidv7() }] }) };
    await orders.insert({ id, sessionId, commandId: uuidv7(), createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
      lines: [{ id: 'line', productId: 'shirt', name: 'Shirt', sku: 'BLUE', quantity: 1, unitPriceMinor: 2000, discountMinor: 0, netMinor: 2000, taxLines: [] }],
      payments: [{ ...cash, noSessionRegisterId: 'register', takenAt: at, sentWithoutSession: true, soldInSessionIds: [...soldIn] }, { ...cash, id: 'rest', sessionId: 's2' }],
      customer: null, totalMinor: 2000, subtotalMinor: 2000, discountMinor: 0, taxMinor: 0, syncStatus: 'rejected',
      error: { code: 'invalid_payload', message: 'part paid', data: { orderId: '115', displayId: '1001', ...(kind === 'reverse' && { recorded: 1 }) } },
      taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...(settlement === 'replay' && { storeSettlement: sending }) });
    const before = await stored(id), deps = { orders, openSessionId: () => 's2' };
    // Only the session stops it: the order itself could be settled.
    expect((kind === 'reverse' ? canReverseOnStore : canCancelOnStore)(before)).toBe(true);
    const cancel = vi.fn(async () => ({ kind: 'done' as const, status: 'cancelled' })), reverse = vi.fn(async () => ({ outcome: await cancel(), voided: [cash.id] }));
    expect(kind === 'reverse' ? await reverseOnStore({ ...deps, reverse }, id) : await cancelOnStore({ ...deps, cancel }, id)).toEqual({ kind: 'not_offered' });
    expect(reverse).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(await stored(id)).toStrictEqual(settlement === 'none' ? before : { ...before, updatedAt: expect.any(String),
      storeSettlement: { ...sending, state: 'refused', code: TILL_SESSION_CLOSED, at: expect.any(String) } });
  });
