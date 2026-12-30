import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { Payment } from '../order';
import { addPosOrderCollection, uuidv7 } from '../pos-order';
import { cashReturnId } from './cash-return-id';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type CashMovement } from './schemas';
import { closeSession, noSessionCash, openSession, RegisterSessionRequiredError, writeClosure } from './session-store';
import { useRegisterSession } from './use-register-session';

// The cash of #3517: taken with no session known, asked about by the till that runs `here` now.
const here = 'register', other = 'other', storeKey = 'store';
const paymentId = 'leg-1', early = '2020-01-01T10:00:00.000Z', late = '2099-01-01T10:00:00.000Z';
let db: RxDatabase;
const open = async (registerId = here) => (await openSession(db.register_sessions, {
  registerId, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
})).id;
const close = (id: string) => closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
const movements = async (): Promise<CashMovement[]> => db.cash_movements.find().exec();
const leg = (id: string, noSessionRegisterId: string): Payment => ({ id, method: 'cash', status: 'captured', amountMinor: 400, takenAt: early, noSessionRegisterId });
/** The closing report as the till writes it, with `legs` on the sale that is open on its screen. */
const report = async (session: Awaited<ReturnType<typeof close>>, ...legs: Payment[]) => writeClosure({
  closures: db.closures, register: db.register_sessions, storeKey, session, counted: 10000, otherTenders: {}, movements: await movements(),
  orders: [], liveSaleId: 'sale', liveOutsideLegs: legs, currency: 'EUR', softwareVersion: '1.0.0',
});
const ask = (noSessionRegisterId = here, takenAt = early) =>
  noSessionCash(db.register_sessions, db.closures, { paymentId, noSessionRegisterId, takenAt, registerId: here });
const actions = () => renderHook(() => useRegisterSession({
  sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
  register: db.register_sessions, storeKey, registerId: here, enabled: true, actor: { id: '7', name: 'Pat' },
  timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
})).result.current.actions;
/** Async, so that a caller gets a real promise: `expect(act(…)).rejects` does not wait for the one `act` returns. */
const giveBack = async (mark: { noSessionRegisterId?: string } = { noSessionRegisterId: here }) => {
  const till = actions();
  return act(() => till.returnEarlierCash({ saleId: 'sale', paymentId, takenAt: early, amountMinor: 400, reason: 'Cancelled', ...mark }));
};

beforeEach(async () => {
  db = await createRxDatabase({ name: 'nosession' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema } });
  await addPosOrderCollection(db);
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => { cleanup(); await db.remove(); });

it('NC1 cash named by a closing report of this register is paid out of the open session, and of none when none is open', async () => {
  await report(await close(await open()), leg(paymentId, here));
  expect(await ask()).toBe('named');
  await expect(giveBack()).rejects.toThrow(RegisterSessionRequiredError);
  expect(await movements()).toEqual([]);
  const s2 = await open();
  expect(await giveBack()).toBe('recorded');
  expect(await movements()).toMatchObject([{ id: cashReturnId(paymentId, 0), type: 'paid_out', session_id: s2, amountMinor: 400 }]);
});

it('NC1 named wins over a later session that has no closing report yet', async () => {
  await report(await close(await open()), leg(paymentId, here));
  await close(await open());
  expect(await ask()).toBe('named');
});

it('NC2 cash taken here that no closing report names is not named, with no session open too', async () => {
  const closure = await report(await close(await open()), leg('leg-2', here));
  expect(closure.breakdowns.taken_outside_session).toMatchObject([{ payment_id: 'leg-2' }]);
  expect(await ask()).toBe('not_named');
  expect(await giveBack()).toBe('same_session');
  await open();
  expect(await giveBack()).toBe('same_session');
  expect(await movements()).toEqual([]);
});

it('NC2 a session closed before the payment was taken does not hold it back', async () => {
  await close(await open());
  expect(await ask(here, late)).toBe('not_named');
});

it('NC3 a session closed after the payment answers closing until its closing report is written', async () => {
  const session = await close(await open());
  expect(await ask()).toBe('closing');
  expect(await giveBack()).toBe('closing');
  expect(await movements()).toEqual([]);
  await report(session, leg(paymentId, here));
  expect(await ask()).toBe('named');
});

it('NC4 cash of another register is refused until that register closes, then paid out here', async () => {
  const theirs = await open(other), ours = await open();
  expect(await ask(other)).toBe('other_register');
  expect(await giveBack({ noSessionRegisterId: other })).toBe('other_register');
  expect(await movements()).toEqual([]);
  await report(await close(theirs), leg(paymentId, other));
  expect(await ask(other)).toBe('named');
  expect(await giveBack({ noSessionRegisterId: other })).toBe('recorded');
  expect(await movements()).toMatchObject([{ session_id: ours, amountMinor: 400 }]);
});

it('NC5 a session of another register without a closing report never answers closing', async () => {
  await close(await open(other));
  expect(await ask()).toBe('not_named');
  expect(await ask(other)).toBe('other_register');
});

it('NC6 recording twice gives one movement with the same id', async () => {
  await report(await close(await open()), leg(paymentId, here));
  await open();
  expect([await giveBack(), await giveBack()]).toEqual(['recorded', 'recorded']);
  expect((await movements()).map(({ id }) => id)).toEqual([cashReturnId(paymentId, 0)]);
});

it('NC7 cash with no session and no register answers unknown_session', async () => {
  await open();
  expect(await giveBack({})).toBe('unknown_session');
  expect(await movements()).toEqual([]);
});
