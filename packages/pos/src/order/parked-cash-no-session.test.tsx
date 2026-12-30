import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection, uuidv7 } from '../pos-order';
import { cashReturnId } from '../register/cash-return-id';
import { ensureRegister } from '../register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type CashMovement } from '../register/schemas';
import { closeSession, openSession, writeClosure } from '../register/session-store';
import { useRegisterSession } from '../register/use-register-session';
import { EARLIER_CASH_OTHER_REGISTER } from '../sale/earlier-cash';
import { createOrderBuilder } from './order-builder';
import { discardedRecord, orderDraftSchema, writeOrderDraft } from './order-drafts';
import { PARKED_CASH_CLOSING, type ParkedCashOptions } from './parked-cash';
import type { Payment } from './types';
import { useParkedSales } from './use-parked-sales';

// A parked sale whose cash was taken with no session known, discarded with "the cash was given back" (#3517).
const here = 'register', other = 'other', storeKey = 'store', currency = 'EUR';
let db: RxDatabase, id: string, a: string, earlierCash: ParkedCashOptions['earlierCash'];
const open = async (registerId = here) => (await openSession(db.register_sessions, {
  registerId, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
})).id;
const movements = async (): Promise<CashMovement[]> => db.cash_movements.find().exec();
const shut = (session: string) => closeSession(db.register_sessions, session, { counted: { cash: 10000 } });
const close = async (session: string) => writeClosure({ closures: db.closures, register: db.register_sessions, storeKey, session: await shut(session),
  counted: 10000, otherTenders: {}, movements: [], orders: [], drafts: await db.pos_drafts.find().exec(), currency, softwareVersion: '1.0.0' });

beforeEach(async () => {
  db = await createRxDatabase({ name: 'parkednosession' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, pos_drafts: { schema: orderDraftSchema } });
  await addPosOrderCollection(db);
  await ensureRegister(db.register_sessions, 'web');
  id = uuidv7();
  a = await open();
  earlierCash = renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey, registerId: here, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  })).result.current.actions;
});
afterEach(async () => { cleanup(); await db.remove(); });

async function park(noSessionRegisterId?: string) {
  const builder = createOrderBuilder({ id, currency, taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 400, currency } });
  const paymentId = builder.addPayment({ method: 'cash', status: 'captured', amountMinor: 400, takenAt: new Date().toISOString(),
    ...(noSessionRegisterId !== undefined && { noSessionRegisterId }) });
  await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  return paymentId;
}
async function giveBack() {
  const { result } = await act(async () => renderHook(() => useParkedSales(db.pos_drafts, { cash: { earlierCash, currency, orders: db.pos_orders } })));
  expect(await act(() => result.current.discardCash(id))).toEqual({ amountMinor: 400, alreadyGivenBackMinor: 0 });
  await act(() => result.current.discardWithApproval(id, { sessionId: a, approvedBy: 'manager', cash: { answer: 'given_back', amountMinor: 400 } }));
}
const data = async (): Promise<string> => (await db.pos_drafts.findOne(id).exec()).data;
const statuses = async () => JSON.parse(await data()).payments.map((leg: Payment) => leg.status);
async function discarded() {
  expect(discardedRecord(await data())).toMatchObject({ cash: { givenBackMinor: 400, keptMinor: 0 } });
  expect(await statuses()).toEqual(['voided']);
}
async function refused(sentence: string) {
  await expect(giveBack()).rejects.toThrow(new Error(sentence));
  expect(await movements()).toEqual([]);
  expect(discardedRecord(await data())).toBeFalsy();
  expect(await statuses()).toEqual(['captured']);
}

it('NC30 named cash is paid out of the open session', async () => {
  const paymentId = await park(here);
  expect((await close(a)).breakdowns.taken_outside_session).toMatchObject([{ payment_id: paymentId }]);
  const b = await open();
  await giveBack();
  expect(await movements()).toMatchObject([{ id: cashReturnId(paymentId, 0), type: 'paid_out', session_id: b, amountMinor: 400,
    reason: `Cash given back, parked sale discarded, sale ${id}` }]);
  await discarded();
});

it('NC31 cash taken here that no closing report names is given back with no movement', async () => {
  await park(here);
  await giveBack();
  expect(await movements()).toEqual([]);
  await discarded();
});

it('NC32 cash named by the other register is paid out here', async () => {
  const theirs = await open(other), paymentId = await park(other);
  await close(theirs);
  await giveBack();
  expect(await movements()).toMatchObject([{ id: cashReturnId(paymentId, 0), type: 'paid_out', session_id: a, amountMinor: 400 }]);
  await discarded();
});

it('NC33 cash of the other register that no closing report names is refused', async () => {
  await open(other);
  await park(other);
  await refused(EARLIER_CASH_OTHER_REGISTER);
});

it('NC34 cash is refused while the closing report that may name it is missing', async () => {
  await park(here);
  await shut(a);
  await open();
  await refused(PARKED_CASH_CLOSING);
});

it('NC35 cash with no session and no register is not asked about, as before', async () => {
  await park();
  const { result } = renderHook(() => useParkedSales(db.pos_drafts, { cash: { earlierCash, currency, orders: db.pos_orders } }));
  expect(await act(() => result.current.discardCash(id))).toBeNull();
  await act(() => result.current.discardWithApproval(id, { sessionId: a, approvedBy: 'manager' }));
  expect(await movements()).toEqual([]);
  expect(discardedRecord(await data())).toMatchObject({ approvedBy: 'manager' });
  expect(discardedRecord(await data())).not.toHaveProperty('cash');
  expect(await statuses()).toEqual(['captured']);
});

it('NC43 named cash that stays with the shop is not paid out and stays on the discarded sale', async () => {
  await park(here);
  await close(a);
  await open();
  const { result } = renderHook(() => useParkedSales(db.pos_drafts, { cash: { earlierCash, currency, orders: db.pos_orders } }));
  await act(() => result.current.discardWithApproval(id, { sessionId: a, approvedBy: 'manager', cash: { answer: 'kept', amountMinor: 400 } }));
  expect(await movements()).toEqual([]);
  expect(discardedRecord(await data())).toMatchObject({ cash: { givenBackMinor: 0, keptMinor: 400 } });
  expect(await statuses()).toEqual(['captured']);
});

it('NC44 cash of the open session and cash taken with none are asked about together, each once', async () => {
  const builder = createOrderBuilder({ id, currency, taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 1000, currency } });
  for (const mark of [{ sessionId: a }, { noSessionRegisterId: here }]) {
    builder.addPayment({ method: 'cash', status: 'captured', amountMinor: 400, takenAt: new Date().toISOString(), ...mark });
  }
  await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  const { result } = renderHook(() => useParkedSales(db.pos_drafts, { cash: { earlierCash, currency, orders: db.pos_orders } }));
  expect(await act(() => result.current.discardCash(id))).toEqual({ amountMinor: 800, alreadyGivenBackMinor: 0 });
  await act(() => result.current.discardWithApproval(id, { sessionId: a, approvedBy: 'manager', cash: { answer: 'given_back', amountMinor: 800 } }));
  expect(await movements()).toEqual([]);
  expect(discardedRecord(await data())).toMatchObject({ cash: { givenBackMinor: 800, keptMinor: 0 } });
  expect(await statuses()).toEqual(['voided', 'voided']);
});

it('NC45 an app whose earlierCash cannot answer for such cash is not asked about it, as before', async () => {
  await park(here);
  const { noSessionCash: _, ...older } = earlierCash;
  const { result } = renderHook(() => useParkedSales(db.pos_drafts, { cash: { earlierCash: older, currency, orders: db.pos_orders } }));
  expect(await act(() => result.current.discardCash(id))).toBeNull();
  await act(() => result.current.discardWithApproval(id, { sessionId: a, approvedBy: 'manager' }));
  expect(await movements()).toEqual([]);
  expect(await statuses()).toEqual(['captured']);
});

/** Parks the sale with its payment changed as written, for payments the builder does not make itself. */
async function parkWith(change: Partial<Payment>) {
  await park(here);
  const doc = await db.pos_drafts.findOne(id).exec(), saved = JSON.parse(doc.data);
  await doc.incrementalPatch({ data: JSON.stringify({ ...saved, payments: saved.payments.map((leg: Payment) => ({ ...leg, ...change })) }) });
}

it('NC46 a payment that names a session and a register is asked about once', async () => {
  await parkWith({ sessionId: a });
  await giveBack();
  expect(await movements()).toEqual([]);
  await discarded();
});

it('NC47 a locked payment taken with no session is not asked about', async () => {
  await parkWith({ locked: true });
  const { result } = renderHook(() => useParkedSales(db.pos_drafts, { cash: { earlierCash, currency, orders: db.pos_orders } }));
  expect(await act(() => result.current.discardCash(id))).toBeNull();
});

it('NC48 cash that no closing report names is given back while no session is open', async () => {
  await close(a);
  await park(here);
  await giveBack();
  expect(await movements()).toEqual([]);
  await discarded();
});

it('NC49 the next closing report names cash that was kept, and not cash that was given back', async () => {
  const paymentId = await park(here);
  const { result } = renderHook(() => useParkedSales(db.pos_drafts, { cash: { earlierCash, currency, orders: db.pos_orders } }));
  await act(() => result.current.discardWithApproval(id, { sessionId: a, approvedBy: 'manager', cash: { answer: 'kept', amountMinor: 400 } }));
  id = uuidv7();
  await park(here);
  await giveBack();
  expect((await close(a)).breakdowns.taken_outside_session).toMatchObject([{ payment_id: paymentId, amount_minor: 400, discarded: true }]);
});

it('NC50 a second approval of the same discard pays nothing out again', async () => {
  await park(here);
  await close(a);
  await open();
  await giveBack();
  const { result } = renderHook(() => useParkedSales(db.pos_drafts, { cash: { earlierCash, currency, orders: db.pos_orders } }));
  await act(() => result.current.discardWithApproval(id, { sessionId: a, approvedBy: 'manager', cash: { answer: 'given_back', amountMinor: 400 } }).catch(() => {}));
  expect(await movements()).toHaveLength(1);
  await discarded();
});
