import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection, finalizeOrder, uuidv7 } from '../pos-order';
import { cashReturnId } from '../register/cash-return-id';
import { ensureRegister } from '../register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type CashMovement } from '../register/schemas';
import { closeSession, openSession, RegisterSessionClosedError, RegisterSessionRequiredError, writeClosure } from '../register/session-store';
import { useRegisterSession } from '../register/use-register-session';
import { EARLIER_CASH_NO_SESSION, EARLIER_CASH_STILL_OPEN, EARLIER_CASH_UNPROVEN } from '../sale/earlier-cash';
import { cashToReturnMinor } from '../tender/cash-to-return';
import { createOrderBuilder } from './order-builder';
import { discardedRecord, orderDraftSchema, PARKED_PAYMENT_IN_MOTION, stampDiscarded, writeOrderDraft, type ParkedCashAnswer } from './order-drafts';
import {
  PARKED_CASH_ALREADY_RECORDED, PARKED_CASH_ANSWER_NEEDED, PARKED_CASH_CHANGED, PARKED_CASH_CLOSING, PARKED_CASH_NOT_RECORDED, PARKED_CASH_PARTLY,
  PARKED_CASH_UNKNOWN_SESSION, PARKED_SALE_GONE, type ParkedCashOptions,
} from './parked-cash';
import { registerCompletion } from '../sale/mounted-sales';
import type { Order, Payment } from './types';
import { useParkedSales } from './use-parked-sales';

const registerId = 'register', storeKey = 'store', currency = 'EUR';
const at = '2026-12-17T10:00:00.000Z';
const given = { answer: 'given_back', amountMinor: 400 } as const;
const kept = { answer: 'kept', amountMinor: 400 } as const;
let db: RxDatabase, id: string, a: string, current: string, actions: ParkedCashOptions['earlierCash'];
const open = async (register = registerId) => (await openSession(db.register_sessions, {
  registerId: register, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
})).id;
const movements = async (): Promise<CashMovement[]> => db.cash_movements.find().exec();
async function close() {
  const session = await closeSession(db.register_sessions, current, { counted: { cash: 10000 } });
  return writeClosure({ closures: db.closures, register: db.register_sessions, storeKey, session, counted: 10000, otherTenders: {},
    movements: await movements(), orders: await db.pos_orders.find().exec(), drafts: await db.pos_drafts.find().exec(), currency, softwareVersion: '1.0.0' });
}
async function nextSession() {
  await act(close);
  current = await act(() => open());
}
function registerActions(enabled: boolean) {
  return renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey, registerId, enabled, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  })).result.current.actions;
}
beforeEach(async () => {
  db = await createRxDatabase({ name: 'parked' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, pos_drafts: { schema: orderDraftSchema } });
  await addPosOrderCollection(db);
  await ensureRegister(db.register_sessions, 'web');
  id = uuidv7();
  a = current = await open();
  actions = registerActions(true);
});
afterEach(async () => { cleanup(); await db.remove(); });

const cash = (sessionId = current, amountMinor = 400, takenAt = at): Payment =>
  ({ id: uuidv7(), method: 'cash', status: 'captured', sessionId, amountMinor, takenAt });
const second = (session = current, amount = 300) => cash(session, amount, '2026-12-17T10:01:00.000Z');
async function park(legs = [cash()], price = 400, rounding = 0, exempt = false) {
  const builder = createOrderBuilder({ id, currency, taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: price, currency } });
  for (const leg of legs) builder.addPayment(leg, { minor: rounding });
  if (exempt) builder.setTaxExempt(true);
  const order = builder.getSnapshot();
  await act(() => writeOrderDraft(db.pos_drafts, order));
  return order;
}
async function earlier(legs = [cash()], price = 400) {
  const order = await park(legs, price);
  await nextSession();
  return order;
}
const draft = () => db.pos_drafts.findOne(id).exec();
const data = async (): Promise<string> => (await draft()).data;
const options = (earlierCash = actions): ParkedCashOptions => ({ earlierCash, currency, orders: db.pos_orders });
const approval = () => ({ sessionId: current, approvedBy: 'manager' });
async function mount(initialProps: ParkedCashOptions | null = options()) {
  const hook = await act(async () => renderHook((cash: ParkedCashOptions | null) => useParkedSales(db.pos_drafts, cash ? { cash } : undefined), { initialProps }));
  const { discardCash, discardWithApproval } = hook.result.current;
  const approve = (cash?: ParkedCashAnswer) => discardWithApproval(id, { ...approval(), cash });
  return { ...hook, ask: () => discardCash(id), approve, discard: (cash?: ParkedCashAnswer) => act(() => approve(cash)) };
}
async function checkStamp(givenBackMinor: number, keptMinor: number, ...statuses: string[]) {
  const saved = await data();
  const record = discardedRecord(saved)!;
  expect(record).toEqual({ ...approval(), at: expect.any(String), cash: { givenBackMinor, keptMinor } });
  expect(JSON.parse(saved).payments.map((leg: Payment) => leg.status)).toEqual(statuses);
}
async function alreadyReturned(leg: Payment) {
  expect(await act(() => actions.returnEarlierCash({ saleId: id, paymentId: leg.id, takenIn: leg.sessionId!,
    takenAt: leg.takenAt, amountMinor: leg.amountMinor, reason: `Cash given back, sale ${id}` }))).toBe('recorded');
}

it('A1 pays out closed-session cash only on approval', async () => {
  const { payments: [leg] } = await earlier();
  const { ask, discard } = await mount();
  const before = (await draft()).revision;
  expect(await ask()).toEqual({ amountMinor: 400, alreadyGivenBackMinor: 0 });
  expect((await draft()).revision).toBe(before);
  expect(await movements()).toEqual([]);
  await discard(given);
  expect(await movements()).toMatchObject([{ id: cashReturnId(leg.id, 0), type: 'paid_out', session_id: current,
    amountMinor: 400, reason: `Cash given back, parked sale discarded, sale ${id}` }]);
  await checkStamp(400, 0, 'voided');
  expect(await ask()).toBeNull();
});

it('A2 keeps closed-session cash captured', async () => {
  await earlier();
  await (await mount()).discard(kept);
  expect(await movements()).toEqual([]);
  await checkStamp(0, 400, 'captured');
});

it.each([['A3', given, 9600], ['A4', kept, 10000]] as const)('%s closure explains the earlier cash', async (_, answer, expected) => {
  const { payments: [leg] } = await earlier();
  await (await mount()).discard(answer);
  const { till_expected, breakdowns } = await act(close);
  expect(till_expected.cash).toBe(expected);
  expect(breakdowns.movements).toMatchObject(answer === given ? [{ id: cashReturnId(leg.id, 0), type: 'paid_out', amountMinor: 400 }] : []);
  expect(breakdowns.discarded_parked_sales).toMatchObject([{ draft_id: id, [answer === given ? 'cash_given_back_minor' : 'cash_kept_minor']: 400 }]);
  expect(breakdowns.discarded_parked_sales).not.toHaveProperty(answer === given ? '0.cash_kept_minor' : '0.cash_given_back_minor');
});

it('B1 voids and discards current cash in one write', async () => {
  await park();
  const writes = vi.spyOn(db.pos_drafts.storageInstance, 'bulkWrite');
  await (await mount()).discard(given);
  expect(writes).toHaveBeenCalledTimes(1);
  expect(await movements()).toEqual([]);
  await checkStamp(400, 0, 'voided');
  const closure = await act(close);
  expect(closure.till_expected.cash).toBe(10000);
  expect(closure.breakdowns.discarded_parked_sales).not.toHaveProperty('0.by_method.cash');
  expect(closure.breakdowns.discarded_parked_sales).toMatchObject([{ draft_id: id, by_method: {} }]);
});

it('B2 counts kept current cash', async () => {
  await park();
  await (await mount()).discard(kept);
  await checkStamp(0, 400, 'captured');
  const closure = await act(close);
  expect(closure.till_expected.cash).toBe(10400);
  expect(closure.breakdowns.discarded_parked_sales).toMatchObject([{ by_method: { cash: 400 } }]);
});

async function failedStamp() {
  await earlier();
  const hook = await mount();
  const original = await data();
  const doc = await draft(), modify = doc.incrementalModify.bind(doc);
  vi.spyOn(doc, 'incrementalModify').mockImplementation(modify).mockRejectedValueOnce(new Error('stamp failed'));
  await act(async () => { await expect(hook.approve(given)).rejects.toThrow(expect.objectContaining({ message: PARKED_CASH_ALREADY_RECORDED })); });
  expect(await data()).toBe(original);
  expect(await movements()).toHaveLength(1);
  return hook;
}
it('C1 retries a failed stamp without another payout or answer', async () => {
  const { ask, discard } = await failedStamp();
  expect(await ask()).toEqual({ amountMinor: 0, alreadyGivenBackMinor: 400 });
  await discard();
  await checkStamp(400, 0, 'voided');
  expect(await movements()).toHaveLength(1);
});

it.each([kept, given])('C2 R16 refuses $answer after a failed stamp', async answer => {
  const { approve } = await failedStamp();
  const original = await data();
  await expect(approve(answer)).rejects.toThrow(PARKED_CASH_CHANGED);
  expect(await data()).toBe(original);
  expect(await movements()).toHaveLength(1);
});

it('C3 R15 recognizes a payout left by an interrupted cancel', async () => {
  const { payments: [leg] } = await earlier();
  await alreadyReturned(leg);
  const { ask, discard } = await mount();
  expect(await ask()).toEqual({ amountMinor: 0, alreadyGivenBackMinor: 400 });
  await discard();
  await checkStamp(400, 0, 'voided');
  expect(await movements()).toMatchObject([{ id: cashReturnId(leg.id, 0) }]);
});

it.each([given, kept])('C4 serializes given_back then $answer across mounted hooks', async answer => {
  await earlier();
  const read = vi.fn(actions.earlierCashReturned);
  const first = await mount(), other = await mount(options({ ...actions, earlierCashReturned: read }));
  const writes = vi.spyOn(db.pos_drafts.storageInstance, 'bulkWrite');
  await act(async () => {
    await Promise.all([first.approve(given), other.result.current.discardWithApproval(id, { ...approval(), approvedBy: 'second', cash: answer })]);
  });
  expect(read).not.toHaveBeenCalled();
  expect(writes).toHaveBeenCalledTimes(1);
  await checkStamp(400, 0, 'voided');
  expect(await movements()).toHaveLength(1);
});

it('C4 starts over after a rejection and lets another id proceed while waiting', async () => {
  const saved = await park();
  const otherId = uuidv7();
  await act(() => writeOrderDraft(db.pos_drafts, { ...saved, id: otherId, payments: [second()] }));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = await mount(options({ ...actions, returnEarlierCash: async () => { await gate; throw new Error('disk'); } }));
  const other = await mount();
  await act(async () => {
    const rejection = expect(first.approve(given)).rejects.toThrow(PARKED_CASH_NOT_RECORDED);
    const retry = other.approve(kept);
    await other.result.current.discardWithApproval(otherId, { ...approval(), cash: { ...kept, amountMinor: 300 } });
    expect(discardedRecord(await data())).toBeUndefined();
    release();
    await Promise.all([rejection, retry]);
  });
  await checkStamp(0, 400, 'captured');
});

it('D1 pays out only the earlier of two sessions and voids both', async () => {
  const first = cash();
  await earlier([first]);
  await park([first, second()], 700);
  const { ask, discard } = await mount();
  expect(await ask()).toEqual({ amountMinor: 700, alreadyGivenBackMinor: 0 });
  await discard({ ...given, amountMinor: 700 });
  await checkStamp(700, 0, 'voided', 'voided');
  expect(await movements()).toMatchObject([{ id: cashReturnId(first.id, 0), amountMinor: 400 }]);
});

it.each([['D2', given], ['D3', kept]] as const)('%s separates cash already returned from the answer', async (_, answer) => {
  const first = cash(), last = second();
  await earlier([first, last], 700);
  await alreadyReturned(first);
  const { ask, discard } = await mount();
  expect(await ask()).toEqual({ amountMinor: 300, alreadyGivenBackMinor: 400 });
  await discard({ ...answer, amountMinor: 300 });
  const ids = (await movements()).map(m => m.id);
  if (answer === given) {
    expect(ids.sort()).toEqual([cashReturnId(first.id, 0), cashReturnId(last.id, 0)].sort());
    await checkStamp(700, 0, 'voided', 'voided');
  } else {
    expect(ids).toEqual([cashReturnId(first.id, 0)]);
    await checkStamp(400, 300, 'voided', 'captured');
  }
});

it('D4 R17 a still-open session stops the discard after the earlier payout', async () => {
  const first = cash(), c = await act(() => open('another'));
  await earlier([first, second(c)], 700);
  const { ask, approve } = await mount();
  const original = await data();
  await act(async () => { await expect(approve({ ...given, amountMinor: 700 })).rejects.toThrow(PARKED_CASH_PARTLY); });
  expect(await data()).toBe(original);
  expect(await movements()).toMatchObject([{ id: cashReturnId(first.id, 0), amountMinor: 400 }]);
  expect(await ask()).toEqual({ amountMinor: 300, alreadyGivenBackMinor: 400 });
  await expect(approve({ ...given, amountMinor: 300 })).rejects.toThrow(EARLIER_CASH_STILL_OPEN);
  expect(await data()).toBe(original);
  expect(await movements()).toHaveLength(1);
});

it('R18 retries just the second payout after it throws', async () => {
  const first = cash(), last = second();
  await earlier([first, last], 700);
  const original = await data();
  const record = vi.fn(actions.returnEarlierCash).mockImplementationOnce(actions.returnEarlierCash).mockRejectedValueOnce(new Error('disk'));
  const { ask, approve, discard } = await mount(options({ ...actions, returnEarlierCash: record }));
  await act(async () => { await expect(approve({ ...given, amountMinor: 700 })).rejects.toThrow(PARKED_CASH_PARTLY); });
  expect(await data()).toBe(original);
  expect(await movements()).toMatchObject([{ id: cashReturnId(first.id, 0), amountMinor: 400 }]);
  expect(await ask()).toEqual({ amountMinor: 300, alreadyGivenBackMinor: 400 });
  await discard({ ...given, amountMinor: 300 });
  expect(record.mock.calls.map(([input]) => input.paymentId)).toEqual([first.id, last.id, last.id]);
  expect((await movements()).map(m => m.id).sort()).toEqual([cashReturnId(first.id, 0), cashReturnId(last.id, 0)].sort());
  await checkStamp(700, 0, 'voided', 'voided');
});

it('R19 a same-session return before a refusal does not count as a payout', async () => {
  const other = await act(() => open('another'));
  await park([cash(), second(other)], 700);
  const original = await data();
  const record = vi.fn(actions.returnEarlierCash);
  const { approve } = await mount(options({ ...actions, returnEarlierCash: record }));
  await expect(approve({ ...given, amountMinor: 700 })).rejects.toThrow(EARLIER_CASH_STILL_OPEN);
  expect(record).toHaveNthResolvedWith(1, 'same_session');
  expect(record).toHaveNthResolvedWith(2, 'still_open');
  expect(await data()).toBe(original);
  expect(await movements()).toEqual([]);
});

it.each([['E1', { amountMinor: 500 }], ['E3', { tenderedMinor: 500 }]] as const)('%s returns only net cash', async (_, amounts) => {
  await earlier([{ ...cash(), ...amounts }]);
  const { ask, discard } = await mount();
  expect(await ask()).toEqual({ amountMinor: 400, alreadyGivenBackMinor: 0 });
  await discard(given);
  expect(await movements()).toMatchObject([{ amountMinor: 400 }]);
});

it('E2 nets change once across two gross legs before either is voided', async () => {
  const order = await earlier([cash(a, 250), second()]);
  const amounts = order.payments.map(leg => cashToReturnMinor(order, leg));
  expect(amounts).toEqual([250, 150]);
  const { ask, discard } = await mount();
  expect(await ask()).toEqual({ amountMinor: amounts[0] + amounts[1], alreadyGivenBackMinor: 0 });
  await discard(given);
  expect((await movements()).map(m => m.amountMinor).sort()).toEqual(amounts.sort());
  await checkStamp(400, 0, 'voided', 'voided');
});

it('E2 skips zero returns and asks nothing when only change remains', async () => {
  const first = cash(), last = second();
  await earlier([first, last]);
  const record = vi.fn(actions.returnEarlierCash);
  const { ask, discard } = await mount(options({ ...actions, returnEarlierCash: record }));
  expect(await ask()).toEqual({ amountMinor: 400, alreadyGivenBackMinor: 0 });
  await discard(given);
  expect(record).toHaveBeenCalledTimes(1);
  await checkStamp(400, 0, 'voided', 'voided');
  id = uuidv7();
  await park([cash()], 0);
  expect(await ask()).toBeNull();
  await discard();
  expect(discardedRecord(await data())).not.toHaveProperty('cash');
});

it('E4 voids rounded cash without changing the saved totals or counting its rounding', async () => {
  const order = await park([cash(a, 1000)], 998, 2);
  const { ask, discard } = await mount();
  expect(await ask()).toEqual({ amountMinor: 1000, alreadyGivenBackMinor: 0 });
  await discard({ ...given, amountMinor: 1000 });
  await checkStamp(1000, 0, 'voided');
  expect(JSON.parse(await data())).toMatchObject({ cashRoundings: [{ minor: 2 }], totalMinor: order.totalMinor, paidMinor: 1000 });
  const closure = await act(close);
  expect(closure.till_expected.cash).toBe(10000);
  expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
});

it('E5 voids both copies on an exempt sale', async () => {
  await park([cash()], 400, 0, true);
  await (await mount()).discard(given);
  await checkStamp(400, 0, 'voided');
  expect(JSON.parse(await data()).exemptedFrom.payments).toMatchObject([{ status: 'voided' }]);
});

async function store(order: Order) {
  const stored = { ...finalizeOrder(order, { registerId, capabilities: { orderCreate: 12 } }), sessionId: a };
  await act(() => db.pos_orders.insert(stored));
  return stored;
}
it('OWC9 does not ask about cash the finished sale holds, after a confirmed change of its payment method', async () => {
  const leg = { ...cash(), id: '1798156818096-7' }; // an id the finished sale does not keep, so only the method and the time tell
  const stored = await store(await earlier([leg]));
  expect(stored.payments).toMatchObject([{ method: 'cash', takenAt: at }]);
  expect(stored.payments[0]!.id).not.toBe(leg.id);
  await act(async () => { await (await db.pos_orders.findOne(stored.id).exec())!.incrementalPatch({ payments: [{ ...stored.payments[0]!,
    method: 'external', methodId: 'pos_card', correctedFrom: [{ method: 'cash', methodId: 'pos_cash', by: '7', at, storePaymentId: 'store-1' }] }] }); });
  await unchangedDiscard(await mount());
  expect(await movements()).toEqual([]);
});
async function unchangedDiscard(hook: Awaited<ReturnType<typeof mount>>) {
  const original = await data();
  expect(await hook.ask()).toBeNull();
  await hook.discard();
  const saved = await data(), record = discardedRecord(saved)!;
  expect(record).toEqual({ ...approval(), at: expect.any(String) });
  expect(saved).toBe(stampDiscarded(original, record));
  expect(await movements()).toEqual([]);
}

it.each(['A', 'B'])('F1 session %s skips cash held by id', async session => {
  const order = await park([{ ...cash(), captureMode: 'server' }]);
  if (session === 'A') await nextSession();
  const stored = await store(order);
  expect(stored.payments[0].id).toBe(order.payments[0].id);
  await unchangedDiscard(await mount());
});

it.each(['A', 'B'])('F1 session %s skips cash held by method and time alone', async session => {
  const order = await park([{ ...cash(), id: 'legacy-id' }]);
  if (session === 'A') await nextSession();
  const stored = await store(order);
  expect(stored.payments[0].id).not.toBe(order.payments[0].id);
  expect(stored.payments[0]).toMatchObject({ method: 'cash', takenAt: at });
  await unchangedDiscard(await mount());
});

it('F2 skips only the held leg', async () => {
  const first = cash(), last = second();
  const held = await park([first]);
  await earlier([first, last], 700);
  await store(held);
  const { ask, discard } = await mount();
  expect(await ask()).toEqual({ amountMinor: 300, alreadyGivenBackMinor: 0 });
  await discard({ ...given, amountMinor: 300 });
  expect(await movements()).toMatchObject([{ id: cashReturnId(last.id, 0), amountMinor: 300 }]);
  await checkStamp(300, 0, 'captured', 'voided');
});

it('F3 rereads orders that arrived after the question', async () => {
  const order = await earlier();
  const { ask, approve } = await mount();
  expect(await ask()).toEqual({ amountMinor: 400, alreadyGivenBackMinor: 0 });
  await store(order);
  await expect(approve(given)).rejects.toThrow(PARKED_CASH_CHANGED);
  expect(discardedRecord(await data())).toBeUndefined();
  expect(await movements()).toEqual([]);
});

it.each(['omitted', 'off', 'disabled'])('G1 leaves the original stamp with cash options %s', async mode => {
  await park();
  const off = mode === 'disabled' ? registerActions(false) : { ...actions, sessionsOff: () => true };
  await unchangedDiscard(await mount(mode === 'omitted' ? null : options(off)));
});

it.each(['on', 'omitted', 'off', 'disabled'])('G4 an approved discard keeps a sale with cash taken outside a session, cash options %s (#3517)', async mode => {
  await park([{ ...cash(), sessionId: undefined }]);
  const off = mode === 'disabled' ? registerActions(false) : { ...actions, sessionsOff: () => true };
  await unchangedDiscard(await mount(mode === 'omitted' ? null : options(mode === 'on' ? undefined : off)));
});

it('G2 refuses an answer without cash options', async () => {
  await park();
  const original = await data();
  await expect((await mount(null)).approve(given)).rejects.toThrow(TypeError);
  expect(await data()).toBe(original);
});

it('G3 uses the latest currency and compares without case', async () => {
  const hook = await mount({ ...options(), currency: 'USD' });
  expect(await hook.ask()).toBeNull();
  await park();
  expect(await hook.ask()).toBeNull();
  hook.rerender({ ...options(), currency: 'eur' });
  expect(await hook.ask()).toEqual({ amountMinor: 400, alreadyGivenBackMinor: 0 });
  hook.rerender({ ...options(), currency: 'USD' });
  await expect(hook.approve(given)).rejects.toThrow(PARKED_CASH_CHANGED);
  await unchangedDiscard(hook);
});

it.each(['manual card', 'locked cash', 'entered only', 'unreadable'])('G4 stamps %s without a question', async kind => {
  if (kind === 'unreadable') await act(() => db.pos_drafts.insert({ id, data: '{' }));
  else if (kind === 'entered only') await act(() => db.pos_drafts.insert({ id, data: JSON.stringify({ currency, payments: [],
    enteredPayment: { paymentId: 'entered', method: 'cash', amountMinor: 400, at } }) }));
  else await park([kind === 'manual card' ? { ...cash(), method: 'external' } : { ...cash(), locked: true }]);
  await unchangedDiscard(await mount());
});

it.each(['stamped', 'unstamped'])('G4 removes a draft with only reopened cash as before, %s', async kind => {
  await park([{ ...cash(), reopened: true, ...(kind === 'unstamped' ? { sessionId: undefined } : {}) }]);
  const { ask, discard } = await mount();
  expect(await ask()).toBeNull();
  await discard();
  expect(await draft()).toBeNull();
  expect(await movements()).toEqual([]);
});

it('G5 refuses an in-motion payment alongside cash', async () => {
  await park([cash(), { ...second(), method: 'external', status: 'pending' }]);
  const { ask, approve } = await mount();
  const original = await data();
  expect(await ask()).toBeNull();
  await expect(approve(given)).rejects.toThrow(PARKED_PAYMENT_IN_MOTION);
  expect(await data()).toBe(original);
});

it.each(['recorded', 'same_session', 'nothing_to_record'])('H1 accepts %s', async outcome => {
  if (outcome === 'nothing_to_record') await nextSession();
  await park([cash(a)]);
  if (outcome === 'recorded') await nextSession();
  const record = vi.fn(actions.returnEarlierCash);
  await (await mount(options({ ...actions, returnEarlierCash: record }))).discard(given);
  expect(record).toHaveResolvedWith(outcome);
  await checkStamp(400, 0, 'voided');
  expect(await movements()).toHaveLength(outcome === 'recorded' ? 1 : 0);
});

it.each([
  ['sale_finished', PARKED_CASH_CHANGED], ['still_open', EARLIER_CASH_STILL_OPEN], ['unknown_session', PARKED_CASH_UNKNOWN_SESSION],
  ['closing', PARKED_CASH_CLOSING], ['unproven', EARLIER_CASH_UNPROVEN],
  [new RegisterSessionRequiredError(), EARLIER_CASH_NO_SESSION], [new RegisterSessionClosedError(), EARLIER_CASH_NO_SESSION],
  [new Error('disk'), PARKED_CASH_NOT_RECORDED],
] as const)('H1 refuses %s before stamping', async (outcome, message) => {
  await park();
  const original = await data();
  const hook = await mount(options({ ...actions, returnEarlierCash: async () => {
    if (outcome instanceof Error) throw outcome;
    return outcome;
  } }));
  await expect(hook.approve(given)).rejects.toThrow(message);
  expect(await data()).toBe(original);
  expect(await movements()).toEqual([]);
});

it.each([
  [undefined, PARKED_CASH_ANSWER_NEEDED], [{ ...given, amountMinor: 401 }, PARKED_CASH_CHANGED],
  [{ ...given, answer: 'other' } as unknown as ParkedCashAnswer, TypeError],
] as const)('H2 refuses invalid answer %j', async (answer, error) => {
  await earlier();
  const original = await data();
  await expect((await mount()).approve(answer)).rejects.toThrow(error);
  expect(await data()).toBe(original);
  expect(await movements()).toEqual([]);
});

it('H3 AR3 refuses to stamp changed data after a return', async () => {
  const order = await earlier();
  const extra = second();
  const hook = await mount(options({ ...actions, returnEarlierCash: async input => {
    const outcome = await actions.returnEarlierCash(input);
    await writeOrderDraft(db.pos_drafts, { ...order, payments: [...order.payments, extra] });
    return outcome;
  } }));
  await act(async () => { await expect(hook.approve(given)).rejects.toThrow(expect.objectContaining({ message: PARKED_CASH_ALREADY_RECORDED })); });
  expect(discardedRecord(await data())).toBeUndefined();
  expect(JSON.parse(await data()).payments).toMatchObject([{ status: 'captured' }, extra]);
  expect(await movements()).toHaveLength(1);
});

it.each([
  ['required', new RegisterSessionRequiredError(), EARLIER_CASH_NO_SESSION],
  ['closed', new RegisterSessionClosedError(), EARLIER_CASH_UNPROVEN],
  ['other', new Error('disk'), EARLIER_CASH_UNPROVEN],
  ['orders', new RegisterSessionRequiredError(), EARLIER_CASH_UNPROVEN],
] as const)('H4 refuses unreadable evidence (%s) at both steps', async (kind, error, message) => {
  await park();
  const original = await data();
  if (kind === 'orders') vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValue(error);
  const hook = await mount(options(kind === 'orders' ? actions : { ...actions, earlierCashReturned: async () => { throw error; } }));
  await expect(hook.ask()).rejects.toThrow(message);
  await expect(hook.approve(given)).rejects.toThrow(message);
  expect(await data()).toBe(original);
  expect(await movements()).toEqual([]);
});

it('H5 AR2 never restores a draft removed during the return', async () => {
  await earlier();
  const hook = await mount(options({ ...actions, returnEarlierCash: async input => {
    const outcome = await actions.returnEarlierCash(input);
    await (await draft()).remove();
    return outcome;
  } }));
  await act(async () => { await expect(hook.approve(given)).rejects.toThrow(expect.objectContaining({ message: PARKED_CASH_ALREADY_RECORDED })); });
  expect(await draft()).toBeNull();
  expect(await movements()).toHaveLength(1);
});

it('R13 a missing draft refuses with or without a cash answer', async () => {
  await park();
  const { approve } = await mount();
  await act(async () => { await (await draft()).remove(); });
  await expect(approve(given)).rejects.toThrow(PARKED_SALE_GONE);
  await expect(approve()).rejects.toThrow(PARKED_SALE_GONE);
  expect(await draft()).toBeNull();
  expect(await movements()).toEqual([]);
});

it('R14 preserves another caller’s discard written after the cash check', async () => {
  await park();
  const first = stampDiscarded(await data(), { ...approval(), approvedBy: 'first', at, cash: { givenBackMinor: 0, keptMinor: 400 } });
  const hook = await mount(options({ ...actions, returnEarlierCash: async input => {
    const outcome = await actions.returnEarlierCash(input);
    await (await draft()).incrementalPatch({ data: first });
    return outcome;
  } }));
  await hook.discard(given);
  expect(await data()).toBe(first);
  expect(await movements()).toEqual([]);
});

it('D11 AR1 a save that starts after the pay-back is recorded refuses the discard, and a later one records it only once', async () => {
  const { payments: [leg] } = await earlier();
  let fail!: () => void;
  const saving = new Promise<void>((_, reject) => { fail = () => reject(new Error('save failed')); });
  const returnEarlierCash = vi.fn<ParkedCashOptions['earlierCash']['returnEarlierCash']>(async input => {
    const outcome = await actions.returnEarlierCash(input);
    registerCompletion(id, {}, saving);
    return outcome;
  });
  const { approve, rerender } = await mount(options({ ...actions, returnEarlierCash }));
  const before = await data();
  await act(async () => { await expect(approve(given)).rejects.toThrow(expect.objectContaining({ message: PARKED_CASH_ALREADY_RECORDED })); });
  expect(await movements()).toMatchObject([{ id: cashReturnId(leg.id, 0), type: 'paid_out', amountMinor: 400 }]);
  expect(await data()).toBe(before);
  fail();
  await Promise.allSettled([saving]);
  rerender(options());
  await act(() => approve());
  expect(await movements()).toHaveLength(1);
  await checkStamp(400, 0, 'voided');
});

it('AR4 a write that fails after a recorded pay-out says it is recorded and keeps the error as cause', async () => {
  await earlier();
  const { approve } = await mount();
  const disk = new Error('disk');
  vi.spyOn(await draft(), 'incrementalModify').mockRejectedValueOnce(disk);
  const refusal = await act(() => approve(given).then(() => undefined, (error: Error) => error));
  expect(refusal?.message).toBe(PARKED_CASH_ALREADY_RECORDED);
  expect(refusal?.cause).toBe(disk);
  expect(await movements()).toHaveLength(1);
});

// Removes the draft once the discard has read it, so the write finds it deleted.
const removedWhileChecking = () => options({ ...actions, earlierCashReturned: async paymentId => {
  await (await draft())?.incrementalRemove();
  return actions.earlierCashReturned(paymentId);
} });

it('AR5 a pay-out recorded by an earlier press is named when the next discard is refused', async () => {
  await earlier();
  let fail!: () => void;
  const saving = new Promise<void>((_, reject) => { fail = () => reject(new Error('save failed')); });
  const { approve, rerender } = await mount(options({ ...actions, returnEarlierCash: async input => {
    const outcome = await actions.returnEarlierCash(input);
    registerCompletion(id, {}, saving);
    return outcome;
  } }));
  await act(async () => { await expect(approve(given)).rejects.toThrow(expect.objectContaining({ message: PARKED_CASH_ALREADY_RECORDED })); });
  fail();
  await Promise.allSettled([saving]);
  rerender(removedWhileChecking());
  await act(async () => { await expect(approve()).rejects.toThrow(expect.objectContaining({ message: PARKED_CASH_ALREADY_RECORDED })); });
  expect(await draft()).toBeNull();
  expect(await movements()).toHaveLength(1);
});

it('AR7 kept cash with nothing given back before keeps the general refusal', async () => {
  await earlier();
  const { approve } = await mount(removedWhileChecking());
  await act(async () => { await expect(approve(kept)).rejects.toThrow(expect.objectContaining({ message: PARKED_SALE_GONE })); });
  expect(await movements()).toEqual([]);
});

it('AR9 a pay-out recorded earlier is named when the rest is kept and the discard is refused', async () => {
  const first = cash();
  await earlier([first, second()], 700);
  await alreadyReturned(first);
  const { approve } = await mount(removedWhileChecking());
  await act(async () => { await expect(approve({ ...kept, amountMinor: 300 })).rejects.toThrow(expect.objectContaining({ message: PARKED_CASH_ALREADY_RECORDED })); });
  expect(await movements()).toMatchObject([{ id: cashReturnId(first.id, 0), amountMinor: 400 }]);
});
