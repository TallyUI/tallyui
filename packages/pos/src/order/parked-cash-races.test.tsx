import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection, uuidv7 } from '../pos-order';
import { cashReturnId } from '../register/cash-return-id';
import { isRegisterClosing, REGISTER_CLOSING } from '../register/closing';
import { ensureRegister } from '../register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type Closure } from '../register/schemas';
import { openSession } from '../register/session-store';
import { useRegisterSession } from '../register/use-register-session';
import { useSale } from '../sale/use-sale';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { createOrderBuilder } from './order-builder';
import { discardedRecord, orderDraftSchema, writeOrderDraft, type ParkedCashAnswer } from './order-drafts';
import { PARKED_CASH_ALREADY_RECORDED, PARKED_SALE_GONE } from './parked-cash';
import type { Payment } from './types';
import { useParkedSales } from './use-parked-sales';

const registerId = 'register', storeKey = 'store', currency = 'EUR';
const pricing = { currency, pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const given = { answer: 'given_back', amountMinor: 400 } as const;
const counted = { cash: 10000 };
let db: RxDatabase, id: string, sessionId: string, register: ReturnType<typeof mountRegister>;

const open = async (key = registerId) => (await openSession(db.register_sessions, {
  registerId: key, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 12, day: 17 },
})).id;
function mountRegister(key = registerId) {
  return renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey, registerId: key, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: db.pos_drafts, liveSale: null, currency,
  })).result;
}
beforeEach(async () => {
  db = await createRxDatabase({ name: 'races' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, pos_drafts: { schema: orderDraftSchema } });
  await addPosOrderCollection(db);
  await ensureRegister(db.register_sessions, 'web');
  id = uuidv7();
  sessionId = await open();
  register = await act(async () => mountRegister());
  await waitFor(() => expect(register.current.session?.id).toBe(sessionId));
});
afterEach(async () => { cleanup(); await db.remove(); });

const draft = (key = id) => db.pos_drafts.findOne(key).exec();
const movements = () => db.cash_movements.find().exec();
const close = () => register.current.actions.closeSession({ counted });
async function nextSession() {
  sessionId = await act(() => open());
  await waitFor(() => expect(register.current.session?.id).toBe(sessionId));
}
const cash = (amountMinor = 400): Payment => ({
  id: uuidv7(), method: 'cash', status: 'captured', sessionId, amountMinor, takenAt: '2026-12-17T10:00:00.000Z',
});
async function park(legs: Payment[], key = id) {
  const builder = createOrderBuilder({ id: key, currency, taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  const amount = legs.reduce((total, leg) => total + leg.amountMinor, 0);
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount, currency } });
  for (const leg of legs) builder.addPayment(leg);
  await act(() => writeOrderDraft(db.pos_drafts, builder.getSnapshot()));
  return draft(key);
}
async function parkEarlier(amount: number) {
  const leg = cash(amount);
  await park([leg]);
  const z = await act(close);
  expect(z.breakdowns.held_payments).toEqual([{ clientPaymentId: leg.id, method: 'cash', amountMinor: amount }]);
  await nextSession();
  return leg;
}
async function mountDiscard(withCash = true) {
  const options = { earlierCash: register.current.actions, currency, orders: db.pos_orders };
  const { result } = await act(async () => renderHook(() => useParkedSales(db.pos_drafts, withCash ? { cash: options } : undefined)));
  return (answer: ParkedCashAnswer = given, key = id) => result.current.discardWithApproval(key, {
    sessionId, approvedBy: 'manager', ...(withCash ? { cash: answer } : {}),
  });
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

// Pause after the cash answers, just before RxDB runs the discard modifier.
async function pauseWrite(key = id, diskError = false) {
  const doc = await draft(key), modify = doc.incrementalModify.bind(doc);
  const entered = gate(), resume = gate();
  vi.spyOn(doc, 'incrementalModify').mockImplementationOnce(async modifier => {
    entered.release();
    await resume.wait;
    if (diskError) throw new Error('disk');
    return modify(modifier);
  });
  return { entered: entered.wait, release: resume.release };
}

function checkHeld(z: Closure, leg: Payment) {
  expect(z.session_id).toBe(sessionId);
  expect(z.till_expected.cash).toBe(10400);
  expect(z.breakdowns.held_payments).toEqual([{ clientPaymentId: leg.id, method: 'cash', amountMinor: 400 }]);
  expect(z.breakdowns.movements).toEqual([]);
}

async function checkGiven(z: Closure, earlier?: Payment) {
  const amount = earlier ? 700 : 400;
  expect(z.session_id).toBe(sessionId);
  expect(z.till_expected.cash).toBe(earlier ? 9700 : 10000);
  expect(z.breakdowns.held_payments).toEqual([]);
  expect(z.breakdowns.discarded_parked_sales).toMatchObject([{ draft_id: id, cash_given_back_minor: amount }]);
  const paid = earlier ? [{ id: cashReturnId(earlier.id, 0), type: 'paid_out', amountMinor: 300 }] : [];
  expect(z.breakdowns.movements).toMatchObject(paid);
  expect(await movements()).toMatchObject(paid.map(row => ({ ...row, session_id: sessionId })));
  const saved = (await draft()).data;
  expect(discardedRecord(saved)?.cash).toEqual({ givenBackMinor: amount, keptMinor: 0 });
  expect(JSON.parse(saved).payments.map((leg: Payment) => leg.status)).toEqual(earlier ? ['voided', 'voided'] : ['voided']);
}

it.each([
  ['R1', 'given_back', false], ['R5', 'kept', false], ['R6', 'given_back', true],
] as const)('%s close waits for the %s write (disk error %s)', async (_, answer, diskError) => {
  const leg = cash(), original = (await park([leg])).data;
  const discard = await mountDiscard();
  const write = await pauseWrite(id, diskError);
  const z = await act(async () => {
    const pending = discard({ answer, amountMinor: 400 });
    await write.entered;
    const reads = vi.spyOn(db.register_sessions.storageInstance, 'findDocumentsById');
    const closing = close();
    const readBeforeWrite = reads.mock.calls.length;
    write.release();
    if (diskError) await expect(pending).rejects.toThrow('disk');
    else await expect(pending).resolves.toBeUndefined();
    const closure = await closing;
    expect(readBeforeWrite).toBe(0);
    return closure;
  });
  if (answer === 'given_back' && !diskError) return checkGiven(z);
  checkHeld(z, leg);
  expect(await movements()).toEqual([]);
  if (diskError) {
    expect((await draft()).data).toBe(original);
    expect(z.breakdowns.discarded_parked_sales).toBeUndefined();
  } else {
    expect(z.breakdowns.discarded_parked_sales).toMatchObject([{ draft_id: id, cash_kept_minor: 400 }]);
    expect(discardedRecord((await draft()).data)?.cash).toEqual({ givenBackMinor: 0, keptMinor: 400 });
  }
});

it('R2 refuses during close and pays out once in the next session', async () => {
  const leg = cash(), original = (await park([leg])).data;
  const discard = await mountDiscard();
  const z = await act(async () => {
    const closing = close();
    await expect(discard()).rejects.toThrow(REGISTER_CLOSING);
    return closing;
  });
  checkHeld(z, leg);
  expect((await draft()).data).toBe(original);
  expect(await movements()).toEqual([]);
  await nextSession();
  await act(() => discard());
  expect(await movements()).toMatchObject([{ id: cashReturnId(leg.id, 0), type: 'paid_out', session_id: sessionId, amountMinor: 400 }]);
  expect(discardedRecord((await draft()).data)).toMatchObject({ sessionId, cash: { givenBackMinor: 400, keptMinor: 0 } });
});

const starts = Array.from({ length: 40 }, (_, gap) => gap).flatMap(gap =>
  ['close', 'discard'].map(first => ({ gap, first })));
for (const row of ['R3', 'R4']) {
  it.each(starts)(row + ' $first first, $gap microtasks apart', async ({ gap, first }) => {
    const earlier = row === 'R4' ? await parkEarlier(300) : undefined;
    const leg = cash();
    const original = (await park(earlier ? [leg, earlier] : [leg])).data;
    const discard = await mountDiscard();
    const giveBack = () => discard({ ...given, amountMinor: earlier ? 700 : 400 });
    const [result, z] = await act(async () => {
      const closing = first === 'close' ? close() : undefined;
      const giving = first === 'discard' ? giveBack() : undefined;
      for (let i = 0; i < gap; ++i) await Promise.resolve();
      const pending = giving ?? giveBack();
      const closure = closing ?? close();
      return Promise.all([pending.then(() => 'given' as const, (error: unknown) => ({ error })), closure]);
    });
    if (result === 'given') await checkGiven(z, earlier);
    else {
      expect(result.error).toEqual(new Error(REGISTER_CLOSING));
      checkHeld(z, leg);
      expect(z.breakdowns.discarded_parked_sales).toBeUndefined();
      expect((await draft()).data).toBe(original);
      expect(await movements()).toEqual([]);
    }
  });
}

it.each([
  ['started before the first one ended', false],
  ['started after the first one ended', true],
])('R7 a close %s waits for the other discard', async (_name, afterFirst) => {
  const other = uuidv7();
  await park([cash()]);
  await park([cash()], other);
  const discard = await mountDiscard();
  const first = await pauseWrite(), second = await pauseWrite(other);
  const z = await act(async () => {
    const one = discard(), two = discard(given, other);
    await Promise.all([first.entered, second.entered]);
    const reads = vi.spyOn(db.register_sessions.storageInstance, 'findDocumentsById');
    let closing = afterFirst ? undefined : close();
    first.release();
    await expect(one).resolves.toBeUndefined();
    if (afterFirst) {
      reads.mockClear();
      closing = close();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const readsWhileHeld = reads.mock.calls.length;
    second.release();
    await expect(two).resolves.toBeUndefined();
    const closure = await closing!;
    expect(readsWhileHeld).toBe(0);
    return closure;
  });
  expect(z.till_expected.cash).toBe(10000);
  expect(z.breakdowns.held_payments).toEqual([]);
  expect(z.breakdowns.discarded_parked_sales).toHaveLength(2);
  for (const key of [id, other]) {
    expect(z.breakdowns.discarded_parked_sales).toContainEqual(expect.objectContaining({ draft_id: key, cash_given_back_minor: 400 }));
    expect(discardedRecord((await draft(key)).data)?.cash).toEqual({ givenBackMinor: 400, keptMinor: 0 });
  }
  expect(await movements()).toEqual([]);
});

it('R8 closing another register does not refuse this discard', async () => {
  const x = await act(() => open('other'));
  const other = await act(async () => mountRegister('other'));
  await waitFor(() => expect(other.current.session?.id).toBe(x));
  await park([cash()]);
  const discard = await mountDiscard();
  const z = await act(async () => {
    const closing = other.current.actions.closeSession({ counted });
    expect(isRegisterClosing('other')).toBe(true);
    await expect(discard()).resolves.toBeUndefined();
    return closing;
  });
  expect(z.session_id).toBe(x);
  expect(z.till_expected.cash).toBe(10000);
  expect(z.breakdowns.held_payments).toEqual([]);
  expect(discardedRecord((await draft()).data)).toMatchObject({ sessionId, cash: { givenBackMinor: 400, keptMinor: 0 } });
  expect(await movements()).toEqual([]);
});

function mountSale() {
  return renderHook(() => useSale(pricing, {
    registerId, cashierRef: 'cashier', drafts: db.pos_drafts, autosave: false,
    session: { id: sessionId, sessions: db.register_sessions },
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> }).result;
}

it('D1 a missing draft refuses an approved discard without a cash answer', async () => {
  const discard = await mountDiscard(false);
  await expect(discard()).rejects.toThrow(PARKED_SALE_GONE);
});

it('D2 a draft deleted during the write refuses an approved discard without a cash answer', async () => {
  const doc = await park([cash()]), discard = await mountDiscard(false), write = await pauseWrite();
  await act(async () => {
    const pending = discard();
    await write.entered;
    await doc.remove();
    write.release();
    await expect(pending).rejects.toThrow(PARKED_SALE_GONE);
  });
  expect(await draft()).toBeNull();
});

it.each(['R9', 'R10', 'R11'])('%s AR2 a resume that removes the draft first wins', async row => {
  const leg = row === 'R10' ? await parkEarlier(400) : cash();
  if (row !== 'R10') await park([leg]);
  const discard = await mountDiscard(row !== 'R11');
  const sale = mountSale();
  const write = await pauseWrite();
  const paid = row === 'R10' ? [{ id: cashReturnId(leg.id, 0), type: 'paid_out', session_id: sessionId, amountMinor: 400 }] : [];
  await act(async () => {
    const pending = discard();
    await write.entered;
    expect(await movements()).toMatchObject(paid);
    expect(await sale.current.resume(id)).toBeNull();
    write.release();
    await expect(pending).rejects.toThrow(expect.objectContaining({ message: row === 'R10' ? PARKED_CASH_ALREADY_RECORDED : PARKED_SALE_GONE }));
  });
  expect(sale.current.order.id).toBe(id);
  expect(sale.current.order.payments).toMatchObject([{ id: leg.id, amountMinor: 400, status: 'captured' }]);
  expect(await draft()).toBeNull();
  expect(await movements()).toMatchObject(paid);
});

it('R12 a discard written before the resume removes the draft wins', async () => {
  const doc = await park([cash()]);
  const discard = await mountDiscard();
  const sale = mountSale();
  const entered = gate(), release = gate();
  const remove = doc.remove.bind(doc);
  Object.defineProperty(doc, 'remove', { configurable: true, writable: true, value: doc.remove });
  vi.spyOn(doc, 'remove').mockImplementationOnce(async () => {
    entered.release();
    await release.wait;
    return remove();
  });
  await act(async () => {
    const pending = sale.current.resume(id);
    await entered.wait;
    await expect(discard()).resolves.toBeUndefined();
    release.release();
    await expect(pending).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  expect(sale.current.order.payments).toEqual([]);
  const saved = (await draft()).data;
  expect(discardedRecord(saved)?.cash).toEqual({ givenBackMinor: 400, keptMinor: 0 });
  expect(JSON.parse(saved).payments).toMatchObject([{ status: 'voided' }]);
  expect(await movements()).toEqual([]);
});
