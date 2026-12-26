// #3326: two cashiers use one device after each other. Each has their own database and session, and both tills are
// bound to the same store register, so the register id alone does not say whose close, opening or held cash work it is.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { REGISTER_CLOSING } from './closing';
import { ensureRegister, readRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { RegisterSessionRequiredError, type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection } from './session-store';
import { RegisterSessionAlreadyOpenError, useRegisterSession, type UseRegisterSessionOptions } from './use-register-session';

type Db = RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection; closures: ClosureCollection; pos_orders: RxCollection<PosOrder>;
}>;
let a: Db, b: Db, registerId = 'register-'; // Its own id per test, so a failed row's close is not in the next one's way.

async function database(): Promise<Db> {
  const db: RxDatabase = await createRxDatabase({
    name: `guard${Math.random().toString(36).slice(2)}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await db.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema },
  });
  await addPosOrderCollection(db);
  await ensureRegister((db as unknown as Db).register_sessions, 'web');
  return db as unknown as Db;
}
beforeEach(async () => { registerId += 'x'; a = await database(); b = await database(); });
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await a.remove(); await b.remove(); });

type Missing = Partial<Pick<UseRegisterSessionOptions, 'orders' | 'sessions'>>;
const NEITHER: Missing = { orders: null, sessions: null };
/** `rerender()` keeps what is missing; `rerender({})` gives the hook its collections. */
const mount = (db: Db, actor: string, missing: Missing = {}) => renderHook((now: Missing | undefined = missing) => useRegisterSession({
  sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders, register: db.register_sessions,
  storeKey: 'store', registerId, enabled: true, actor: { id: actor, name: actor }, timezone: 'UTC', softwareVersion: '1.0.0',
  tenderInProgress: false, drafts: null, liveSale: null, ...now,
}));
type Till = ReturnType<typeof mount>;
const open = (till: Till, float: number) => till.result.current.actions.openSession({ expectedFloatMinor: null, countedFloatMinor: float });
const close = (till: Till, cash: number) => till.result.current.actions.closeSession({ counted: { cash } });
/** A till with an open session, rendered. */
async function openTill(db: Db, actor: string, float: number) {
  const till = mount(db, actor);
  const session = await act(() => open(till, float));
  await waitFor(() => expect(till.result.current.session?.id).toBe(session.id));
  return { till, sessionId: session.id };
}

/** Holds every insert into the collection until `release()`; `fail()` makes the held ones reject instead. */
function holdInserts(collection: ClosureCollection | RegisterSessionCollection) {
  const target = collection as unknown as RxCollection;
  const insert = target.insert.bind(target);
  let release!: () => void, fail!: (error: Error) => void;
  const gate = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
  gate.catch(() => {});
  const spy = vi.spyOn(target, 'insert').mockImplementation((async (row: Parameters<typeof insert>[0]) => {
    await gate;
    return insert(row);
  }) as typeof insert);
  return { spy, release, fail };
}
/** The till's close, held at its closure insert. */
async function heldClose(db: Db, till: Till, cash: number) {
  const hold = holdInserts(db.closures);
  const closing = close(till, cash);
  closing.catch(() => {});
  await waitFor(() => expect(hold.spy).toHaveBeenCalledTimes(1));
  return { ...hold, closing };
}
const stored = async (db: Db, id: string) => (await db.register_sessions.findOne(id).exec())?.toJSON();
/** Plain values: a failing matcher cannot print an RxDB document, and takes the whole file down with it. */
const facts = (closure: Awaited<ReturnType<typeof close>>) => ({ session: closure.session_id, cash: closure.counted?.cash });
/** True when the promise settles within 100 ms. */
const settles = (promise: Promise<unknown>) => Promise.race([
  promise.then(() => true, () => true), new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), 100); }),
]);

it("D1: a second cashier's close is their own while the first cashier's close is held", async () => {
  const one = await openTill(a, 'ann', 10000);
  const first = await heldClose(a, one.till, 10100);
  const two = await openTill(b, 'bob', 20000);
  const second = close(two.till, 20500);
  await settles(second);
  first.release();
  const [closureA, closureB] = await act(() => Promise.all([first.closing, second]));
  expect(facts(closureB)).toEqual({ session: two.sessionId, cash: 20500 });
  expect(facts(closureA)).toEqual({ session: one.sessionId, cash: 10100 });
  expect(await stored(b, two.sessionId)).toMatchObject({ status: 'closed', counted: { cash: 20500 } });
  expect(await stored(a, one.sessionId)).toMatchObject({ status: 'closed', counted: { cash: 10100 } });
  expect(await b.closures.find().exec()).toHaveLength(1);
  expect(await a.closures.find().exec()).toHaveLength(1);
});

it("D2: the first cashier's failing close stays theirs, and the second's settles before it ends", async () => {
  const one = await openTill(a, 'ann', 10000);
  const first = await heldClose(a, one.till, 10100);
  const two = await openTill(b, 'bob', 20000);
  const second = close(two.till, 20500);
  expect(await act(() => settles(second))).toBe(true);
  expect(one.till.result.current.closing).toBe(true);
  expect(facts(await second)).toEqual({ session: two.sessionId, cash: 20500 });
  expect(await stored(b, two.sessionId)).toMatchObject({ status: 'closed' });
  const error = new Error('disk full');
  first.fail(error);
  await act(async () => { await expect(first.closing).rejects.toBe(error); });
  expect(await a.closures.find().exec()).toEqual([]);
  expect(await b.closures.find().exec()).toHaveLength(1);
});

it('D3: `closing` is true only in the hook on the database that is closing', async () => {
  const one = await openTill(a, 'ann', 10000), two = await openTill(b, 'bob', 20000);
  const first = await heldClose(a, one.till, 10100);
  await waitFor(() => expect(one.till.result.current.closing).toBe(true));
  two.till.rerender();
  expect(two.till.result.current.closing).toBe(false);
  first.release();
  await act(() => first.closing);
  expect(one.till.result.current.closing).toBe(false);
});

it('D4: an opening held in one database refuses a second one there and lets the other database open', async () => {
  const one = mount(a, 'ann'), again = mount(a, 'ann'), two = mount(b, 'bob');
  const hold = holdInserts(a.register_sessions);
  const first = open(one, 10000);
  await waitFor(() => expect(hold.spy).toHaveBeenCalledTimes(1));
  const session = await act(() => open(two, 20000));
  expect(await stored(b, session.id)).toMatchObject({ status: 'open', counted_float_minor: 20000 });
  await expect(open(again, 10000)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
  hold.release();
  await act(() => first);
  expect(hold.spy).toHaveBeenCalledTimes(1);
});

it("D5: a close waits for its own database's held cash work, not for the other's", async () => {
  const one = await openTill(a, 'ann', 10000), two = await openTill(b, 'bob', 20000);
  let end!: () => void;
  const work = one.till.result.current.actions.holdClose(() => new Promise<void>((resolve) => { end = resolve; }));
  const second = close(two.till, 20500);
  expect(await act(() => settles(second))).toBe(true);
  expect(facts(await second)).toEqual({ session: two.sessionId, cash: 20500 });
  const first = close(one.till, 10100);
  expect(await act(() => settles(first))).toBe(false);
  expect(await stored(a, one.sessionId)).toMatchObject({ status: 'open' });
  end();
  await work;
  expect(facts(await act(() => first))).toEqual({ session: one.sessionId, cash: 10100 });
});

it('D6: held cash work is refused in the closing database and runs in the other', async () => {
  const one = await openTill(a, 'ann', 10000), two = await openTill(b, 'bob', 20000);
  const first = await heldClose(a, one.till, 10100);
  const run = vi.fn(async () => 'done');
  await expect(one.till.result.current.actions.holdClose(run)).rejects.toThrow(REGISTER_CLOSING);
  expect(run).not.toHaveBeenCalled();
  await expect(two.till.result.current.actions.holdClose(run)).resolves.toBe('done');
  expect(run).toHaveBeenCalledTimes(1);
  first.release();
  await act(() => first.closing);
});

it("D7: the end of one database's close leaves the other's in flight, so a repeated close still joins it", async () => {
  const one = await openTill(a, 'ann', 10000), two = await openTill(b, 'bob', 20000);
  const first = await heldClose(a, one.till, 10100), second = await heldClose(b, two.till, 20500);
  first.release();
  await act(() => first.closing);
  expect(two.till.result.current.closing).toBe(true);
  const joined = close(two.till, 1);
  second.release();
  const [closure, same] = await act(() => Promise.all([second.closing, joined]));
  expect(second.spy).toHaveBeenCalledTimes(1);
  expect(same === closure).toBe(true);
  expect({ ...facts(closure), number: closure.number }).toEqual({ session: two.sessionId, cash: 20500, number: 1 });
  expect(await b.closures.find().exec()).toHaveLength(1);
  expect((await readRegister(b.register_sessions))?.stores.store.registers?.[registerId].last_closure_number).toBe(1);
});

it('D8: a new hook on the same database joins the close of an unmounted one', async () => {
  const one = await openTill(a, 'ann', 10000);
  const first = await heldClose(a, one.till, 10100);
  one.till.unmount();
  const again = mount(a, 'ann');
  expect(again.result.current.closing).toBe(true);
  const joined = close(again, 1);
  first.release();
  const [closure, same] = await act(() => Promise.all([first.closing, joined]));
  expect(same === closure).toBe(true);
  expect(first.spy).toHaveBeenCalledTimes(1);
  expect(facts(closure)).toEqual({ session: one.sessionId, cash: 10100 });
  expect(again.result.current.closing).toBe(false);
});

/** Cash work held by the till until `end()`. */
function heldWork(till: Till) {
  let end!: () => void;
  const work = till.result.current.actions.holdClose(() => new Promise<void>((resolve) => { end = resolve; }));
  return { work, end: () => end() };
}

it.each<[string, Missing]>([
  ['D11: a close waits for cash work held on its database by a hook without `orders`', { orders: null }],
  ['D16: a close waits for cash work held by a hook with neither `orders` nor `sessions`', NEITHER],
])('%s', async (_name, missing) => {
  const { till, sessionId } = await openTill(a, 'ann', 10000);
  const { work, end } = heldWork(mount(a, 'ann', missing));
  const closing = close(till, 10100);
  expect(await act(() => settles(closing))).toBe(false);
  expect(await a.closures.find().exec()).toHaveLength(0);
  expect(await stored(a, sessionId)).toMatchObject({ status: 'open' });
  end();
  await work;
  expect(facts(await act(() => closing))).toEqual({ session: sessionId, cash: 10100 });
  expect(await a.closures.find().exec()).toHaveLength(1);
});

it('D12: a close does not wait for cash work held on the other database by a hook without `orders`', async () => {
  const { till, sessionId } = await openTill(a, 'ann', 10000);
  const { work, end } = heldWork(mount(b, 'bob', { orders: null }));
  const closing = close(till, 10100);
  expect(await act(() => settles(closing))).toBe(true);
  expect(facts(await closing)).toEqual({ session: sessionId, cash: 10100 });
  expect(await settles(work)).toBe(false);
  end();
  await work;
});

it('D13: an opening held in one database refuses one by a hook without `orders` there', async () => {
  const one = mount(a, 'ann'), without = mount(a, 'ann', { orders: null });
  // Not the other way round: without `orders` a hook cannot open at all.
  await act(() => expect(open(without, 10000)).rejects.toBeInstanceOf(RegisterSessionRequiredError));
  const hold = holdInserts(a.register_sessions);
  const first = open(one, 10000);
  await waitFor(() => expect(hold.spy).toHaveBeenCalledTimes(1));
  await expect(open(without, 10000)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
  hold.release();
  await act(() => first);
  expect(hold.spy).toHaveBeenCalledTimes(1);
});

it('D14: without `orders`, `closing` is that of the database of `sessions`', async () => {
  const { till } = await openTill(a, 'ann', 10000);
  const same = mount(a, 'ann', { orders: null }), other = mount(b, 'bob', { orders: null });
  const first = await heldClose(a, till, 10100);
  await waitFor(() => expect(same.result.current.closing).toBe(true));
  other.rerender();
  expect(other.result.current.closing).toBe(false);
  first.release();
  await act(() => first.closing);
  expect(same.result.current.closing).toBe(false);
});

it('D15: without `orders` and `sessions`, `closing` is true while any database closes the register', async () => {
  const one = await openTill(a, 'ann', 10000), two = await openTill(b, 'bob', 20000);
  const neither = mount(a, 'ann', NEITHER);
  expect(neither.result.current.closing).toBe(false);
  for (const [db, till, cash] of [[a, one.till, 10100], [b, two.till, 20500]] as const) {
    const held = await heldClose(db, till, cash);
    await waitFor(() => expect(neither.result.current.closing).toBe(true));
    held.release();
    await act(() => held.closing);
    expect(neither.result.current.closing).toBe(false);
  }
});

it('D17: a close waits for the cash work its own hook held before it had its collections', async () => {
  const { till, sessionId } = await openTill(a, 'ann', 10000);
  till.unmount();
  const late = mount(a, 'ann', NEITHER);
  const { work, end } = heldWork(late);
  late.rerender({});
  await waitFor(() => expect(late.result.current.session?.id).toBe(sessionId));
  const closing = close(late, 10100);
  expect(await act(() => settles(closing))).toBe(false);
  expect(await a.closures.find().exec()).toHaveLength(0);
  end();
  await work;
  expect(facts(await act(() => closing))).toEqual({ session: sessionId, cash: 10100 });
});

it('D19: a hook with neither `orders` nor `sessions` cannot start cash work while a close waits or writes', async () => {
  const { till, sessionId } = await openTill(a, 'ann', 10000);
  const neither = mount(a, 'ann', NEITHER);
  const { work, end } = heldWork(till);
  const insert = holdInserts(a.closures);
  const run = vi.fn(async () => 'done');
  const refused = () => expect(neither.result.current.actions.holdClose(run)).rejects.toThrow(REGISTER_CLOSING);
  const closing = close(till, 10100);
  expect(await act(() => settles(closing))).toBe(false);
  expect(insert.spy).not.toHaveBeenCalled();
  await refused();
  end();
  await work;
  await waitFor(() => expect(insert.spy).toHaveBeenCalledTimes(1));
  await refused();
  expect(run).not.toHaveBeenCalled();
  insert.release();
  expect(facts(await act(() => closing))).toEqual({ session: sessionId, cash: 10100 });
  await expect(neither.result.current.actions.holdClose(run)).resolves.toBe('done');
});

it('D18: a hook that gets its collections later closes in their database, not in every one', async () => {
  const { till, sessionId } = await openTill(a, 'ann', 10000);
  const late = mount(a, 'ann', NEITHER), other = mount(b, 'bob');
  late.rerender({});
  await waitFor(() => expect(late.result.current.session?.id).toBe(sessionId));
  const first = await heldClose(a, late, 10100);
  await waitFor(() => expect(till.result.current.closing).toBe(true));
  other.rerender();
  expect(other.result.current.closing).toBe(false);
  const joined = close(till, 1);
  first.release();
  const [closure, same] = await act(() => Promise.all([first.closing, joined]));
  expect(same === closure).toBe(true);
  expect(facts(closure)).toEqual({ session: sessionId, cash: 10100 });
  expect(await a.closures.find().exec()).toHaveLength(1);
});
