import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { LogEntry } from '../logging';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { cashReturnId } from './cash-return-id';
import { registerFactsLogger } from './facts';
import { registerCommandCollection, type RegisterCommandCollection } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type CashMovement, type RegisterSession } from './schemas';
import {
  closeSession, openSession, RegisterMovementLinkedError, RegisterSessionRequiredError, writeClosure,
  type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection,
} from './session-store';
import { useRegisterSession, type UseRegisterSessionOptions } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection; closures: ClosureCollection;
  pos_orders: RxCollection<PosOrder>; register_commands: RegisterCommandCollection;
}>;
const facts: LogEntry[] = [];
registerFactsLogger.addSink({ id: 'cash-returns', levels: ['info'], write: (entry) => facts.push(entry) });
const paymentId = 'leg-1';
const first = cashReturnId(paymentId, 0);
const input = { saleId: 'sale', takenIn: '', paymentId, amountMinor: 400, reason: 'Cancelled' };
const open = () => openSession(db.register_sessions, {
  registerId: 'register', storeKey: 'store', expectedFloatMinor: 10000, countedFloatMinor: 10000,
  openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
});
const close = (id: string) => closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
const freeze = (session: RegisterSession, movements: CashMovement[] = []) => writeClosure({
  closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 10000,
  otherTenders: {}, movements, orders: [], softwareVersion: '1.0.0',
  liveLegs: session.id === input.takenIn ? [{ id: paymentId, sessionId: input.takenIn, method: 'cash', amountMinor: 400 }] : [],
});

beforeEach(async () => {
  const created: RxDatabase = await createRxDatabase({
    name: 'returnhook' + Math.random().toString(36).slice(2), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, register_commands: registerCommandCollection(),
  });
  await addPosOrderCollection(created);
  db = created as unknown as typeof db;
  await ensureRegister(db.register_sessions, 'web');
  input.takenIn = (await open()).id;
  await freeze(await close(input.takenIn));
  facts.length = 0;
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await db.remove();
});

function mount(overrides: Partial<UseRegisterSessionOptions> = {}) {
  return renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey: 'store', registerId: 'register', enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null, ...overrides,
  }));
}

it.each(['orders', 'refunds'])('M2c checks and records cash while %s load', async collection => {
  await open();
  const { result } = mount({ [collection]: null });
  const { earlierCashReturned, returnEarlierCash } = result.current.actions;
  await act(async () => {
    expect(await earlierCashReturned(paymentId)).toBe(false);
    expect(await returnEarlierCash(input)).toBe('recorded');
    expect(await earlierCashReturned(paymentId)).toBe(true);
  });
});

it.each(['sessions', 'movements', 'closures', 'registerId'])('M2d cannot prove a return without %s', async collection => {
  await open();
  const { result } = mount({ [collection]: null });
  expect(await result.current.actions.returnEarlierCash(input)).toBe('unproven');
  await expect(result.current.actions.earlierCashReturned(paymentId)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
  expect(await db.cash_movements.count().exec()).toBe(0);
});

it('T7 sessions stay enabled without a register id', () => {
  const { result } = mount({ registerId: null });
  expect(result.current.actions.sessionsOff()).toBe(false);
});

it('A6 requires an open session before recording', async () => {
  const { result } = mount();
  await act(async () => {
    await expect(result.current.actions.returnEarlierCash(input)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
  });
  expect(await db.cash_movements.count().exec()).toBe(0);
  expect(facts).toEqual([]);
});

it('records nothing for a caller that asks with sessions switched off', async () => {
  await open();
  const { result } = mount({ enabled: false });
  expect(result.current.actions.sessionsOff()).toBe(true);
  await expect(result.current.actions.returnEarlierCash(input)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
  expect(await db.cash_movements.count().exec()).toBe(0);
});

it('A7 propagates insert failures without recording a fact', async () => {
  await open();
  const { result } = mount();
  const failure = new Error('insert failed');
  vi.spyOn(db.cash_movements, 'insert').mockRejectedValueOnce(failure);
  await act(async () => { await expect(result.current.actions.returnEarlierCash(input)).rejects.toBe(failure); });
  expect(await db.cash_movements.count().exec()).toBe(0);
  expect(facts).toEqual([]);
});

it('A9 uses the command collection and reconciles the new attempt', async () => {
  const b = await open();
  const commands = db.register_commands;
  const { result } = mount({ commands, capabilities: { orderCreate: 1, register: 1 } });
  const record = () => result.current.actions.returnEarlierCash(input);
  await act(async () => { expect(await record()).toBe('recorded'); });
  await waitFor(async () => expect(await commands.findOne('movement.record:' + first).exec()).toBeTruthy());
  await act(async () => {
    await freeze(await close(b.id));
    await db.cash_movements.findOne(first).remove();
    await open();
    expect(await record()).toBe('recorded');
  });
  const second = cashReturnId(paymentId, 1);
  await waitFor(async () => expect(await commands.findOne('movement.record:' + second).exec()).toBeTruthy());
  expect(await result.current.actions.earlierCashReturned(paymentId)).toBe(true);
});

it('B1 records just one movement and fact across repeats and a remount', async () => {
  const b = await open();
  const view = mount();
  await act(async () => {
    expect(await view.result.current.actions.returnEarlierCash(input)).toBe('recorded');
    expect(await view.result.current.actions.returnEarlierCash(input)).toBe('recorded');
  });
  view.unmount();
  const { result } = mount();
  await act(async () => { expect(await result.current.actions.returnEarlierCash(input)).toBe('recorded'); });
  expect(await db.cash_movements.count().exec()).toBe(1);
  expect(facts).toMatchObject([{ data: { context: {
    type: 'register.movement-recorded', movementId: first, movementType: 'paid_out', amount: 400, sessionId: b.id,
  } } }]);
});

it.each([true, false])('B5 checks live and closed returns without requiring an open session (counted %s)', async (counted) => {
  const b = await open();
  const { result } = mount();
  const check = () => result.current.actions.earlierCashReturned(paymentId);
  await act(async () => {
    expect(await check()).toBe(false);
    expect(await result.current.actions.returnEarlierCash(input)).toBe('recorded');
    expect(await check()).toBe(true);
    const closed = await close(b.id);
    await expect(check()).rejects.toThrow('cash_return_unproven');
    await freeze(closed, counted ? await db.cash_movements.find().exec() : []);
    expect(await check()).toBe(counted);
  });
});

it('B5 rejects missing collections', async () => {
  const { result } = mount({ movements: null });
  await expect(result.current.actions.earlierCashReturned(paymentId)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
});

it('E1 rejects linked Undo without writing to the session or movements, and allows ordinary Undo', async () => {
  const b = await open();
  const { result } = mount();
  const { returnEarlierCash, voidMovement, recordMovement } = result.current.actions;
  await act(async () => {
    await returnEarlierCash(input);
    const revision = b.getLatest().revision;
    const row = await db.cash_movements.findOne(first).exec(true);
    await expect(voidMovement(first)).rejects.toBeInstanceOf(RegisterMovementLinkedError);
    expect(row.getLatest().revision).toBe(row.revision);
    expect(b.getLatest().revision).toBe(revision);
    expect(await db.cash_movements.count().exec()).toBe(1);
    expect(facts).toHaveLength(1);
    const other = await recordMovement({ type: 'paid_out', amountMinor: 400, reason: 'Milk' });
    expect(await voidMovement(other.id)).toMatchObject({ type: 'void', voids: other.id });
  });
});
