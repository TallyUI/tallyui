// Ported from WCPOS `next` `3b5331b5c` `use-register-session.test.tsx` (ADR-032 amendment 1).
// Only the harness changes: memory RxDB with the real a2 collections and `pos_orders` instead of
// a mocked session store, collections and engine; a capturing sink on `registerFactsLogger`
// instead of a mocked `getLogger`. Money is minor units at exponent 2 ('100' becomes 10000), and
// actors are string ids.
//
// The source has 33 declarations: 26 `it` and 7 `it.each`. Ported (9): 'logs %s with the cashier
// only after it succeeds', 'keeps repeated %s actions as distinct audit attempts', 'logs the
// closed snapshot with its count and variance', 'records %s under movementType, not the event
// type', 'logs a void with the reversal id and the current cashier', 'does not report an open
// when its write fails', 'records a no-sale without claiming cash moved', 'passes the store
// opening day across the session writer boundary', 'derives expected locally while a movement is
// still on its way to the server'.
//
// Not ported (24), each for the reason given:
// - server figures (`server_expected`, `sync_status`; registers job c2):
//   'keeps deriving expected locally when the server permanently refused the movement',
//   'trusts the server total once every local row is delivered'.
// - movement retry and refused movements (c2): 'counts a refused movement as outstanding and
//   keeps it in the list for retry', the three `refusedMovements` tests ('outlives the session
//   it belonged to', 'ignores a refused movement belonging to another register', 'is empty once
//   the row is accepted'), 'logs a manual retry with the current cashier and the movement
//   session', 'does not log a manual retry when resetting the movement fails'.
// - refunds and refund parents (no refund model yet): 'keeps the initial empty snapshot, then
//   recomputes inserts, updates and deletion and permits server re-anchoring' (also server
//   anchoring), 'observes old held parents and later allocations without importing their sales
//   count', 'loads another session stamp referenced by this session payment allocations',
//   'deduplicates parents also returned by the recent sales query', 'requests missing stamped
//   refund parents, releases on arrival, and keeps resident parents local', 'replaces missing
//   parent demand and releases it when the session scope changes or unmounts', 'includes a
//   refund emitted during the session write, with a missing parent %s', 'derives the closure
//   before anchor clearing settles, allocation-only %s' (also server anchoring), 'waits for
//   missing refund parents before computing the closure tender', 'ignores an unrelated resident
//   parent emission while awaiting the missing parent tender', 'waits for the parent emission
//   after readiness, with same-parent replacement %s', 'follows replacement refund parent handles
//   before computing the closure tender', 'shares one close deadline across replacement refund
//   parent handles', 'queries refunds by the promoted session field and referenced ids' (also
//   the WooCommerce ledger and engine query).
// - server anchoring: 'keeps processing after anchor patch failures and derives the closure'.
// - WooCommerce ledger and credentials: 'persists closure actor names for opener $opened_by and
//   approver $approved_by (recovered: $recovered)' reads `wp_credentials` through `site.populate`
//   and renders WCPOS's receipt template; the app supplies `labels.resolveCashierName` here, and
//   the close test below checks the names it persists.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, newRxError, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { RegisterInfo } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { createOrderBuilder } from '../order/order-builder';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import { orderDraftSchema, restoreOrderDraft, sessionTakenLegs, writeOrderDraft } from '../order/order-drafts';
import { finalizeOrder } from '../pos-order/finalize';
import { addPosOrderCollection } from '../pos-order/open';
import { reopenRefusedOrder } from '../pos-order/reopen';
import type { PosOrder, PosOrderPayment } from '../pos-order/types';
import { addPosRefundCollection } from '../refund/open';
import type { PosRefund, PosRefundCollection } from '../refund/pos-refund';
import { registerFactsLogger } from './facts';
import { adoptRegisterResults } from './register-adoption';
import { reconcileRegisterCommands, registerCommandCollection, registerCommandsLogger, type RegisterCommandCollection } from './register-commands';
import { readFresh } from '../rxdb';
import { bindRegister, ensureRegister, readRegister, RegisterOtherCurrencyError } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type RegisterSession } from './schemas';
import { serverClose } from './server-close.test-helper';
import {
  closeSession,
  openSession,
  recordMovement,
  RegisterSessionRequiredError,
  RegisterNeedsUpgradeError,
  RegisterSessionConflictError,
  RegisterTakeOverError,
  RegisterMovementStrandedError,
  stampSession,
  startCounting,
  sweepOrphanStamps,
  SWEEP_GRACE_MS,
  backToSelling,
  writeClosure,
  type CashMovementCollection,
  type ClosureCollection,
  type RegisterSessionCollection,
} from './session-store';
import { RegisterApprovalRequiredError, RegisterCloseIncompleteError, RegisterSaleSavingError, RegisterSessionAlreadyOpenError, RegisterTenderInProgressError, useRegisterSession, type UseRegisterSessionOptions } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection; closures: ClosureCollection;
  pos_orders: RxCollection<PosOrder>;
  pos_refunds: PosRefundCollection;
  register_commands: RegisterCommandCollection;
}>;
const logs: LogEntry[] = [];
const commandLogs: LogEntry[] = [];
registerCommandsLogger.addSink({ id: 'commands-capture', levels: ['error'], write: (entry) => commandLogs.push(entry) });
registerFactsLogger.addSink({ id: 'hook-capture', levels: ['debug', 'info', 'warn', 'error'], write: (e) => logs.push(e) });
const actor = { id: '7', name: 'Pat' };

beforeEach(async () => {
  logs.length = 0;
  commandLogs.length = 0;
  const created: RxDatabase = await createRxDatabase({
    name: `hook${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
    multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(),
    cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema },
    register_commands: registerCommandCollection(),
  });
  await addPosOrderCollection(created);
  await addPosRefundCollection(created);
  db = created as unknown as typeof db;
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

function options(overrides: Partial<UseRegisterSessionOptions> = {}): UseRegisterSessionOptions {
  return {
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey: 'store', registerId: 'register', enabled: true, actor,
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null, ...overrides,
  };
}
function render(overrides: Partial<UseRegisterSessionOptions> = {}) {
  return renderHook((props: UseRegisterSessionOptions) => useRegisterSession(props), { initialProps: options(overrides) });
}
async function settled(overrides: Partial<UseRegisterSessionOptions> = {}) {
  const view = render(overrides);
  await waitFor(() => expect(view.result.current.session).not.toBeNull());
  return view.result;
}
function seed(openedBy = '7', registerId = 'register') {
  return openSession(db.register_sessions, {
    registerId, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy, businessDay: { year: 2026, month: 9, day: 16 },
  });
}

it.each([false, true])('loads until the bound register emits its first snapshot (open session: %s)', async (open) => {
  if (open) await seed();
  const { result } = render();
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.session?.status).toBe(open ? 'open' : undefined);
});

it.each([{ enabled: false }, { registerId: null }])('does not load when disabled or unbound: %j', (overrides) => {
  expect(render(overrides).result.current.loading).toBe(false);
});

it('keeps loading while the sessions collection is opening', async () => {
  const { result } = render({ sessions: null });
  expect(result.current.loading).toBe(true);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(result.current.loading).toBe(true);
});

it('loads again on the render that changes the bound register', async () => {
  await seed();
  const { result, rerender } = render();
  await waitFor(() => expect(result.current.loading).toBe(false));
  rerender(options({ registerId: 'other' }));
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.session).toBeNull();
});

it('does not load when the register id is empty', () => {
  expect(render({ registerId: '' }).result.current.loading).toBe(false);
});

it('logs a failed snapshot and stops loading until the register changes', async () => {
  await seed('7', 'other');
  const query = vi.spyOn(db.closures.storageInstance, 'query').mockRejectedValue(new Error('closure read failed'));
  const { result, rerender } = render();
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.session).toBeNull();
  expect(logs.filter((entry) => entry.level === 'error')).toMatchObject([{
    message: 'Register session snapshot failed',
    data: { context: { type: 'register.snapshot-failed', registerId: 'register', error: 'Error: closure read failed' } },
  }]);
  query.mockRestore();
  rerender(options({ registerId: 'other' }));
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.session?.register_id).toBe('other');
});

it('a register holding a session whose status this build does not know needs upgrade: no current or sellable session', async () => {
  await db.register_sessions.insert({
    id: 'unknown-status', register_id: 'register', status: 'abandoned-by-till' as unknown as RegisterSession['status'],
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  const view = render();
  expect(view.result.current.needsUpgrade).toBe(false);
  await waitFor(() => expect(view.result.current.needsUpgrade).toBe(true));
  expect(view.result.current.session).toBeNull();
  expect(view.result.current.saleSession).toBeUndefined();
  view.unmount();
  await seed();
  const mixed = render();
  await waitFor(() => expect(mixed.result.current.needsUpgrade).toBe(true));
  expect(mixed.result.current.session).toBeNull();
  expect(mixed.result.current.saleSession).toBeUndefined();
});

it('opening a session on a register that needs upgrade refuses with RegisterNeedsUpgradeError and writes nothing', async () => {
  const session = await db.register_sessions.insert({
    id: 'unknown-status', register_id: 'register', status: 'abandoned-by-till' as unknown as RegisterSession['status'],
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  const { result } = render();
  await act(async () => {
    await expect(result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }))
      .rejects.toBeInstanceOf(RegisterNeedsUpgradeError);
  });
  const rows = await readFresh(db.register_sessions, { selector: { register_id: 'register' } });
  expect(rows.map((row) => row.id)).toEqual([session.id]);
});

it('a conflict session is current but takes no sale', async () => {
  const session = await db.register_sessions.insert({
    id: 'conflict-session', register_id: 'register', status: 'conflict',
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  const { result } = render();
  await waitFor(() => expect(result.current.session?.id).toBe(session.id));
  expect(result.current.needsUpgrade).toBe(false);
  expect(result.current.saleSession).toBeUndefined();
  await expect(result.current.requireOpen()).rejects.toBeInstanceOf(RegisterSessionRequiredError);
});

it('opening while the register has a conflict session refuses with RegisterSessionConflictError and writes nothing', async () => {
  const session = await db.register_sessions.insert({
    id: 'conflict-session', register_id: 'register', status: 'conflict',
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  const { result } = render();
  await act(async () => {
    await expect(result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }))
      .rejects.toBeInstanceOf(RegisterSessionConflictError);
  });
  const rows = await readFresh(db.register_sessions, { selector: { register_id: 'register' } });
  expect(rows.map((row) => row.id)).toEqual([session.id]);
});

it('superseded and abandoned sessions are neither current nor sellable and do not block opening', async () => {
  await db.register_sessions.insert({
    id: 'superseded-session', register_id: 'register', status: 'superseded',
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  await db.register_sessions.insert({
    id: 'abandoned-session', register_id: 'register', status: 'abandoned',
    opened_at_gmt: '2026-09-16T09:00:00.000Z', counted_float_minor: 10000,
  });
  const { result } = render();
  const initial = result.current;
  await waitFor(() => expect(result.current).not.toBe(initial));
  expect(result.current.session).toBeNull();
  expect(result.current.saleSession).toBeUndefined();
  let id = '';
  await act(async () => {
    id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id;
  });
  await waitFor(() => expect(result.current.session?.id).toBe(id));
  expect(result.current.session?.status).toBe('open');
  expect(result.current.saleSession).toBeDefined();
});

it('an open session is current over a conflict row', async () => {
  await db.register_sessions.insert({
    id: 'a-conflict-session', register_id: 'register', status: 'conflict',
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  const session = await db.register_sessions.insert({
    id: 'open-session', register_id: 'register', status: 'open',
    opened_at_gmt: '2026-09-16T09:00:00.000Z', counted_float_minor: 10000,
  });
  const { result } = render();
  await waitFor(() => expect(result.current.session?.id).toBe(session.id));
});

describe('register commands', () => {
  const ledger = async () => (await readFresh(db.register_commands, { selector: {} })).sort((a, b) => a.seq - b.seq);
  const keys = async () => (await ledger()).map((row) => row.key);
  const commandsOn = () => ({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 2 } });
  const inConflict = async (on: Partial<UseRegisterSessionOptions> = commandsOn()) => {
    const view = render(on);
    let id = '';
    await act(async () => { id = (await view.result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${id}`]));
    const open = await db.register_commands.findOne(`session.open:${id}`).exec(true);
    await act(async () => {
      await open.incrementalPatch({ syncStatus: 'rejected', error: { code: 'register_session_already_open', message: 'Already open',
        data: { sessionId: 'other', deviceName: 'Front till' } } });
    });
    await waitFor(() => expect(view.result.current.session?.status).toBe('conflict'));
    return { ...view, id, open };
  };

  it('a second open while in conflict is refused (the stuck-till case)', async () => {
    const { result, id } = await inConflict();
    await act(async () => {
      await expect(result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }))
        .rejects.toBeInstanceOf(RegisterSessionConflictError);
    });
    expect((await readFresh(db.register_sessions, { selector: {} })).map((row) => row.id)).toStrictEqual([id]);
  });

  it("conflict shows the refusal's data, then takingOver after Take over", async () => {
    const { result, open } = await inConflict();
    await waitFor(() => expect(result.current.conflict).toMatchObject({ sessionId: 'other', deviceName: 'Front till', takingOver: false }));
    await act(() => result.current.actions.takeOver());
    await waitFor(() => expect(result.current.conflict).toStrictEqual({ sessionId: 'other', takingOver: true, canTakeOver: true }));
    const before = await ledger();
    await act(async () => {
      await expect(result.current.actions.chooseAnotherRegister()).rejects.toMatchObject({
        name: 'RegisterTakeOverError', code: 'REGISTER_TAKEOVER_PENDING', message: 'Taking over this register is still waiting for the store.',
      });
    });
    expect(await ledger()).toStrictEqual(before);
    await act(async () => {
      await open.incrementalPatch({ syncStatus: 'rejected', error: { code: 'register_session_already_open', message: 'Already open',
        data: { sessionId: 'other-2', deviceName: 'Back till', openedAt: '2026-10-06T08:00:00.000Z', openedBy: '8' } } });
    });
    await waitFor(() => expect(result.current.conflict).toStrictEqual({ sessionId: 'other-2', deviceName: 'Back till',
      openedAt: '2026-10-06T08:00:00.000Z', openedBy: '8', takingOver: false, canTakeOver: true }));
    expect(result.current.session?.status).toBe('conflict');
  });

  it('Choose another register, then open on another register', async () => {
    const { result } = await inConflict();
    await act(() => result.current.actions.chooseAnotherRegister());
    await waitFor(() => expect(result.current.session).toBeNull());
    expect(result.current.conflict).toBeUndefined();
    const before = await readFresh(db.register_sessions, { selector: { register_id: 'register' } });
    const commands = await ledger();
    expect(before[0].status).toBe('abandoned');
    const second = render({ ...commandsOn(), registerId: 'register-2' });
    await act(async () => {
      await expect(second.result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }))
        .resolves.toMatchObject({ status: 'open', register_id: 'register-2' });
    });
    await waitFor(() => expect(second.result.current.session?.status).toBe('open'));
    expect(await readFresh(db.register_sessions, { selector: { register_id: 'register' } })).toStrictEqual(before);
    expect((await ledger()).filter((row) => row.registerId === 'register')).toStrictEqual(commands);
  });

  it('Choose another register, then reopen the same register', async () => {
    const { result, id } = await inConflict();
    await act(() => result.current.actions.chooseAnotherRegister());
    await waitFor(() => expect(result.current.session).toBeNull());
    const [refused] = await ledger();
    let next = '';
    await act(async () => { next = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    expect(next).not.toBe(id);
    await waitFor(() => expect(result.current.session).toMatchObject({ id: next, status: 'open' }));
    expect(result.current.saleSession?.id).toBe(next);
    await expect(result.current.requireOpen()).resolves.toBe(next);
    await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${id}`, `session.open:${next}`]));
    const rows = await ledger();
    expect(rows[0]).toStrictEqual(refused);
    expect(rows[1]).toMatchObject({ syncStatus: 'pending', payload: { sessionId: next } });
    expect(rows[1].seq).toBeGreaterThan(refused.seq);
    expect(rows[1].commandId).not.toBe(refused.commandId);
  });

  it('restart in conflict', async () => {
    const first = await inConflict();
    first.unmount();
    const { result } = render(commandsOn());
    await waitFor(() => expect(result.current.session).toMatchObject({ id: first.id, status: 'conflict' }));
    await waitFor(() => expect(result.current.conflict).toMatchObject({ sessionId: 'other', deviceName: 'Front till', takingOver: false }));
  });

  it('restart in abandoned', async () => {
    const first = await inConflict();
    await act(() => first.result.current.actions.chooseAnotherRegister());
    await waitFor(() => expect(first.result.current.session).toBeNull());
    first.unmount();
    const { result } = render(commandsOn());
    await act(async () => {
      await reconcileRegisterCommands({ commands: db.register_commands, sessions: db.register_sessions,
        movements: db.cash_movements, closures: db.closures, host: db.register_sessions, storeKey: 'store', registerId: 'register' });
    });
    expect(result.current.session).toBeNull();
    expect(result.current.conflict).toBeUndefined();
    expect((await readFresh(db.register_sessions, { selector: { id: first.id } }))[0].status).toBe('abandoned');
    await act(async () => {
      await expect(result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).resolves.toMatchObject({ status: 'open' });
    });
    await waitFor(() => expect(result.current.session?.status).toBe('open'));
    expect((await readFresh(db.register_sessions, { selector: { id: first.id } }))[0].status).toBe('abandoned');
  });

  it('take over on a register v1 store refuses with REGISTER_TAKEOVER_UNSUPPORTED', async () => {
    await db.register_sessions.insert({ id: 'v1-conflict', register_id: 'register', status: 'conflict',
      opened_at_gmt: '2026-10-06T08:00:00.000Z', counted_float_minor: 10000 });
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 1 } });
    await waitFor(() => expect(result.current.session?.status).toBe('conflict'));
    await waitFor(async () => expect(await keys()).toStrictEqual(['session.open:v1-conflict']));
    const before = await ledger();
    await act(async () => {
      await expect(result.current.actions.takeOver()).rejects.toBeInstanceOf(RegisterTakeOverError);
      await expect(result.current.actions.takeOver()).rejects.toMatchObject({ code: 'REGISTER_TAKEOVER_UNSUPPORTED',
        message: 'This store cannot take over a register. Choose another register.' });
    });
    expect(await ledger()).toStrictEqual(before);
  });

  describe('a store that cannot take over a register', () => {
    const float = { expectedFloatMinor: 10000, countedFloatMinor: 10000 };
    const on = (capabilities: Partial<NonNullable<UseRegisterSessionOptions['capabilities']>>) =>
      ({ commands: db.register_commands, capabilities: { orderCreate: 1, ...capabilities } });
    const noTakeOver = () => on({ register: 5, registerTakeOver: false });
    const sessionRows = () => readFresh(db.register_sessions, { selector: {} });
    const withTakeOver = 'This register is open on another till. Take it over or choose another register.';
    const withoutTakeOver = 'This register is open on another till. Choose another register.';
    const expectRefusedOpen = async (result: Awaited<ReturnType<typeof inConflict>>['result'], message: string) => {
      const before = [await sessionRows(), await ledger()];
      await act(async () => {
        const error: unknown = await result.current.actions.openSession(float).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(RegisterSessionConflictError);
        expect(error).toMatchObject({ name: 'RegisterSessionConflictError', code: 'REGISTER_SESSION_CONFLICT', message });
      });
      expect([await sessionRows(), await ledger()]).toStrictEqual(before);
    };

    it('N3, N4, N5: conflict says it cannot, takeOver() refuses and writes nothing, openSession() does not offer it', async () => {
      const { result } = await inConflict(noTakeOver());
      await waitFor(() => expect(result.current.conflict).toStrictEqual({ sessionId: 'other', deviceName: 'Front till',
        openedAt: undefined, openedBy: undefined, takingOver: false, canTakeOver: false }));
      const before = [await sessionRows(), await ledger()];
      await act(async () => {
        await expect(result.current.actions.takeOver()).rejects.toMatchObject({ name: 'RegisterTakeOverError', code: 'REGISTER_TAKEOVER_UNSUPPORTED' });
      });
      expect([await sessionRows(), await ledger()]).toStrictEqual(before);
      await expectRefusedOpen(result, withoutTakeOver);
    });

    it('N6: chooseAnotherRegister() abandons the session, and a new opening works', async () => {
      const { result, id } = await inConflict(noTakeOver());
      await act(() => result.current.actions.chooseAnotherRegister());
      await waitFor(() => expect(result.current.session).toBeNull());
      expect((await sessionRows()).map((row) => [row.id, row.status])).toStrictEqual([[id, 'abandoned']]);
      await act(async () => { await expect(result.current.actions.openSession(float)).resolves.toMatchObject({ status: 'open' }); });
      await waitFor(() => expect(result.current.session?.status).toBe('open'));
    });

    it('N7, N9: register 5 without registerTakeOver can take over, and sends the opening again with supersedes', async () => {
      const { result, id } = await inConflict(on({ register: 5 }));
      await waitFor(() => expect(result.current.conflict).toMatchObject({ takingOver: false, canTakeOver: true }));
      await expectRefusedOpen(result, withTakeOver);
      await act(() => result.current.actions.takeOver());
      expect(await ledger()).toMatchObject([{ key: `session.open:${id}`, syncStatus: 'pending', payload: { supersedes: 'other' } }]);
    });

    it('N9: register 2 keeps the sentence with Take over', async () => {
      const { result } = await inConflict();
      await expectRefusedOpen(result, withTakeOver);
    });

    it('N8: register 1 cannot take over, and openSession() does not offer it', async () => {
      const { result } = await inConflict(on({ register: 1 }));
      await waitFor(() => expect(result.current.conflict).toMatchObject({ sessionId: 'other', takingOver: false, canTakeOver: false }));
      await expectRefusedOpen(result, withoutTakeOver);
    });

    it('N10: a take-over already on its way shows takingOver without canTakeOver, and its refusal clears takingOver', async () => {
      const older = await inConflict(on({ register: 5 }));
      await act(() => older.result.current.actions.takeOver());
      older.unmount();
      const { result } = render(noTakeOver());
      await waitFor(() => expect(result.current.conflict).toStrictEqual({ sessionId: 'other', takingOver: true, canTakeOver: false }));
      await act(async () => {
        await (await db.register_commands.findOne(`session.open:${older.id}`).exec(true)).incrementalPatch({ syncStatus: 'rejected',
          error: { code: 'register_session_already_open', message: 'Already open', data: { sessionId: 'other' } } });
      });
      await waitFor(() => expect(result.current.conflict).toMatchObject({ sessionId: 'other', takingOver: false, canTakeOver: false }));
    });
  });

  it('a refused open seen while mounted makes the session conflict: current, not sellable', async () => {
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 2 } });
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${id}`]));
    await act(async () => {
      await (await db.register_commands.findOne(`session.open:${id}`).exec(true)).incrementalPatch({
        syncStatus: 'rejected', error: { code: 'register_session_already_open', message: 'Already open', data: { sessionId: 'other' } },
      });
    });
    await waitFor(() => expect(result.current.session?.status).toBe('conflict'));
    expect(result.current.session?.id).toBe(id);
    expect(result.current.saleSession).toBeUndefined();
  });

  it("a fresh till numbers its first closure after the store's counters, keeps it, and a later result raises only what is behind (#651)", async () => {
    const { result } = render(commandsOn());
    const bucket = async () => (await readRegister(db.register_sessions))?.stores.store?.registers?.register;
    const counters = { counters: { lastClosureNumber: 41, perpetualSalesTotalMinor: 500000, perpetualRefundsTotalMinor: 2000 } };
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${id}`]));
    await act(async () => {
      await (await db.register_commands.findOne(`session.open:${id}`).exec(true)).incrementalPatch({ syncStatus: 'applied', result: counters });
    });
    await waitFor(async () => expect((await bucket())?.last_closure_number).toBe(41));
    let closure: Awaited<ReturnType<typeof result.current.actions.closeSession>> | undefined;
    await act(async () => { closure = await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
    expect(closure).toMatchObject({ number: 42, perpetual_sales_total_minor: 500000, perpetual_refunds_total_minor: 2000 });
    await waitFor(async () => expect(await keys()).toContain(`closure.submit:${id}`));
    await act(async () => {
      // Behind on the number, ahead on sales: only sales rise, and the reserved closure keeps its number and totals.
      await (await db.register_commands.findOne(`closure.submit:${id}`).exec(true)).incrementalPatch({ syncStatus: 'applied',
        result: { counters: { ...counters.counters, perpetualSalesTotalMinor: 600000 } } });
      await adoptRegisterResults({ commands: db.register_commands, sessions: db.register_sessions, registerId: 'register',
        host: db.register_sessions, storeKey: 'store' });
    });
    expect(await bucket()).toMatchObject({ last_closure_number: 42, perpetual_sales_total_minor: 600000, perpetual_refunds_total_minor: 2000,
      closure_reservation: { applied: true, row: { id, number: 42, perpetual_sales_total_minor: 500000 } } });
  });

  it('a closure the store refuses for its number is renumbered from the refusal and requeued, and the till shows the new number (#655)', async () => {
    const { result } = render(commandsOn());
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
    await waitFor(async () => expect(await keys()).toContain(`closure.submit:${id}`));
    const row = () => db.register_commands.findOne(`closure.submit:${id}`).exec(true);
    const refused = (await row()).toJSON();
    expect(refused.payload).toMatchObject({ number: 1 });
    await act(async () => {
      await (await row()).incrementalPatch({ syncStatus: 'rejected', error: { code: 'register_closure_number_invalid', message: 'Number',
        data: { counters: { lastClosureNumber: 41, perpetualSalesTotalMinor: 500000, perpetualRefundsTotalMinor: 2000 } } } });
    });
    await waitFor(async () => expect((await row()).toJSON()).toMatchObject({ syncStatus: 'pending',
      payload: { number: 42, perpetualSalesTotalMinor: 500000, perpetualRefundsTotalMinor: 2000 } }));
    expect((await row()).commandId).not.toBe(refused.commandId);
    await waitFor(() => expect(result.current.lastClosure).toMatchObject({ id, number: 42, number_retried: true }));
  });

  it('CNS20 the last closing: waiting, then refused with its opening, then nothing to say once the store has it (#3570)', async () => {
    const { result } = render(commandsOn());
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    expect(result.current.lastClosureSending).toBeUndefined();
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
    await waitFor(async () => expect(await keys()).toContain(`closure.submit:${id}`));
    await waitFor(() => expect(result.current.lastClosureSending).toBe('waiting'));
    const patch = async (key: string, change: Record<string, unknown>) => act(async () => {
      await (await db.register_commands.findOne(key).exec(true)).incrementalPatch(change);
    });
    await patch(`session.open:${id}`, { syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'createdAt' } });
    await waitFor(() => expect(result.current.lastClosureSending).toBe('refused'));
    await patch(`session.open:${id}`, { syncStatus: 'applied' });
    await waitFor(() => expect(result.current.lastClosureSending).toBe('waiting'));
    await patch(`closure.submit:${id}`, { syncStatus: 'applied' });
    await waitFor(() => expect(result.current.lastClosureSending).toBeUndefined());
  });

  it('CNS21 a refused cash movement holds the closing back too', async () => {
    const { result } = render(commandsOn());
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    await act(async () => { await result.current.actions.recordMovement({ type: 'paid_in', amountMinor: 500, reason: 'Change' }); });
    await waitFor(async () => expect((await ledger()).map((row) => row.type)).toContain('register.movement.record'));
    const paidIn = (await ledger()).find((row) => row.type === 'register.movement.record')!;
    await act(async () => {
      await (await db.register_commands.findOne(paidIn.key).exec(true)).incrementalPatch({ syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'No' } });
    });
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10500 } }); });
    await waitFor(async () => expect(await keys()).toContain(`closure.submit:${id}`));
    await waitFor(() => expect(result.current.lastClosureSending).toBe('refused'));
  });

  it('CNS22 a store that does not take register commands: nothing to say', async () => {
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1 } });
    await act(async () => { await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }); });
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
    await waitFor(() => expect(result.current.lastClosure).not.toBeNull());
    expect(result.current.lastClosureSending).toBeUndefined();
  });

  it('a restart over a refused open derives conflict from the stored rows', async () => {
    const s = await db.register_sessions.insert({ id: 'restart', register_id: 'register', status: 'open',
      opened_at_gmt: '2026-09-28T08:00:00.000Z', counted_float_minor: 10000 });
    await reconcileRegisterCommands({ commands: db.register_commands, sessions: db.register_sessions,
      movements: db.cash_movements, closures: db.closures, host: db.register_sessions, storeKey: 'store', registerId: 'register' });
    await (await db.register_commands.findOne(`session.open:${s.id}`).exec(true)).incrementalPatch({
      syncStatus: 'rejected', error: { code: 'register_session_already_open', message: 'Already open' },
    });
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 2 } });
    await waitFor(() => expect(result.current.session?.status).toBe('conflict'));
  });

  it('with register commands disabled, adoption never runs', async () => {
    const s = await seed();
    await reconcileRegisterCommands({ commands: db.register_commands, sessions: db.register_sessions,
      movements: db.cash_movements, closures: db.closures, host: db.register_sessions, storeKey: 'store', registerId: 'register' });
    await (await db.register_commands.findOne(`session.open:${s.id}`).exec(true)).incrementalPatch({
      syncStatus: 'rejected', error: { code: 'register_session_already_open', message: 'Already open' },
    });
    const read = vi.spyOn(db.register_commands.storageInstance, 'query');
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1 } });
    await waitFor(() => expect(result.current.session?.status).toBe('open'));
    expect(read).not.toHaveBeenCalled();
    expect((await readFresh(db.register_sessions, { selector: { id: s.id } }))[0].status).toBe('open');
  });

  it("a register v2 store records a version 2 open carrying the app's device name", async () => {
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 2 }, deviceName: 'Front till' });
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${id}`]));
    expect((await ledger())[0]).toMatchObject({ key: `session.open:${id}`, version: 2, payload: { deviceName: 'Front till' } });
  });

  it("a register v1 store records a version 1 open without the app's device name", async () => {
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 1 }, deviceName: 'Front till' });
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${id}`]));
    const [row] = await ledger();
    expect(row.version).toBe(1);
    expect(row.payload).not.toHaveProperty('deviceName');
  });

  it.each([undefined, { orderCreate: 3 }, { orderCreate: 3, register: 0 }])(
    'records no register command without the register capability', async (capabilities) => {
      const read = vi.spyOn(db.register_commands.storageInstance, 'findDocumentsById');
      const insert = vi.spyOn(db.register_commands, 'insert');
      const { result } = render({ commands: db.register_commands, capabilities });
      await act(() => result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }));
      await waitFor(() => expect(result.current.session?.status).toBe('open'));
      await act(() => result.current.actions.recordMovement({ type: 'paid_out', amountMinor: 700, reason: 'Milk' }));
      await act(() => result.current.actions.closeSession({ counted: { cash: 9300 } }));
      expect(read).not.toHaveBeenCalled();
      expect(insert).not.toHaveBeenCalled();
      expect(await ledger()).toStrictEqual([]);
    },
  );

  it('records every register fact as a command when the server has the register capability', async () => {
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 1 } });
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 })).id; });
    const expected = [`session.open:${id}`];
    await waitFor(async () => expect(await keys()).toStrictEqual(expected));
    await waitFor(() => expect(result.current.session?.id).toBe(id));
    let movementId = '';
    await act(async () => {
      movementId = (await result.current.actions.recordMovement({ type: 'paid_out', amountMinor: 700, reason: 'Milk' })).id;
    });
    expected.push(`movement.record:${movementId}`);
    await waitFor(async () => expect(await keys()).toStrictEqual(expected));
    await act(async () => { expected.push(`movement.void:${(await result.current.actions.voidMovement(movementId)).id}`); });
    await waitFor(async () => expect(await keys()).toStrictEqual(expected));
    await act(async () => {
      const row = await result.current.actions.startCounting();
      expected.push(`session.transition:${id}:counting:${row.status_at}`);
    });
    await waitFor(async () => expect(await keys()).toStrictEqual(expected));
    await waitFor(() => expect(result.current.session?.status).toBe('counting'));
    await act(() => result.current.actions.closeSession({ counted: { cash: 9500 }, approvedBy: 'manager' }));
    const [closed] = await db.register_sessions.storageInstance.findDocumentsById([id], false);
    expected.push(`session.transition:${id}:closed:${closed.status_at}`, `closure.submit:${id}`);
    await waitFor(async () => expect(await keys()).toStrictEqual(expected));
    const rows = await ledger();
    expect(rows.at(-2)?.payload).toStrictEqual({ sessionId: id, status: 'closed', at: closed.status_at,
      counted: { cash: 9500 }, closedBy: '7', approvedBy: 'manager' });
    expect(rows.at(-1)?.payload.approvedBy).toBe('manager');
  });

  it('a failing reconcile never fails the register action', async () => {
    vi.spyOn(db.register_commands, 'insert').mockRejectedValue(new Error('command disk failure'));
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 1 } });
    await act(async () => {
      await expect(result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }))
        .resolves.toMatchObject({ status: 'open', counted_float_minor: 10000, opening_variance_minor: 0 });
    });
    await waitFor(() => expect(commandLogs).toContainEqual(expect.objectContaining({
      scope: 'register-commands', level: 'error', message: 'Register command reconcile failed',
      data: { context: { registerId: 'register', error: 'Error: command disk failure' } },
    })));
    expect(await ledger()).toStrictEqual([]);
    expect(await readFresh(db.register_sessions, { selector: { status: 'open' } })).toHaveLength(1);
  });

  it('a failing reconcile logs an RxDB error by its code, never its parameters', async () => {
    const error = newRxError('SNH', { document: { payload: { approval: 'proof-secret' } } });
    expect(String(error)).toContain('proof-secret');
    vi.spyOn(db.register_commands, 'insert').mockRejectedValue(error);
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 1 } });
    await act(async () => {
      await expect(result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }))
        .resolves.toMatchObject({ status: 'open', counted_float_minor: 10000, opening_variance_minor: 0 });
    });
    await waitFor(() => expect(commandLogs.find((entry) => entry.message === 'Register command reconcile failed')).toMatchObject({
      data: { context: { error: 'RxError (SNH)' } },
    }));
    expect(JSON.stringify(commandLogs)).not.toContain('proof-secret');
  });

  it('a stranded movement still gets its command', async () => {
    const s = await seed();
    const result = await settled({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 1 } });
    await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${s.id}`]));
    // The existing stranded-movement race: a real close between the insert and its re-read, with no Z yet.
    const insert = db.cash_movements.insert.bind(db.cash_movements);
    vi.spyOn(db.cash_movements, 'insert').mockImplementationOnce((async (doc: Parameters<typeof insert>[0]) => {
      const row = await insert(doc);
      await closeSession(db.register_sessions, s.id, { counted: { cash: 10000 }, closedBy: '7' });
      return row;
    }) as typeof insert);
    await act(async () => {
      await expect(result.current.actions.recordMovement({ type: 'paid_out', amountMinor: 700, reason: 'Milk' }))
        .rejects.toBeInstanceOf(RegisterMovementStrandedError);
    });
    const [m] = await readFresh(db.cash_movements, { selector: { session_id: s.id } });
    const [closed] = await db.register_sessions.storageInstance.findDocumentsById([s.id], false);
    await waitFor(async () => expect(await keys()).toStrictEqual([
      `session.open:${s.id}`, `movement.record:${m.id}`, `session.transition:${s.id}:closed:${closed.status_at}`,
    ]));
  });

  it('reconciles when the capability turns on or the commands collection becomes available', async () => {
    const s = await seed();
    const view = render({ commands: db.register_commands, capabilities: { orderCreate: 1 } });
    await waitFor(() => expect(view.result.current.session?.id).toBe(s.id));
    expect(await ledger()).toStrictEqual([]);
    view.rerender(options({ commands: null, capabilities: { orderCreate: 1, register: 1 } }));
    expect(await ledger()).toStrictEqual([]);
    view.rerender(options({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 1 } }));
    await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${s.id}`]));
  });

  it.each([true, false])('an old actions object follows the current gate (initially on: %s)', async (on) => {
    const s = await seed();
    const view = render({ commands: db.register_commands, capabilities: { orderCreate: 3, ...(on ? { register: 1 } : {}) } });
    await waitFor(() => expect(view.result.current.session?.id).toBe(s.id));
    if (on) await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${s.id}`]));
    const oldActions = view.result.current.actions;
    view.rerender(options({ commands: db.register_commands, capabilities: { orderCreate: 3, ...(on ? {} : { register: 1 }) } }));
    if (!on) await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${s.id}`]));
    const query = vi.spyOn(db.register_commands.storageInstance, 'query');
    const read = vi.spyOn(db.register_commands.storageInstance, 'findDocumentsById');
    const insert = vi.spyOn(db.register_commands, 'insert');
    let id = '';
    await act(async () => { id = (await oldActions.recordMovement({ type: 'paid_out', amountMinor: 700, reason: 'Milk' })).id; });
    if (on) {
      expect(query).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
      expect(insert).not.toHaveBeenCalled();
      expect(await keys()).toStrictEqual([`session.open:${s.id}`]);
    } else {
      await waitFor(async () => expect(await keys()).toStrictEqual([`session.open:${s.id}`, `movement.record:${id}`]));
    }
  });

  it('startCounting hands its row to the reconcile', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-28T08:00:00.000Z'));
    const s = await seed();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const find = db.register_commands.storageInstance.findDocumentsById.bind(db.register_commands.storageInstance);
    // Hold the initial run after it read the open session; both actions queue behind it.
    const read = vi.spyOn(db.register_commands.storageInstance, 'findDocumentsById').mockImplementationOnce(async (ids, deleted) => {
      await held;
      return find(ids, deleted);
    });
    const { result } = render({ commands: db.register_commands, capabilities: { orderCreate: 3, register: 1 } });
    await waitFor(() => expect(result.current.session?.id).toBe(s.id));
    await waitFor(() => expect(read).toHaveBeenCalled());
    const expected = [`session.open:${s.id}`];
    try {
      await act(async () => {
        const counting = await result.current.actions.startCounting();
        expected.push(`session.transition:${s.id}:counting:${counting.status_at}`);
        vi.setSystemTime(Date.now() + 1000);
        const selling = await result.current.actions.backToSelling();
        expected.push(`session.transition:${s.id}:open:${selling.status_at}`);
      });
    } finally {
      release();
    }
    await waitFor(async () => expect(await keys()).toStrictEqual(expected));
    expect((await ledger()).map((row) => row.payload.status)).toStrictEqual([undefined, 'counting', 'open']);
  });
});
function movement(sessionId: string, type: 'paid_in' | 'paid_out' | 'no_sale', amountMinor: number, reason = 'Float top-up') {
  return recordMovement(db.register_sessions, db.cash_movements, db.closures, { sessionId, type, amountMinor, reason, actor: '7' });
}
/** A hand-built pending sale, stamped with `sessionId` when given: only what the hook and a closure read. */
function sale(id: string, sessionId: string | undefined, payments: Omit<PosOrderPayment, 'id'>[], extra: Partial<PosOrder> = {}) {
  const total = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  return db.pos_orders.insert({
    id, commandId: `command-${id}`, createdAt: '2026-09-16T10:00:00.000Z', updatedAt: '2026-09-16T10:00:00.000Z',
    currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: total, discountMinor: 0, taxMinor: 0,
    totalMinor: total, customer: null, syncStatus: 'pending', ...(sessionId ? { sessionId } : {}), cashierRef: '7',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    payments: payments.map((payment, i) => ({ ...payment, id: `${id}-payment-${i}` })), ...extra,
  });
}
/** Closes a session and writes its closure straight through the store, as an earlier day's close. */
async function closeFully(id: string) {
  const closed = await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
  return writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
    otherTenders: {}, movements: [], orders: await db.pos_orders.find().exec(), softwareVersion: '1.0.0',
  });
}
const reservation = async () => (await readRegister(db.register_sessions))?.stores.store?.registers?.register?.closure_reservation;
const openInput = { expectedFloatMinor: null, countedFloatMinor: 10000 };
const attempt = expect.stringMatching(/^[0-9a-f]{32}$/);
const logged = (message: string, context: Record<string, unknown>) =>
  expect(logs).toContainEqual(expect.objectContaining({
    message, data: expect.objectContaining({ actor, context: expect.objectContaining(context) }),
  }));

it('a sale with an uncertain capture is a card payment to check', async () => {
  const session = await seed();
  await sale('card', session.id, [{ method: 'external', amountMinor: 700 }], { syncStatus: 'applied', warnings: [
    { code: 'payment_capture_uncertain', clientPaymentId: 'card-payment-0', paymentIntentId: 'pi_2' },
  ] });
  const result = await settled();
  await waitFor(() => expect(result.current.terms?.cardsToCheck).toEqual({ amountMinor: 700, count: 1 }));
  expect(result.current.terms?.expected).toEqual({ cash: 10000 });
  expect(result.current.expected).toEqual({ cash: 10000 });
});

it('G5: a cash leg paid back to zero is not a cash sale; only the external remainder is owed', async () => {
  const { id } = await seed();
  await sale('net', id, [
    { method: 'cash', amountMinor: 0, paidBackMinor: 200, paidBackKind: 'cash_returned' },
    { method: 'external', amountMinor: 700, paidBackMinor: 100, paidBackKind: 'terminal_refund_owed' },
  ]);
  const result = await settled();
  await waitFor(() => expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 1, amountMinor: 100 }));
  expect(result.current.terms?.cashSales).toEqual({ count: 0, amountMinor: 0 });
  expect(result.current.terms?.otherTenders).toEqual({ external: { count: 1, amountMinor: 700 } });
  expect(result.current.terms?.sessionSalesMinor).toBe(700);
  expect(result.current.expected).toEqual({ cash: 10000, external: 700 });
});

it('G8: a refused pay-back leaves the original server leg counted, with nothing owed', async () => {
  const { id } = await seed();
  await sale('original', id, [{ method: 'external', amountMinor: 1000, captureMode: 'server', paymentIntentId: 'pi_1' }],
    { syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
  const result = await settled();
  await waitFor(() => expect(result.current.terms?.otherTenders).toEqual({ external: { count: 1, amountMinor: 1000 } }));
  expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 0, amountMinor: 0 });
  expect((await closeFully(id)).breakdowns).not.toHaveProperty('terminal_refunds_owed');
});

it('G44: live terms keep a rejected successor’s refund owed until another successor is stored', async () => {
  const { id } = await seed();
  await sale('refused', id, [{ method: 'external', amountMinor: 700, paidBackMinor: 300, paidBackKind: 'terminal_refund_owed' }],
    { saleId: 'original', syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
  const result = await settled();
  await waitFor(() => expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 1, amountMinor: 300 }));
  await sale('successor', id, [{ method: 'external', amountMinor: 700 }], { saleId: 'refused' });
  await waitFor(() => expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 0, amountMinor: 0 }));
});

it('GC: live and frozen figures keep cards to check separate from each leg owed', async () => {
  const { id } = await seed();
  await sale('owed', id, [
    { method: 'external', amountMinor: 700, paidBackMinor: 300, paidBackKind: 'terminal_refund_owed' },
    { method: 'external', amountMinor: 0, paidBackMinor: 150, paidBackKind: 'terminal_refund_owed' },
  ]);
  await sale('card', id, [{ method: 'external', amountMinor: 600 }], { syncStatus: 'applied', warnings: [
    { code: 'payment_capture_uncertain', clientPaymentId: 'card-payment-0', paymentIntentId: 'pi_2' },
  ] });
  const result = await settled();
  await waitFor(() => expect(result.current.terms?.cardsToCheck).toEqual({ count: 1, amountMinor: 600 }));
  expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 2, amountMinor: 450 });
  expect(result.current.expected).toEqual({ cash: 10000, external: 700 });
  const { breakdowns } = await closeFully(id);
  expect(breakdowns.cards_to_check).toEqual({ count: 1, amount_minor: 600 });
  expect(breakdowns.terminal_refunds_owed).toEqual({ count: 2, amount_minor: 450 });
});

it('derives expected locally while a movement is still on its way to the server', async () => {
  const session = await seed();
  await movement(session.id, 'paid_in', 2000);
  const result = await settled();
  await waitFor(() => expect(result.current.expected.cash).toBe(12000));
});

it.each([false, true])('counts reopened cash once in expected, salesCount and close (successor: %s)', async (replaced) => {
  const session = await seed();
  const { order_drafts } = await db.addCollections({ order_drafts: { schema: orderDraftSchema } });
  await sale('applied', session.id, [{ method: 'cash', amountMinor: 100 }], { syncStatus: 'applied' });
  await sale('rejected', session.id, [{ method: 'cash', amountMinor: 200 }], { syncStatus: 'rejected' });
  await sale('reopened', session.id, [{ method: 'cash', amountMinor: 400 }], {
    syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'Refused' },
  });
  await reopenRefusedOrder('reopened', { orders: db.pos_orders, drafts: order_drafts, sessions: db.register_sessions,
    taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  if (replaced) await sale('successor', session.id, [{ method: 'cash', amountMinor: 400 }], { saleId: 'reopened' });
  const result = await settled({ varianceThreshold: 0 });
  await waitFor(() => expect(result.current.expected.cash).toBe(10700));
  expect(result.current.salesCount).toBe(3);
  await act(() => result.current.actions.startCounting());
  await waitFor(() => expect(result.current.session?.status).toBe('counting'));
  await act(async () => {
    const closure = await result.current.actions.closeSession({ counted: { cash: 10700 } });
    expect(closure.expected).toEqual({ cash: 10700 });
    expect(closure.breakdowns.approved_by).toBeNull();
  });
  expect((await db.register_sessions.findOne(session.id).exec())!.status).toBe('closed');
  expect(await order_drafts.count().exec()).toBe(1);
});

it('ZS1: excludes warned and settled-away sales from the live count but keeps the warned cash and card to check', async () => {
  const session = await seed();
  await sale('plain', session.id, [{ method: 'cash', amountMinor: 100 }], { syncStatus: 'applied' });
  await sale('warned', session.id, [{ method: 'cash', amountMinor: 200 }, { method: 'external', amountMinor: 300 }], {
    syncStatus: 'applied', warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: 'warned-payment-1', paymentIntentId: 'pi_1' }],
  });
  await sale('cancelled', session.id, [{ method: 'cash', amountMinor: 400 }], { syncStatus: 'applied',
    storeSettlement: { kind: 'cancel', state: 'done', attemptId: 'a', at: '2026-09-16T10:00:00.000Z' } });
  const result = await settled();
  await waitFor(() => expect(result.current.expected.cash).toBe(10300));
  expect(result.current.salesCount).toBe(1);
  expect(result.current.terms?.cardsToCheck).toEqual({ amountMinor: 300, count: 1 });
});

it.each([
  { tc: 'TC12', origin: 'closed-s', amountMinor: 700 }, { tc: 'TC13', origin: 'open', amountMinor: 300 },
])('$tc counts an uncertain leg from $origin once, live and on the Z', async ({ origin, amountMinor }) => {
  const session = await seed();
  const result = await settled();
  await act(async () => { await sale('warned', origin === 'open' ? session.id : origin, [{ method: 'external', amountMinor }], {
    syncStatus: 'applied', toCheckSessionId: session.id,
    warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: 'warned-payment-0', paymentIntentId: 'pi_1' }],
  }); });
  await waitFor(() => expect(result.current.terms?.cardsToCheck).toEqual({ amountMinor, count: 1 }));
  expect(result.current.expected).toEqual({ cash: 10000 });
  expect(result.current.salesCount).toBe(0);
  await act(() => result.current.actions.startCounting());
  await waitFor(() => expect(result.current.session?.status).toBe('counting'));
  await act(async () => {
    const closure = await result.current.actions.closeSession({ counted: { cash: 10000 } });
    expect(closure.breakdowns.cards_to_check).toEqual({ count: 1, amount_minor: amountMinor, ...(origin === 'open' ? {} : {
      carried: [{ order_id: 'warned', payment_id: 'warned-payment-0', session_id: origin, amount_minor: amountMinor }],
    }) });
    expect(closure.period_sales_total_minor).toBe(0);
  });
});

describe('refunds (ADR-080 amendment 1)', () => {
  function refund(id: string, sessionId: string, status: PosRefund['status'], result?: PosRefund['result']) {
    const createdAt = '2026-10-07T10:00:00.000Z';
    const envelope: PosRefund['envelope'] = {
      id: '019d0e2e-0000-7000-8000-000000000001', type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
      payload: { clientRefundId: id, orderId: 'order', sessionId, registerId: 'register', createdAt,
        lines: [], shippingMinor: 1000, adjustmentMinor: 0, totalMinor: 1000, destination: 'cash', reason: 'Return' },
    };
    const row: PosRefund = { id, commandId: envelope.id, orderId: 'order', sessionId, registerId: 'register',
      envelope, status, ...(result ? { result } : {}), createdAt, updatedAt: createdAt };
    return db.pos_refunds.insert(row);
  }
  const cashRefund = { byMethod: { cash: 1000 }, totalMinor: 1000, refunds: [] };

  const partial = { byMethod: { card: 600 }, totalMinor: 600,
    refunds: [{ id: 'refund-A', paymentId: 'A', totalMinor: 600, state: 'applied' }],
    owed: [{ paymentId: 'B', methodId: 'card', totalMinor: 400 }] };

  it('shows the returned card amount and the owed part separately in live terms', async () => {
    const session = await seed();
    await refund('partial', session.id, 'applied', partial);
    const result = await settled({ refunds: db.pos_refunds });
    await waitFor(() => expect(result.current.terms?.otherTenders.card.amountMinor).toBe(-600));
    expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 1, amountMinor: 400 });
  });

  it.each([true, false])('counts both parts only in the live paying session (late payment here: %s)', async (here) => {
    const session = await seed();
    const row = await refund('late', here ? 'earlier' : session.id, 'pending');
    await row.incrementalPatch({ status: 'applied', result: partial, appliedSessionId: here ? session.id : 'later' });
    const result = await settled({ refunds: db.pos_refunds });
    await waitFor(() => expect(result.current.terms?.otherTenders).toEqual(here ? { card: { count: 1, amountMinor: -600 } } : {}));
    expect(result.current.terms?.terminalRefundsOwed).toEqual(here ? { count: 1, amountMinor: 400 } : { count: 0, amountMinor: 0 });
  });

  it('leaves the returned and owed parts of an admin-rejected sale out of the live view', async () => {
    const session = await seed();
    await sale('order', session.id, [{ method: 'external', amountMinor: 1000 }], { syncStatus: 'rejected',
      error: { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } });
    await sale('kept', session.id, [{ method: 'cash', amountMinor: 5000 }]);
    await refund('partial', session.id, 'applied', partial);
    const result = await settled({ refunds: db.pos_refunds });
    await waitFor(() => expect(result.current.expected).toEqual({ cash: 15000 }));
    expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 0, amountMinor: 0 });
  });

  it('combines the owed refund with a terminal amount owed on the same sale', async () => {
    const session = await seed();
    await sale('order', session.id, [{ method: 'external', amountMinor: 1150, paidBackMinor: 150, paidBackKind: 'terminal_refund_owed' }]);
    await refund('partial', session.id, 'applied', partial);
    const result = await settled({ refunds: db.pos_refunds });
    await waitFor(() => expect(result.current.terms?.terminalRefundsOwed).toEqual({ count: 2, amountMinor: 550 }));
    expect(result.current.expected.card).toBe(-600);
  });

  it('lowers live expected for applied refunds, including one inserted after render', async () => {
    const session = await seed();
    await sale('order', session.id, [{ method: 'cash', amountMinor: 5000 }]);
    await refund('first', session.id, 'applied', cashRefund);
    const result = await settled({ refunds: db.pos_refunds });
    await waitFor(() => expect(result.current.expected).toStrictEqual({ cash: 14000 }));
    await act(async () => { await refund('second', session.id, 'applied', cashRefund); });
    await waitFor(() => expect(result.current.expected).toStrictEqual({ cash: 13000 }));
  });

  it('ignores another session and pending refunds in live expected', async () => {
    const session = await seed();
    await sale('order', session.id, [{ method: 'cash', amountMinor: 5000 }]);
    await refund('other', 'other-session', 'applied', cashRefund);
    await refund('pending', session.id, 'pending', cashRefund);
    const result = await settled({ refunds: db.pos_refunds });
    await waitFor(() => expect(result.current.expected).toStrictEqual({ cash: 15000 }));
  });

  it.each([true, false])('the approval gate counts applied refunds (record present: %s)', async (present) => {
    const session = await seed();
    await sale('order', session.id, [{ method: 'cash', amountMinor: 5000 }]);
    const row = await refund('cash', session.id, 'applied', cashRefund);
    if (!present) await row.remove();
    const result = await settled({ refunds: db.pos_refunds, varianceThreshold: 500 });
    await act(async () => {
      const close = result.current.actions.closeSession({ counted: { cash: 14000 } });
      if (present) {
        const closure = await close;
        expect(closure.toJSON().variance).toStrictEqual({ cash: 0 });
        expect(session.getLatest().status).toBe('closed');
      } else {
        await expect(close).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
        expect(session.getLatest().status).toBe('open');
      }
    });
  });

  it('#1537: live expected and the approval gate count a late refund applied while this session is open', async () => {
    const session = await seed();
    await sale('order', session.id, [{ method: 'cash', amountMinor: 5000 }]);
    const result = await settled({ refunds: db.pos_refunds, varianceThreshold: 500 });
    await waitFor(() => expect(result.current.expected).toStrictEqual({ cash: 15000 }));
    // Made in an earlier session; its applied answer lands now and is stamped with this one.
    await act(async () => {
      const row = await refund('late', 'earlier-session', 'pending');
      await row.incrementalPatch({ status: 'applied', result: cashRefund, appliedSessionId: session.id });
    });
    await waitFor(() => expect(result.current.expected).toStrictEqual({ cash: 14000 }));
    await waitFor(() => expect(result.current.terms?.lateCashRefunds).toStrictEqual({ amountMinor: 1000, count: 1 }));
    await act(async () => {
      const closure = (await result.current.actions.closeSession({ counted: { cash: 14000 } })).toJSON();
      expect(closure.variance).toStrictEqual({ cash: 0 });
      expect(closure.till_expected).toStrictEqual({ cash: 14000 });
      expect(closure.period_refunds_total_minor).toBe(0);
      expect(closure.breakdowns.refund_ids).toStrictEqual([]);
      expect(closure.breakdowns.late_refunds).toMatchObject([{ refund_id: 'late', session_id: 'earlier-session', amount_minor: 1000 }]);
    });
    expect(session.getLatest().status).toBe('closed');
  });

  const adminRejection = { syncStatus: 'rejected', error: { code: 'platform_error', message: 'x', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } } as const;

  it('AR12: live expected, the approval gate and the close ignore the rejected sale and its own refund', async () => {
    const session = await seed();
    await sale('plain', session.id, [{ method: 'cash', amountMinor: 5000 }]);
    await sale('order', session.id, [{ method: 'cash', amountMinor: 3000 }], adminRejection);
    await refund('own', session.id, 'applied', cashRefund);
    const result = await settled({ refunds: db.pos_refunds, varianceThreshold: 500 });
    await waitFor(() => expect(result.current.expected).toStrictEqual({ cash: 15000 }));
    await waitFor(() => expect(result.current.salesCount).toBe(1));
    await act(async () => {
      const closure = (await result.current.actions.closeSession({ counted: { cash: 15000 } })).toJSON();
      expect(closure.till_expected).toStrictEqual({ cash: 15000 });
      expect(closure.period_refunds_total_minor).toBe(0);
    });
  });

  it('AR13: live expected removes the sale and its refund when an admin rejects it', async () => {
    const session = await seed();
    const order = await sale('order', session.id, [{ method: 'cash', amountMinor: 3000 }], { syncStatus: 'applied' });
    await refund('own', session.id, 'applied', cashRefund);
    const result = await settled({ refunds: db.pos_refunds });
    expect(result.current.expected).toStrictEqual({ cash: 12000 });
    await act(async () => { await order.incrementalPatch(adminRejection); });
    await waitFor(() => expect(result.current.expected).toStrictEqual({ cash: 10000 }));
  });

  it('AR14: an earlier rejected sale excludes its late refund live, at the approval gate and at close', async () => {
    const session = await seed();
    await sale('order', 'earlier-session', [{ method: 'cash', amountMinor: 3000 }], adminRejection);
    const late = await refund('late', 'earlier-session', 'pending');
    await late.incrementalPatch({ status: 'applied', result: cashRefund, appliedSessionId: session.id });
    const result = await settled({ refunds: db.pos_refunds, varianceThreshold: 500 });
    await waitFor(() => expect(result.current.expected).toStrictEqual({ cash: 10000 }));
    await waitFor(() => expect(result.current.terms?.lateCashRefunds.count).toBe(0));
    await act(async () => {
      const closure = (await result.current.actions.closeSession({ counted: { cash: 10000 } })).toJSON();
      expect(closure.till_expected).toStrictEqual({ cash: 10000 });
      expect(closure.breakdowns).not.toHaveProperty('late_refunds');
    });
  });

  it('freezes applied refund totals and lists a pending refund on the Z', async () => {
    const session = await seed();
    await refund('applied', session.id, 'applied', cashRefund);
    await refund('pending', session.id, 'pending');
    const result = await settled({ refunds: db.pos_refunds });
    await act(async () => {
      const closure = await result.current.actions.closeSession({ counted: { cash: 9000 } });
      expect(closure.period_refunds_total_minor).toBe(1000);
      expect(closure.breakdowns.refund_ids).toStrictEqual(['applied']);
      expect(closure.breakdowns.pending_refund_ids).toStrictEqual(['pending']);
    });
  });

  it('keeps refund ids off the closure when the refunds option is omitted', async () => {
    const session = await seed();
    await refund('unused', session.id, 'applied', cashRefund);
    const result = await settled();
    await act(async () => {
      const closure = await result.current.actions.closeSession({ counted: { cash: 10000 } });
      expect(closure.breakdowns).not.toHaveProperty('refund_ids');
      expect(closure.breakdowns).not.toHaveProperty('pending_refund_ids');
      expect(closure.period_refunds_total_minor).toBe(0);
    });
  });

  it('refuses actions using live() while refunds is null and becomes ready when it opens', async () => {
    await seed();
    const view = render({ refunds: null });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(view.result.current.session).toBeNull();
    expect(view.result.current.expected).toStrictEqual({});
    const actions = view.result.current.actions;
    await act(async () => {
      await expect(actions.closeSession({ counted: { cash: 10000 } })).rejects.toBeInstanceOf(RegisterSessionRequiredError);
      await expect(actions.openSession(openInput)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
      await expect(actions.startCounting()).rejects.toBeInstanceOf(RegisterSessionRequiredError);
      await expect(actions.backToSelling()).rejects.toBeInstanceOf(RegisterSessionRequiredError);
      await expect(actions.recordMovement({ type: 'paid_in', amountMinor: 100, reason: 'Top up' })).rejects.toBeInstanceOf(RegisterSessionRequiredError);
      await expect(actions.voidMovement('movement')).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    });
    view.rerender(options({ refunds: db.pos_refunds }));
    await waitFor(() => expect(view.result.current.session).not.toBeNull());
    view.rerender(options({ refunds: null }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(view.result.current.session).toBeNull();
  });
});

// Removing any of the action's log calls must lose its typed, cashier-attributed row.
it.each([
  ['openSession', 'Register session opened', 'register.session-opened'],
  ['startCounting', 'Register session counting started', 'register.counting-started'],
  ['backToSelling', 'Register session counting abandoned', 'register.counting-abandoned'],
] as const)('logs %s with the cashier only after it succeeds', async (action, message, type) => {
  if (action !== 'openSession') {
    const session = await seed();
    if (action === 'backToSelling') await startCounting(db.register_sessions, session.id);
  }
  const result = action === 'openSession' ? render().result : await settled();
  let id = '';
  await act(async () => {
    const row = action === 'openSession'
      ? await result.current.actions.openSession({ expectedFloatMinor: null, countedFloatMinor: 10000 })
      : await result.current.actions[action]();
    id = row.id;
  });
  logged(message, { type, sessionId: id, registerId: 'register' });
});

it.each(['startCounting', 'backToSelling'] as const)(
  'keeps repeated %s actions as distinct audit attempts',
  async (action) => {
    const session = await seed();
    if (action === 'backToSelling') await startCounting(db.register_sessions, session.id);
    const result = await settled();
    // The store refuses a repeated transition, so the opposite one is made directly, unlogged.
    const undo = action === 'startCounting' ? backToSelling : startCounting;
    await act(() => result.current.actions[action]());
    await undo(db.register_sessions, session.id);
    await act(() => result.current.actions[action]());
    expect(logs).toHaveLength(2);
    const ids = logs.map((entry) => (entry.data?.terminal as { operationId: string }).operationId);
    for (const id of ids) expect(id).toEqual(attempt);
    expect(new Set(ids).size).toBe(2);
  },
);

it('logs the closed snapshot with its count and variance', async () => {
  const session = await seed();
  await movement(session.id, 'paid_in', 2000);
  const result = await settled();
  let closureId = '';
  await act(async () => {
    closureId = (await result.current.actions.closeSession({ counted: { cash: 11500 } })).id;
  });
  logged('Register session closed', {
    type: 'register.session-closed', sessionId: session.id, registerId: 'register', closureId,
    counted: { cash: 11500 }, variance: { cash: -500 },
  });
});

it.each(['paid_in', 'paid_out'] as const)(
  'records %s under movementType, not the event type',
  async (movementType) => {
    const session = await seed();
    const result = await settled();
    let id = '';
    await act(async () => {
      id = (await result.current.actions.recordMovement({ type: movementType, amountMinor: 2000, reason: 'Private reason' })).id;
    });
    expect(logs).toContainEqual(expect.objectContaining({
      message: 'Register cash movement recorded',
      data: expect.objectContaining({
        actor,
        terminal: { operationId: id.replace(/-/g, '') },
        context: expect.objectContaining({
          type: 'register.movement-recorded', sessionId: session.id, registerId: 'register',
          movementId: id, movementType, amount: 2000,
        }),
      }),
    }));
    expect(JSON.stringify(logs)).not.toContain('Private reason');
  },
);

it('logs a void with the reversal id and the current cashier', async () => {
  const session = await seed();
  const target = await movement(session.id, 'paid_in', 2000);
  const result = await settled();
  let reversal = '';
  await act(async () => {
    reversal = (await result.current.actions.voidMovement(target.id)).id;
  });
  expect(reversal).not.toBe(target.id);
  logged('Register cash movement voided', {
    type: 'register.movement-voided', movementId: reversal, sessionId: session.id, registerId: 'register',
    movementType: 'void', amount: 2000, voids: target.id,
  });
});

it('does not report an open when its write fails', async () => {
  vi.spyOn(db.register_sessions, 'insert').mockRejectedValueOnce(new Error('disk'));
  const { result } = render();
  await expect(result.current.actions.openSession({ expectedFloatMinor: null, countedFloatMinor: 10000 })).rejects.toThrow('disk');
  expect(logs.filter((entry) => entry.level === 'info')).toEqual([]);
});

it('records a no-sale without claiming cash moved', async () => {
  await seed();
  const result = await settled();
  let row!: Awaited<ReturnType<typeof result.current.actions.recordMovement>>;
  await act(async () => {
    row = await result.current.actions.recordMovement({ type: 'no_sale', amountMinor: 0, reason: 'test' });
  });
  expect(row.type).toBe('no_sale');
  expect(logs).not.toContainEqual(expect.objectContaining({
    data: expect.objectContaining({ context: expect.objectContaining({ type: 'register.movement-recorded' }) }),
  }));
  // ...but the cashier's action is still on the audit, drawer hardware or not.
  logged('Register no-sale recorded', { type: 'register.no-sale-recorded', movementId: row.id });
});

it('passes the store opening day across the session writer boundary', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-17T01:00:00Z'));
  const { result } = render({ timezone: 'America/Los_Angeles' });
  let id = '';
  await act(async () => {
    id = (await result.current.actions.openSession({ expectedFloatMinor: null, countedFloatMinor: 10000 })).id;
  });
  expect((await db.register_sessions.findOne(id).exec())?.business_day).toBe('2026-09-16');
});

describe('the live sale on the Z (#1281)', () => {
  const live = (sessionId: string, saving: boolean) => () => ({
    takenLegs: [{ id: 'leg', method: 'cash' as const, amountMinor: 1000, tenderedMinor: 1000, changeMinor: 0, status: 'captured' as const, sessionId }],
    saving, cashRoundings: [{ paymentId: 'leg', minor: -2 }],
  });

  describe('one sale counts once (U3 a)', () => {
    async function withDraft() {
      const session = await seed();
      const { order_drafts } = await db.addCollections({ order_drafts: { schema: orderDraftSchema } });
      const taken = live(session.id, false)();
      await order_drafts.insert({ id: 'sale-1', data: JSON.stringify({ payments: taken.takenLegs, cashRoundings: taken.cashRoundings }) });
      return { session, drafts: order_drafts, taken };
    }

    it('H3: the live sale counts instead of its draft in expected cash and the Z', async () => {
      const { drafts, taken } = await withDraft();
      const result = await settled({ drafts, liveSale: () => ({ ...taken, saleId: 'sale-1' }), varianceThreshold: 0 });
      expect(result.current.expected.cash).toBe(11000);
      await act(async () => {
        const closure = await result.current.actions.closeSession({ counted: { cash: 11000 } });
        expect(closure.period_sales_total_minor).toBe(1000);
        expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
      });
    });

    it.each(['parked', 'live'])('RO2: a reopened refused sale counts its new leg once in expected cash and the Z (%s)', async (mode) => {
      const session = await seed();
      const { order_drafts: drafts } = await db.addCollections({ order_drafts: { schema: orderDraftSchema } });
      const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
      const builder = createOrderBuilder({ currency: 'EUR', taxContext });
      builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
      builder.addPayment({ method: 'cash', amountMinor: 1000, sessionId: session.id });
      const refused: PosOrder = { ...finalizeOrder(builder.getSnapshot()), sessionId: session.id,
        syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'Refused' } };
      await db.pos_orders.insert(refused);
      await reopenRefusedOrder(refused.id, { orders: db.pos_orders, drafts, sessions: db.register_sessions, taxContext });
      const draft = (await drafts.findOne(refused.id).exec())!;
      const restored = restoreOrderDraft(JSON.parse(draft.data), { currency: 'EUR', taxContext });
      restored.addLine({ productId: 'hat', name: 'Hat', unitPrice: { amount: 600, currency: 'EUR' } });
      restored.addPayment({ method: 'cash', amountMinor: 600, sessionId: session.id });
      const snapshot = restored.getSnapshot();
      if (mode === 'parked') await writeOrderDraft(drafts, snapshot);
      const liveSale = mode === 'parked' ? null : () => ({
        takenLegs: sessionTakenLegs(snapshot.payments), saving: false, cashRoundings: [], saleId: snapshot.id,
      });

      const result = await settled({ drafts, liveSale, varianceThreshold: 0 });
      await waitFor(() => expect(result.current.expected.cash).toBe(11600));
      await act(async () => {
        const closure = await result.current.actions.closeSession({ counted: { cash: 11600 } });
        expect(closure.expected).toEqual({ cash: 11600 });
        expect(closure.period_sales_total_minor).toBe(1600);
      });
    });

    it('H4: the draft counts when its live sale is saving', async () => {
      const { drafts } = await withDraft();
      const result = await settled({ drafts, liveSale: () => ({ takenLegs: [], saving: true, saleId: 'sale-1' }) });
      expect(result.current.expected.cash).toBe(11000);
    });

    it('H5: the stored order counts instead of its draft in expected cash and the Z', async () => {
      const { drafts, session } = await withDraft();
      await sale('stored', session.id, [{ method: 'cash', amountMinor: 1000 }], { saleId: 'sale-1' });
      const result = await settled({ drafts, varianceThreshold: 0 });
      expect(result.current.expected.cash).toBe(11000);
      await act(async () => {
        const closure = await result.current.actions.closeSession({ counted: { cash: 11000 } });
        expect(closure.period_sales_total_minor).toBe(1000);
        expect(closure.till_expected.cash).toBe(11000);
      });
    });
  });

  it('H6: the screen, the close re-read and the Z agree on an other-currency draft', async () => {
    const session = await seed();
    const { order_drafts } = await db.addCollections({ order_drafts: { schema: orderDraftSchema } });
    const payments = [{ ...live(session.id, false)().takenLegs[0], amountMinor: 500, tenderedMinor: 500 }];
    await order_drafts.insert({ id: 'sale-1', data: JSON.stringify({ currency: 'USD', payments }) });
    const result = await settled({ drafts: order_drafts, currency: 'EUR', varianceThreshold: 0 });
    const cash = result.current.expected.cash;
    expect(cash).toBe(10000);
    await act(async () => {
      const closure = await result.current.actions.closeSession({ counted: { cash } });
      expect(closure.till_expected.cash).toBe(cash);
      expect(closure.breakdowns.other_currency_parked).toEqual([{ draft_id: 'sale-1', currency: 'USD', by_method: { cash: 500 } }]);
    });
  });

  it('H1: closeSession counts the live sale\'s rounding with its leg', async () => {
    const session = await seed();
    const result = await settled({ liveSale: live(session.id, false) });
    let closure: Awaited<ReturnType<typeof result.current.actions.closeSession>> | undefined;
    await act(async () => { closure = await result.current.actions.closeSession({ counted: { cash: 11000 } }); });
    expect(closure?.breakdowns.cash_rounding_minor).toBe(-2);
    expect(closure?.period_sales_total_minor).toBe(1000);
  });

  it('H2: a live sale still saving refuses the close', async () => {
    const session = await seed();
    const result = await settled({ liveSale: live(session.id, true) });
    await act(async () => {
      await expect(result.current.actions.closeSession({ counted: { cash: 11000 } })).rejects.toBeInstanceOf(RegisterSaleSavingError);
    });
  });
});

describe('the session', () => {
  it('closeSession passes the note to the session and the closure', async () => {
    const session = await seed();
    const result = await settled();
    let closure: Awaited<ReturnType<typeof result.current.actions.closeSession>> | undefined;
    await act(async () => { closure = await result.current.actions.closeSession({ counted: { cash: 9000 }, note: 'Float short' }); });
    expect((await db.register_sessions.findOne(session.id).exec())?.count_note).toBe('Float short');
    expect(closure?.breakdowns.variance_note).toBe('Float short');
  });

  it('is the open or counting one, or an interrupted close, but never a closed session with its closure', async () => {
    const session = await seed();
    const { result } = render();
    await waitFor(() => expect(result.current.session?.status).toBe('open'));
    await startCounting(db.register_sessions, session.id);
    await waitFor(() => expect(result.current.session?.status).toBe('counting'));
    // The session is closed but its closure write was interrupted: the close can finish.
    await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
    await waitFor(() => expect(result.current.session?.status).toBe('closed'));
    expect(result.current.session?.id).toBe(session.id);
    await act(() => result.current.actions.closeSession({ counted: { cash: 10000 } }));
    await waitFor(() => expect(result.current.session).toBeNull());
    expect(result.current.lastClosure?.id).toBe(session.id);
    expect(result.current.lastClosed?.id).toBe(session.id);
  });

  it('expects the float plus cash sales plus pay-ins minus pay-outs, from its own orders only', async () => {
    // An earlier session on this register, closed with its own sale.
    const earlier = await seed();
    await sale('earlier', earlier.id, [{ method: 'cash', amountMinor: 4444 }]);
    await closeFully(earlier.id);
    const session = await seed();
    const other = await seed('7', 'other-register');
    // A late sale (ADR-032): taken for this session but refused the stamp, so it's not its sale.
    await sale('unstamped', undefined, [{ method: 'cash', amountMinor: 8888 }], { lateSessionId: session.id });
    await sale('sale-1', session.id, [{ method: 'cash', amountMinor: 1500, tenderedMinor: 2000, changeMinor: 500 }]);
    await sale('sale-2', session.id, [{ method: 'external', amountMinor: 3000 }]);
    await sale('elsewhere', other.id, [{ method: 'cash', amountMinor: 9999 }]);
    await movement(session.id, 'paid_in', 2000);
    await movement(session.id, 'paid_out', 500);
    await movement(other.id, 'paid_in', 7777);
    const result = await settled();
    await waitFor(() => expect(result.current.expected).toEqual({ cash: 13000, external: 3000 }));
    expect(result.current.salesCount).toBe(2);
    expect(result.current.movements).toHaveLength(2);
  });

  it('is offered to the sale only while it is open or counting', async () => {
    const { result } = render();
    await waitFor(() => expect(result.current.saleSession).toBeUndefined());
    const session = await seed();
    await waitFor(() => expect(result.current.saleSession).toEqual({ id: session.id, sessions: db.register_sessions }));
    expect(result.current.needsUpgrade).toBe(false);
    await startCounting(db.register_sessions, session.id);
    await waitFor(() => expect(result.current.session?.status).toBe('counting'));
    expect(result.current.saleSession?.id).toBe(session.id);
    await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
    await waitFor(() => expect(result.current.session?.status).toBe('closed'));
    expect(result.current.saleSession).toBeUndefined();
  });

  it('requires an open session unless sessions are off', async () => {
    const { result } = render();
    await expect(result.current.requireOpen()).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    const session = await seed();
    await expect(result.current.requireOpen()).resolves.toBe(session.id);
    await startCounting(db.register_sessions, session.id);
    await expect(result.current.requireOpen()).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
    await expect(result.current.requireOpen()).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    await expect(render({ enabled: false }).result.current.requireOpen()).resolves.toBeNull();
  });

  it('requireSaleSession returns the open session\'s id and collection, like requireOpen', async () => {
    const { result } = render();
    await expect(result.current.requireSaleSession()).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    const session = await seed();
    await session.incrementalPatch({ server_expected: { cash: 10000 }, server_sales_count: 2 });
    await expect(result.current.requireSaleSession()).resolves.toEqual({ id: session.id, sessions: db.register_sessions });
    // The server anchor is cleared, as requireOpen clears it (checked before requireOpen runs).
    expect((await db.register_sessions.findOne(session.id).exec())!.toJSON()).toMatchObject({ server_expected: null, server_sales_count: null });
    await expect(result.current.requireOpen()).resolves.toBe(session.id);
    await expect(render({ enabled: false }).result.current.requireSaleSession()).resolves.toBeNull();
  });

  it('is off with enabled false', async () => {
    await seed();
    const { result } = render({ enabled: false });
    // Give the collections a chance to emit: nothing may appear.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.session).toBeNull();
    expect(result.current.saleSession).toBeUndefined();
    await expect(result.current.requireOpen()).resolves.toBeNull();
  });
});

describe('a sale at tender', () => {
  it('blocks counting and closing before any write, and lets them through once it is done', async () => {
    const session = await seed();
    const view = render({ tenderInProgress: true });
    await waitFor(() => expect(view.result.current.session).not.toBeNull());
    const before = session.getLatest().toJSON();
    await expect(view.result.current.actions.startCounting()).rejects.toBeInstanceOf(RegisterTenderInProgressError);
    await expect(view.result.current.actions.closeSession({ counted: { cash: 10000 } }))
      .rejects.toThrow('Finish or cancel the sale in progress first.');
    expect((await db.register_sessions.findOne(session.id).exec())?.toJSON()).toEqual(before);
    expect(await db.closures.find().exec()).toEqual([]);
    view.rerender(options({ tenderInProgress: false }));
    await act(() => view.result.current.actions.startCounting());
    expect(session.getLatest().status).toBe('counting');
    await act(() => view.result.current.actions.closeSession({ counted: { cash: 10000 } }));
    expect(session.getLatest().status).toBe('closed');
    expect(await db.closures.findOne(session.id).exec()).not.toBeNull();
  });

  it('is seen by actions captured before it started', async () => {
    const session = await seed();
    const view = render();
    await waitFor(() => expect(view.result.current.session).not.toBeNull());
    const { closeSession: close, startCounting: count } = view.result.current.actions;
    view.rerender(options({ tenderInProgress: true }));
    await expect(close({ counted: { cash: 10000 } })).rejects.toBeInstanceOf(RegisterTenderInProgressError);
    await expect(count()).rejects.toBeInstanceOf(RegisterTenderInProgressError);
    expect(session.getLatest().status).toBe('open');
    expect(await db.closures.find().exec()).toEqual([]);
  });
});

// TallyUI (approved-by, ADR-032): the hook is the approval gate as well as RegisterCount, and the
// approver reaches the Z. The float is 10000 with no sales, so expected cash is 10000.
describe('the approval gate', () => {
  const counting = async (overrides: Partial<UseRegisterSessionOptions> = {}) => {
    const session = await seed();
    await startCounting(db.register_sessions, session.id);
    const result = await settled({ varianceThreshold: 500, ...overrides });
    await waitFor(() => expect(result.current.expected.cash).toBe(10000));
    return { session, result };
  };

  it("the store's threshold wins over the app's when it is higher", async () => {
    const { result } = await counting({ varianceThreshold: 500, capabilities: {
      orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 2000 },
    } });
    expect(result.current.varianceThreshold).toBe(2000);
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 9000 } });
    });
    expect(await db.closures.find().exec()).toHaveLength(1);
  });

  it("the store's threshold wins over the app's when it is lower", async () => {
    const { session, result } = await counting({ varianceThreshold: 5000, capabilities: {
      orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 100 },
    } });
    expect(result.current.varianceThreshold).toBe(100);
    await expect(result.current.actions.closeSession({ counted: { cash: 9500 } })).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
    expect((await db.register_sessions.findOne(session.id).exec())?.status).toBe('counting');
  });

  it('exposes the variance the close will be bound to', async () => {
    const { result } = await counting();
    expect(await result.current.actions.closureVariance({ cash: 9000 })).toStrictEqual({ cash: -1000 });
    expect(await result.current.actions.closureVariance({ card: 300 })).toStrictEqual({ card: 300, cash: -10000 });
  });

  it('an approvedVariance that no longer matches refuses before any write', async () => {
    const { session, result } = await counting();
    const before = session.getLatest().toJSON();
    for (const approvedVariance of [{ cash: -900 }, { cash: -1000, card: 0 }] as Record<string, number>[]) {
      await expect(result.current.actions.closeSession({
        counted: { cash: 9000 }, approvedBy: 'mgr-1', approval: 'proof', approvedVariance,
      })).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
      const stored = (await db.register_sessions.findOne(session.id).exec())?.toJSON();
      expect(stored).toEqual(before);
      expect(stored?.status).toBe('counting');
      expect(await db.closures.find().exec()).toEqual([]);
      expect(await reservation()).toBeUndefined();
      expect((await readRegister(db.register_sessions))?.stores.store?.registers?.register?.last_closure_number ?? 0).toBe(0);
    }
  });

  it('the approval reaches only the version 3 closure command', async () => {
    const { session, result } = await counting({ commands: db.register_commands, capabilities: {
      orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 500 },
    } });
    let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
    await act(async () => {
      closure = await result.current.actions.closeSession({
        counted: { cash: 9000 }, approvedBy: 'mgr-1', approval: 'proof-xyz', approvedVariance: { cash: -1000 },
      });
    });
    await waitFor(async () => expect(await db.register_commands.findOne(`closure.submit:${session.id}`).exec()).not.toBeNull());
    const command = (await db.register_commands.findOne(`closure.submit:${session.id}`).exec())!;
    expect(command.version).toBe(3);
    expect(command.payload.approval).toBe('proof-xyz');
    expect((await db.register_sessions.findOne(session.id).exec())?.approver_token).toBe('proof-xyz');
    expect(JSON.stringify(closure.toJSON())).not.toContain('proof-xyz');
    expect(JSON.stringify(logs)).not.toContain('proof-xyz');
    expect(JSON.stringify(commandLogs)).not.toContain('proof-xyz');
  });

  const at3 = () => ({ commands: db.register_commands, capabilities: { orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 500 } } });
  const row = (key: string) => db.register_commands.findOne(key).exec();
  const applyOpen = async (id: string) => {
    await waitFor(async () => expect(await row(`session.open:${id}`)).not.toBeNull());
    await (await row(`session.open:${id}`))!.incrementalPatch({ syncStatus: 'applied' });
  };

  it.each([
    ['D11', 7, 7, ['own', 'late']], ['D11', 7, 7, []], ['D12', 6, 7, ['r']], ['D12', 7, 5, ['r']], ['D12', 7, 7, undefined],
  ] as const)('%s approvalNeeded refund ids at contract %i for refused v%i with %j', async (_, register, version, refundIds) => {
    const { session, result } = await counting({ commands: db.register_commands, capabilities: { orderCreate: 17, register } });
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
    const key = `closure.submit:${session.id}`;
    await waitFor(async () => expect(await row(key)).not.toBeNull());
    const command = (await row(key))!;
    const { refundIds: _old, ...payload } = command.toJSON().payload;
    await act(async () => {
      await command.incrementalPatch({ version, payload: { ...payload, ...(refundIds === undefined ? {} : { refundIds }) },
        syncStatus: 'rejected', error: { code: 'register_approval_required', message: 'Refused' } });
    });
    await waitFor(() => expect(result.current.approvalNeeded).not.toBeNull());
    if (register >= 7 && version >= 7 && refundIds !== undefined) {
      expect(result.current.approvalNeeded!.refundIds).toStrictEqual(refundIds);
      expect(result.current.approvalNeeded!.refundIds).not.toBe(command.getLatest().toJSON().payload.refundIds);
    } else expect(result.current.approvalNeeded).not.toHaveProperty('refundIds');
  });

  const held = [{ clientPaymentId: 'one', method: 'cash', amountMinor: 600 }];
  it.each([
    ['D12', 7, 7, held], ['D12', 7, 7, []], ['D13', 6, 7, held], ['D13', 7, 5, held], ['D13', 7, 7, undefined],
  ] as const)('%s approvalNeeded at contract %i for refused v%i with %j', async (_, register, version, heldPayments) => {
    const { session, result } = await counting({ commands: db.register_commands, capabilities: { orderCreate: 17, register } });
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
    const key = `closure.submit:${session.id}`;
    await waitFor(async () => expect(await row(key)).not.toBeNull());
    const command = (await row(key))!;
    const { heldPayments: _old, ...payload } = command.toJSON().payload;
    const refused = await command.incrementalPatch({ version, payload: { ...payload, ...(heldPayments ? { heldPayments } : {}) },
      syncStatus: 'rejected', error: { code: 'register_approval_required', message: 'Refused' } });
    await waitFor(() => expect(result.current.approvalNeeded).not.toBeNull());
    if (register >= 7 && version >= 7 && heldPayments) {
      const list = result.current.approvalNeeded!.heldPayments;
      expect(list).toStrictEqual(heldPayments);
      const stored = refused.toJSON().payload.heldPayments as unknown[];
      expect(list).not.toBe(stored);
      if (stored.length) expect(list![0]).not.toBe(stored[0]);
    } else expect(result.current.approvalNeeded).not.toHaveProperty('heldPayments');
  });

  it('F11: at contract 3 a close with approvedBy alone closes while the session is not live at the store', async () => {
    const { session, result } = await counting(at3());
    await waitFor(async () => expect((await row(`session.open:${session.id}`))?.syncStatus).toBe('pending'));
    expect(result.current.liveAtStore).toBe(false);
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1' });
    });
    await waitFor(async () => expect(await row(`closure.submit:${session.id}`)).not.toBeNull());
    const command = (await row(`closure.submit:${session.id}`))!;
    expect(command.version).toBe(3);
    expect(command.payload).not.toHaveProperty('approval');
    await waitFor(() => expect(result.current.closureApprovalStatus[session.id]).toBe('unverified'));
  });

  it('live at the store, a close over the threshold needs the store proof, not approvedBy alone', async () => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    await waitFor(() => expect(result.current.liveAtStore).toBe(true));
    await expect(result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1' }))
      .rejects.toBeInstanceOf(RegisterApprovalRequiredError);
    expect((await db.register_sessions.findOne(session.id).exec())?.status).toBe('counting');
    expect(await db.closures.find().exec()).toEqual([]);
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1', approval: 'proof-live', approvedVariance: { cash: -1000 } });
    });
    expect(await db.closures.find().exec()).toHaveLength(1);
  });

  it('F1: an offline approval request lets the approver close with an unverified version 3 command', async () => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    await waitFor(() => expect(result.current.liveAtStore).toBe(true));
    const storeUnreachable = Object.assign(new Error('x'), { code: 'network' });
    await act(async () => {
      const z = await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1', storeUnreachable });
      expect(z.variance.cash).toBe(-1000);
      expect(z.breakdowns.approved_by).toBe('mgr-1');
    });
    const key = `closure.submit:${session.id}`;
    await waitFor(async () => expect((await row(key))?.version).toBe(3));
    expect((await row(key))!.payload).not.toHaveProperty('approval');
    await waitFor(() => expect(result.current.closureApprovalStatus[session.id]).toBe('unverified'));
  });

  it.each([
    Object.assign(new Error('x'), { name: 'AbortError' }),
    Object.assign(new Error('x'), { status: 500 }),
    new Error('x'),
    undefined,
  ])('F2: still requires proof when the approval failure is not offline (%#)', async (storeUnreachable) => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    await expect(result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1', storeUnreachable }))
      .rejects.toBeInstanceOf(RegisterApprovalRequiredError);
    expect(session.getLatest().status).toBe('counting');
    expect(await db.closures.count().exec()).toBe(0);
  });

  it('F3: an offline failure without an approver refuses before writing', async () => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    const before = session.getLatest().toJSON();
    const storeUnreachable = Object.assign(new Error('x'), { code: 'network' });
    await expect(result.current.actions.closeSession({ counted: { cash: 9000 }, storeUnreachable }))
      .rejects.toBeInstanceOf(RegisterApprovalRequiredError);
    expect(session.getLatest().toJSON()).toStrictEqual(before);
    expect(await db.closures.count().exec()).toBe(0);
    expect(await reservation()).toBeUndefined();
    expect(await row(`closure.submit:${session.id}`)).toBeNull();
  });

  it('F4: a proof supplied alongside an offline failure reaches the command', async () => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    const storeUnreachable = Object.assign(new Error('x'), { code: 'network' });
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1', approval: 'proof-1', storeUnreachable });
    });
    await waitFor(async () => expect((await row(`closure.submit:${session.id}`))?.payload.approval).toBe('proof-1'));
  });

  it('F9: reapproving a refused offline close requeues the proof and leaves the Z unchanged', async () => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    const storeUnreachable = Object.assign(new Error('x'), { code: 'network' });
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1', storeUnreachable });
    });
    const frozen = (await db.closures.findOne(session.id).exec(true)).toMutableJSON(true);
    const key = `closure.submit:${session.id}`;
    await waitFor(async () => expect((await row(key))?.syncStatus).toBe('pending'));
    const code = 'register_approval_required';
    const data = { sessionId: session.id, thresholdMinor: 500, variance: { cash: -1000 } };
    await (await row(key))!.incrementalPatch({ syncStatus: 'rejected', error: { code, message: 'Refused', data } });
    await waitFor(() => expect(result.current.approvalNeeded).toMatchObject({ closureId: session.id, code, variance: data.variance, liveAtStore: true }));
    await act(async () => {
      await result.current.actions.reapproveClosure({ closureId: session.id, approval: 'proof-2', approvedBy: 'mgr-2' });
    });
    await waitFor(() => expect(result.current.approvalNeeded).toBeNull());
    expect((await row(key))!.toJSON()).toMatchObject({ syncStatus: 'pending', version: 3, payload: { approval: 'proof-2', approvedBy: 'mgr-2' } });
    expect((await db.closures.findOne(session.id).exec(true)).toMutableJSON(true)).toStrictEqual(frozen);
  });

  it('F12: an ordinary close never stores or logs the approval request error', async () => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    const storeUnreachable = Object.assign(new Error('private approval failure'), { code: 'network' });
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1', storeUnreachable });
    });
    await waitFor(async () => expect(await row(`closure.submit:${session.id}`)).not.toBeNull());
    const docs = await Promise.all(Object.values(db.collections).map((collection) => collection.find().exec()));
    const json = JSON.stringify([docs, await readRegister(db.register_sessions), logs, commandLogs]);
    expect(json).not.toContain(storeUnreachable.message);
    expect(json).not.toMatch(/storeUnreachable|"code":"network"/);
  });

  it('live at the store, a close under the threshold needs no approval', async () => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    await waitFor(() => expect(result.current.liveAtStore).toBe(true));
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 9500 } });
    });
    expect(await db.closures.find().exec()).toHaveLength(1);
    await waitFor(() => expect(result.current.closureApprovalStatus[session.id]).toBe('not_required'));
  });

  it.each(['register_approval_required', 'register_approval_invalid'])('a closure refused %s is approvalNeeded until it is reapproved, then verified once applied', async (code) => {
    const { session, result } = await counting(at3());
    await applyOpen(session.id);
    await waitFor(() => expect(result.current.liveAtStore).toBe(true));
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1', approval: 'proof-1', approvedVariance: { cash: -1000 } });
    });
    const key = `closure.submit:${session.id}`;
    await waitFor(async () => expect(await row(key)).not.toBeNull());
    await waitFor(() => expect(result.current.closureApprovalStatus[session.id]).toBe('unverified'));
    expect(result.current.approvalNeeded).toBeNull();
    const data = code === 'register_approval_required' ? { sessionId: session.id, thresholdMinor: 500, variance: { cash: -1000 } } : { reason: 'expired' };
    await (await row(key))!.incrementalPatch({ syncStatus: 'rejected', error: { code, message: 'Refused', data } });
    await waitFor(() => expect(result.current.approvalNeeded).toStrictEqual({ closureId: session.id, sessionId: session.id, code,
      variance: { cash: -1000 }, ...(code === 'register_approval_invalid' ? { reason: 'expired' } : {}), liveAtStore: true }));
    expect(result.current.closureApprovalStatus[session.id]).toBe('unverified');
    const refusedId = (await row(key))!.commandId;
    await act(async () => {
      await result.current.actions.reapproveClosure({ closureId: session.id, approval: 'proof-2', approvedBy: 'mgr-2' });
    });
    await waitFor(() => expect(result.current.approvalNeeded).toBeNull());
    const requeued = (await row(key))!;
    expect(requeued.toJSON()).toMatchObject({ syncStatus: 'pending', version: 3, payload: { approval: 'proof-2', approvedBy: 'mgr-2' } });
    expect(requeued.commandId).not.toBe(refusedId);
    expect(result.current.closureApprovalStatus[session.id]).toBe('unverified');
    await requeued.incrementalPatch({ syncStatus: 'applied' });
    await waitFor(() => expect(result.current.closureApprovalStatus[session.id]).toBe('verified'));
    expect(result.current.approvalNeeded).toBeNull();
    for (const sink of [logs, commandLogs]) expect(JSON.stringify(sink)).not.toMatch(/proof-[12]/);
    expect(JSON.stringify(await db.closures.find().exec())).not.toMatch(/proof-[12]/);
  });

  // Revert: drop the hook's gate.
  it.each([false, true])('refuses an over-threshold close without approvedBy before any write (blind: %s)', async (blind) => {
    const { session, result } = await counting({ blind });
    const before = session.getLatest().toJSON();
    await expect(result.current.actions.closeSession({ counted: { cash: 9000 } })).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
    await expect(result.current.actions.closeSession({ counted: { cash: 9000 } }))
      .rejects.toThrow('Manager approval needed. Ask a manager to approve, or count again.');
    const stored = (await db.register_sessions.findOne(session.id).exec())?.toJSON();
    expect(stored).toEqual(before);
    expect(stored?.status).toBe('counting');
    expect(await db.closures.find().exec()).toEqual([]);
    expect(await reservation()).toBeUndefined();
    expect((await readRegister(db.register_sessions))?.stores.store?.registers?.register?.last_closure_number ?? 0).toBe(0);
  });

  it('puts approvedBy and approvedByName on the Z, and logs approval-granted', async () => {
    const { session, result } = await counting();
    let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
    await act(async () => {
      closure = await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1', approvedByName: 'Morgan Lee' });
    });
    expect(closure.breakdowns).toMatchObject({ approved_by: 'mgr-1', approved_by_name: 'Morgan Lee' });
    expect((await db.register_sessions.findOne(session.id).exec())?.approved_by).toBe('mgr-1');
    logged('Register session approval granted', { type: 'register.approval-granted', sessionId: session.id, approvedBy: 'mgr-1' });
  });

  it("names the approver through labels.resolveCashierName when the close gives no approvedByName", async () => {
    const { result } = await counting({ labels: { resolveCashierName: (id) => (id === 'mgr-1' ? 'Morgan Lee' : id) } });
    let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
    await act(async () => {
      closure = await result.current.actions.closeSession({ counted: { cash: 9000 }, approvedBy: 'mgr-1' });
    });
    expect(closure.breakdowns).toMatchObject({ approved_by: 'mgr-1', approved_by_name: 'Morgan Lee' });
  });

  it.each([
    ['under the threshold', { varianceThreshold: 500 }, 9500],
    ['with no threshold', { varianceThreshold: undefined }, 1],
  ] as const)('closes %s without approval, leaving approved_by unset', async (_, overrides, cash) => {
    const { session, result } = await counting(overrides);
    let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
    await act(async () => {
      closure = await result.current.actions.closeSession({ counted: { cash } });
    });
    expect(closure.breakdowns).toMatchObject({ approved_by: null, approved_by_name: '' });
    expect((await db.register_sessions.findOne(session.id).exec())?.toJSON().approved_by).toBeUndefined();
    expect(logs.some((entry) => entry.message === 'Register session approval granted')).toBe(false);
  });

  // #168 review: the gate reads the Z's own inputs, not the render's `expected`.
  // Revert: gate on the snapshot `expected` again.
  it('gates on a sale stored after the actions were rendered, not on their stale expected', async () => {
    const { session, result } = await counting();
    const { closeSession: close } = result.current.actions;
    // Stored straight to the database, with no wait for the hook to see it.
    await sale('late-cash', session.id, [{ method: 'cash', amountMinor: 1000 }]);
    await expect(close({ counted: { cash: 10000 } })).rejects.toBeInstanceOf(RegisterApprovalRequiredError);
    expect(await db.closures.find().exec()).toEqual([]);
    expect((await db.register_sessions.findOne(session.id).exec())?.status).toBe('counting');
    expect(await reservation()).toBeUndefined();
  });

  // #168 review: a close already stored as closed is a resumed close, whatever the render says.
  // Revert: gate on the snapshot `open.status`.
  it('lets a retry through stale actions finish a close interrupted after it was stored as closed', async () => {
    const { session, result } = await counting();
    const { closeSession: close } = result.current.actions;
    // The till dies at the first register-document read after the closure row exists: `advancePerpetual`.
    const getLocal = db.register_sessions.getLocal.bind(db.register_sessions);
    vi.spyOn(db.register_sessions, 'getLocal').mockImplementation((async (id: string) => {
      if ((await db.closures.storageInstance.findDocumentsById([session.id], false)).length) throw new Error('killed');
      return getLocal(id);
    }) as typeof getLocal);
    await expect(close({ counted: { cash: 9000 }, approvedBy: 'mgr-1' })).rejects.toThrow('killed');
    vi.restoreAllMocks();
    expect(await reservation()).toMatchObject({ applied: false });
    // At once, through the actions rendered while the session was counting, with no approver.
    const closure = await close({ counted: { cash: 9000 } });
    expect(closure.toJSON()).toMatchObject({ id: session.id, counted: { cash: 9000 }, breakdowns: { approved_by: 'mgr-1' } });
    expect(await reservation()).toMatchObject({ applied: true });
    expect((await db.register_sessions.findOne(session.id).exec())?.approved_by).toBe('mgr-1');
  });

  it('does not gate a resumed close again, and keeps its approver', async () => {
    const session = await seed();
    await closeSession(db.register_sessions, session.id, { counted: { cash: 9000 }, approvedBy: 'mgr-1' });
    const result = await settled({ varianceThreshold: 500 });
    let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
    await act(async () => {
      closure = await result.current.actions.closeSession({ counted: { cash: 9000 } });
    });
    expect(closure.breakdowns.approved_by).toBe('mgr-1');
  });
});

describe('a null register host (its collection still opening)', () => {
  it('renders no session, and every action refuses', async () => {
    await seed();
    const { result } = render({ register: null });
    // Give the collections a chance to emit: nothing may appear.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.session).toBeNull();
    const { actions } = result.current;
    await expect(actions.openSession(openInput)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    await expect(actions.startCounting()).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    await expect(actions.closeSession({ counted: { cash: 10000 } })).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    await expect(actions.recordMovement({ type: 'paid_in', amountMinor: 100, reason: 'x' })).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    expect(await db.closures.find().exec()).toEqual([]);
  });

  // #168 review: `live()` runs before `requireOpen`, whose gate clears the server figures.
  // Revert: call `requireOpen()` before `live()` again.
  it('refuses a movement before requireOpen writes to the session', async () => {
    const session = await seed();
    await session.incrementalPatch({ server_expected: { cash: 10000 }, server_sales_count: 2 });
    const before = (await db.register_sessions.findOne(session.id).exec())!.toJSON(true);
    const { result } = render({ register: null });
    await expect(result.current.actions.recordMovement({ type: 'paid_in', amountMinor: 100, reason: 'x' }))
      .rejects.toBeInstanceOf(RegisterSessionRequiredError);
    expect((await db.register_sessions.findOne(session.id).exec())!.toJSON(true)).toEqual(before);
    expect(await db.cash_movements.find().exec()).toEqual([]);
  });
});

describe('a second open', () => {
  it.each(['open', 'counting'] as const)('is refused while the register has a session that is %s', async (status) => {
    const session = await seed();
    if (status === 'counting') await startCounting(db.register_sessions, session.id);
    // Straight after the seed: the refusal must not depend on the rendered snapshot.
    const { result } = render();
    await expect(result.current.actions.openSession({ expectedFloatMinor: null, countedFloatMinor: 10000 }))
      .rejects.toThrow(new RegisterSessionAlreadyOpenError().message);
    expect(await db.register_sessions.find().exec()).toHaveLength(1);
    expect(logs).toEqual([]);
  });

  it('is refused on a double tap, which opens exactly one session', async () => {
    const { result } = render();
    const { openSession: open } = result.current.actions;
    let outcomes!: PromiseSettledResult<unknown>[];
    await act(async () => {
      outcomes = await Promise.allSettled([
        open({ expectedFloatMinor: null, countedFloatMinor: 10000 }),
        open({ expectedFloatMinor: null, countedFloatMinor: 10000 }),
      ]);
    });
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'rejected']);
    expect((outcomes[1] as PromiseRejectedResult).reason).toBeInstanceOf(RegisterSessionAlreadyOpenError);
    expect(await db.register_sessions.find({ selector: { register_id: 'register' } }).exec()).toHaveLength(1);
  });

  it('is refused from a second hook instance for the same register', async () => {
    const one = render();
    const two = render();
    let outcomes!: PromiseSettledResult<unknown>[];
    await act(async () => {
      outcomes = await Promise.allSettled([one.result.current.actions.openSession(openInput), two.result.current.actions.openSession(openInput)]);
    });
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'rejected']);
    expect((outcomes[1] as PromiseRejectedResult).reason).toBeInstanceOf(RegisterSessionAlreadyOpenError);
    expect(await db.register_sessions.find({ selector: { register_id: 'register' } }).exec()).toHaveLength(1);
  });
});

describe('an interrupted close', () => {
  // Each ends with the first session's close finished, then a new session opening.
  async function finish(result: { current: ReturnType<typeof useRegisterSession> }, id: string) {
    await expect(result.current.actions.openSession(openInput)).rejects.toBeInstanceOf(RegisterCloseIncompleteError);
    let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
    // The retry's count is ignored: the close resumes with the count persisted on the session.
    await act(async () => {
      closure = await result.current.actions.closeSession({ counted: { cash: 1 } });
    });
    expect(closure.toJSON()).toMatchObject({ id, number: 1, counted: { cash: 11500 }, order_ids: ['a-sale'], variance: { cash: 0 } });
    expect(await reservation()).toMatchObject({ applied: true });
    expect((await readRegister(db.register_sessions))?.stores.store.registers?.register.perpetual_sales_total_minor).toBe(1500);
    await waitFor(() => expect(result.current.session).toBeNull());
    await act(() => result.current.actions.openSession(openInput));
    await waitFor(() => expect(result.current.session?.status).toBe('open'));
  }

  it('at the closure insert blocks a new open, and finishes on the next close', async () => {
    const a = await seed();
    await sale('a-sale', a.id, [{ method: 'cash', amountMinor: 1500 }]);
    const result = await settled();
    vi.spyOn(db.closures, 'insert').mockRejectedValueOnce(new Error('killed'));
    await expect(result.current.actions.closeSession({ counted: { cash: 11500 } })).rejects.toThrow('killed');
    vi.restoreAllMocks();
    expect(await db.closures.storageInstance.findDocumentsById([a.id], false)).toEqual([]);
    expect(await reservation()).toMatchObject({ applied: false });
    await waitFor(() => expect(result.current.session?.status).toBe('closed'));
    await finish(result, a.id);
  });

  it('after the closure insert, before the totals, stays current, blocks a new open, and finishes on the next close', async () => {
    const a = await seed();
    await sale('a-sale', a.id, [{ method: 'cash', amountMinor: 1500 }]);
    const result = await settled();
    // The till dies at the first register-document read after the closure row exists: `advancePerpetual`.
    const getLocal = db.register_sessions.getLocal.bind(db.register_sessions);
    vi.spyOn(db.register_sessions, 'getLocal').mockImplementation((async (id: string) => {
      if ((await db.closures.storageInstance.findDocumentsById([a.id], false)).length) throw new Error('killed');
      return getLocal(id);
    }) as typeof getLocal);
    await expect(result.current.actions.closeSession({ counted: { cash: 11500 } })).rejects.toThrow('killed');
    vi.restoreAllMocks();
    expect(await db.closures.storageInstance.findDocumentsById([a.id], false)).toHaveLength(1);
    expect(await reservation()).toMatchObject({ applied: false });
    // Its closure row exists, but the unapplied reservation names it, so it is still current.
    await waitFor(() => expect(result.current.session?.id).toBe(a.id));
    await finish(result, a.id);
  });

  it('with no reservation yet resumes with the persisted count, not the retry\'s', async () => {
    const session = await seed();
    await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
    const result = await settled();
    let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
    await act(async () => {
      closure = await result.current.actions.closeSession({ counted: { cash: 5 } });
    });
    expect(closure.counted).toEqual({ cash: 10000 });
  });
});

it('freezes a sale and a movement written a microtask after their queries subscribed, which RxDB 17 sees since it fixed bug 4', async () => {
  const session = await seed();
  // A document written a microtask after its query first subscribes: 16.21.1 never showed it to that query (bug 4).
  const orders = db.pos_orders.find({ selector: { sessionId: session.id } });
  const moves = db.cash_movements.find({ selector: { session_id: session.id } });
  const subscriptions = [orders.$.subscribe()];
  await Promise.resolve();
  await sale('missed', session.id, [{ method: 'cash', amountMinor: 100 }]);
  subscriptions.push(moves.$.subscribe());
  await Promise.resolve();
  await db.cash_movements.insert({
    id: 'missed-move', session_id: session.id, type: 'paid_out', amountMinor: 30, reason: 'Milk', created_at_gmt: '2026-09-16T10:00:00.000Z',
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  // RxDB 17 fixed bug 4: the cached queries see both writes.
  expect(await orders.exec()).toHaveLength(1);
  expect(await moves.exec()).toHaveLength(1);
  const result = await settled();
  let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
  await act(async () => {
    closure = await result.current.actions.closeSession({ counted: { cash: 10070 } });
  });
  expect(closure.toJSON()).toMatchObject({
    order_ids: ['missed'], movement_ids: ['missed-move'], till_expected: { cash: 10070 }, variance: { cash: 0 },
  });
  subscriptions.forEach((subscription) => subscription.unsubscribe());
});

it('counts a sale written while a cached query read, in live salesCount and expected, which RxDB 17 sees since it fixed bug 4', async () => {
  const session = await seed();
  // A second, separately-created query for the same selector the hook's own orders query uses, and a
  // write landing while its storage read is in flight (the repro's timing). On 16.21.1 that write never
  // reached the query and RxDB's query cache never healed it (bug 4); RxDB 17 fixed that.
  const stale = db.pos_orders.find({ selector: { sessionId: session.id } });
  const subscription = stale.$.subscribe();
  await Promise.resolve();
  await sale('missed', session.id, [{ method: 'cash', amountMinor: 4200 }]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await stale.exec()).toHaveLength(1); // RxDB 17 fixed bug 4: the cached query sees the write
  const result = await settled();
  await waitFor(() => expect(result.current.salesCount).toBe(1));
  // The float (10000, from `seed()`) plus the missed sale's cash.
  expect(result.current.expected).toEqual({ cash: 14200 });
  subscription.unsubscribe();
});

it('logs a double-tapped close once', async () => {
  await seed();
  const result = await settled();
  const { closeSession: close } = result.current.actions;
  let closed!: Awaited<ReturnType<typeof close>>[];
  await act(async () => {
    closed = await Promise.all([close({ counted: { cash: 10000 } }), close({ counted: { cash: 10000 } })]);
  });
  expect(closed[1].id).toBe(closed[0].id);
  expect(await db.closures.find().exec()).toHaveLength(1);
  expect(logs.filter((entry) => entry.message === 'Register session closed')).toHaveLength(1);
});

// TallyUI (close-in-flight): `closeSession` stores the session closed before its closure lands,
// so a second close (a tap on the Finish-closing card, say) joins the one in flight.
describe('one close in flight per register', () => {
  /** Holds every closure insert until `release()`, counting them. */
  function holdInserts() {
    const insert = db.closures.insert.bind(db.closures);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const spy = vi.spyOn(db.closures, 'insert').mockImplementation((async (row: Parameters<typeof insert>[0]) => {
      await gate;
      return insert(row);
    }) as typeof insert);
    return { spy, release };
  }
  const closureNumber = async () => (await readRegister(db.register_sessions))?.stores.store?.registers?.register?.last_closure_number ?? 0;

  it.each(['one hook', 'two hook instances'])('two overlapping closes of one register make one closure with one number (%s)', async (mode) => {
    await seed();
    const one = await settled();
    const two = mode === 'one hook' ? one : await settled();
    const before = await closureNumber();
    const { spy, release } = holdInserts();
    const first = one.current.actions.closeSession({ counted: { cash: 10000 } });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    // Not awaiting the first: the joining call's count is ignored.
    const second = two.current.actions.closeSession({ counted: { cash: 12345 } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    let closed!: Awaited<typeof first>[];
    await act(async () => {
      closed = await Promise.all([first, second]);
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(closed[1].id).toBe(closed[0].id);
    expect(closed[1].number).toBe(closed[0].number);
    expect(closed[0].counted).toEqual({ cash: 10000 });
    expect(await db.closures.find().exec()).toHaveLength(1);
    expect(await closureNumber()).toBe(before + 1);
    expect(logs.filter((entry) => entry.message === 'Register session closed')).toHaveLength(1);
  });

  it('closing is true while a close is in flight, and false after', async () => {
    await seed();
    const result = await settled();
    const other = render();
    const elsewhere = render({ registerId: 'elsewhere' });
    expect(result.current.closing).toBe(false);
    const { spy, release } = holdInserts();
    const close = result.current.actions.closeSession({ counted: { cash: 10000 } });
    await waitFor(() => expect(spy).toHaveBeenCalled());
    // The session is already stored closed, its closure held: the state the card used to flash in.
    await waitFor(() => expect(result.current.session?.status).toBe('closed'));
    expect(result.current.closing).toBe(true);
    expect(other.result.current.closing).toBe(true);
    expect(elsewhere.result.current.closing).toBe(false);
    release();
    await act(() => close);
    expect(result.current.closing).toBe(false);
    expect(other.result.current.closing).toBe(false);
  });

  it('a failed close leaves closing false, so the Finish-closing card can show', async () => {
    const session = await seed();
    const result = await settled();
    vi.spyOn(db.closures, 'insert').mockRejectedValueOnce(new Error('killed'));
    await act(async () => {
      await expect(result.current.actions.closeSession({ counted: { cash: 10000 } })).rejects.toThrow('killed');
    });
    await waitFor(() => expect(result.current.session?.status).toBe('closed'));
    expect(result.current.session?.id).toBe(session.id);
    expect(result.current.closing).toBe(false);
    expect(await db.closures.find().exec()).toEqual([]);
  });
});

it('writes the closure once, and a repeated close returns the same closure', async () => {
  const session = await seed('8');
  await sale('sale-1', session.id, [{ method: 'cash', amountMinor: 1500 }, { method: 'external', amountMinor: 500 }]);
  const result = await settled({ labels: { registerName: 'Front', resolveCashierName: (id) => (id === '8' ? 'Alex' : id) } });
  // A retry from the same screen, after the first close re-rendered the hook.
  const { closeSession: close } = result.current.actions;
  let first!: Awaited<ReturnType<typeof close>>;
  let second!: Awaited<ReturnType<typeof close>>;
  await act(async () => {
    first = await close({ counted: { cash: 11500, external: 500 } });
    second = await close({ counted: { cash: 11500, external: 500 } });
  });
  expect(second.toJSON()).toEqual(first.toJSON());
  expect(await db.closures.find().exec()).toHaveLength(1);
  expect(first.toJSON()).toMatchObject({
    number: 1, counted: { cash: 11500, external: 500 }, till_expected: { cash: 11500, external: 500 },
    period_sales_total_minor: 2000, software_version: '1.0.0', order_ids: ['sale-1'],
    breakdowns: { register_name: 'Front', opened_by_name: 'Alex', closed_by_name: 'Pat', approved_by_name: '' },
  });
  const register = await readRegister(db.register_sessions);
  expect(register?.stores.store.registers?.register.perpetual_sales_total_minor).toBe(2000);
});

it('is overdue once the close time passes on the day it opened, and not while counting', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 25, 12, 0));
  const session = await seed();
  const early = await settled({ expectedCloseTime: '13:00' });
  expect(early.current.overdue).toBe(false);
  cleanup();
  vi.setSystemTime(new Date(2026, 8, 25, 13, 1));
  const result = await settled({ expectedCloseTime: '13:00' });
  expect(result.current.overdue).toBe(true);
  await startCounting(db.register_sessions, session.id);
  await waitFor(() => expect(result.current.session?.status).toBe('counting'));
  expect(result.current.overdue).toBe(false);
});

it('a register opened after the close time is due at that time the next day', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 25, 18, 0));
  await seed();
  const opened = await settled({ expectedCloseTime: '17:30' });
  expect(opened.current.overdue).toBe(false);
  cleanup();
  vi.setSystemTime(new Date(2026, 8, 26, 17, 29));
  const before = await settled({ expectedCloseTime: '17:30' });
  expect(before.current.overdue).toBe(false);
  cleanup();
  vi.setSystemTime(new Date(2026, 8, 26, 17, 31));
  const after = await settled({ expectedCloseTime: '17:30' });
  expect(after.current.overdue).toBe(true);
});

it('a register left open overnight stays overdue', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 25, 12, 0));
  await seed();
  cleanup();
  vi.setSystemTime(new Date(2026, 8, 27, 9, 0));
  const result = await settled({ expectedCloseTime: '13:00' });
  expect(result.current.overdue).toBe(true);
});

// ADR-032 (the #156 review): `stampSession`'s check and the app's insert aren't atomic, so a close
// can freeze its closure between them. The sweep makes such an order a late sale, and never
// touches the closure or an order it counts.
describe('the orphan-stamp sweep', () => {
  const lateFacts = () => logs.filter((entry) => (entry.data?.context as { type?: string })?.type === 'register.late-sale');
  const stored = async (id: string) => (await db.pos_orders.storageInstance.findDocumentsById([id], false))[0];
  const storedJson = async (ids: string[]) => Promise.all(ids.map(async (id) => JSON.stringify(await stored(id))));
  const storedClosure = async (id: string) => JSON.stringify((await db.closures.storageInstance.findDocumentsById([id], false))[0]);
  const target = () => ({
    sessions: db.register_sessions, closures: db.closures, orders: db.pos_orders, registerId: 'register',
    register: db.register_sessions, storeKey: 'store',
  });
  const cash = [{ method: 'cash' as const, amountMinor: 1500 }];
  /** A server close, then its closure, frozen from the orders stored by then. */
  async function closedOnServer(id: string) {
    await serverClose(db.register_sessions, id);
    const [session] = await db.register_sessions.storageInstance.findDocumentsById([id], false);
    return writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 10000,
      otherTenders: {}, movements: [], orders: await readFresh(db.pos_orders, {}), softwareVersion: '1.0.0',
    });
  }

  it('leaves a page sale waiting when a later sweep repairs its stamp', async () => {
    const first = await seed();
    await closedOnServer(first.id);
    await seed();
    const result = await settled();
    await act(async () => {
      const order = await sale('page', first.id, [], {
        saleId: 'page', subtotalMinor: 600, totalMinor: 600, serverRefs: { orderId: '42', totalMinor: 600 },
      });
      const applied = applyOrderPayRecord(order.toMutableJSON(), {
        attemptId: 'attempt', saleId: 'page', storeOrderId: '42', currency: 'EUR', paidAt: order.createdAt,
        readTotalMinor: 600, storeTotalMinor: 600, paidMinor: 600, drawerMinor: 600,
        payments: [{ id: 'p1', method: 'cod', amountMinor: 600, drawer: true }],
      }, { registerId: 'register', openSessionId: first.id });
      if (applied.kind !== 'applied') throw new Error(applied.kind);
      await order.incrementalPatch({ payments: applied.order.payments });
      // A second open awaits a full sweep before refusing the already-open session.
      await expect(result.current.actions.openSession(openInput)).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
    });
    expect(await stored('page')).toMatchObject({ lateSessionId: first.id });
    expect(await stored('page')).not.toHaveProperty('sessionId');
  });

  // Revert: drop the sweep on start.
  it('makes a sale stamped before a server close, and stored after its closure, a late sale on the next start', async () => {
    const session = await seed();
    const stamped = await stampSession({ id: 'orphan' } as PosOrder, session.id, db.register_sessions);
    await closedOnServer(session.id); // while the app is closed: the Z freezes without the sale
    await sale('orphan', stamped.sessionId, cash); // then the insert lands
    const frozen = await storedClosure(session.id);
    render(); // the restart
    await waitFor(async () => expect((await stored('orphan'))?.lateSessionId).toBe(session.id));
    expect(await stored('orphan')).not.toHaveProperty('sessionId');
    expect(lateFacts()).toEqual([expect.objectContaining({
      level: 'warn',
      data: expect.objectContaining({ actor: { id: '7', name: '' }, context: { type: 'register.late-sale', orderId: 'orphan', sessionId: session.id, registerId: 'register' } }),
    })]);
    expect(await storedClosure(session.id)).toBe(frozen);
  });

  // Revert: sweep every stamped order of a closed session with a closure, listed or not.
  it('never touches a sale its closure counts: at start, after a close, or on a repeat sweep', async () => {
    const session = await seed();
    await sale('legit', session.id, cash);
    const before = await storedJson(['legit']);
    const result = await settled();
    await act(() => result.current.actions.closeSession({ counted: { cash: 11500 } }));
    expect((await db.closures.findOne(session.id).exec())?.order_ids).toEqual(['legit']);
    expect(await storedJson(['legit'])).toEqual(before);
    expect(await sweepOrphanStamps(target())).toEqual([]);
    cleanup();
    render(); // a restart
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await storedJson(['legit'])).toEqual(before);
    expect(lateFacts()).toEqual([]);
  });

  it("never touches an order whose session's closure isn't written, a late order, or another register's order", async () => {
    const unwrittenClosure = await seed();
    await sale('unclosed', unwrittenClosure.id, cash);
    await serverClose(db.register_sessions, unwrittenClosure.id);
    const closed = await seed();
    await closedOnServer(closed.id);
    await sale('already-late', undefined, cash, { lateSessionId: closed.id });
    const elsewhere = await seed('7', 'other-register');
    await closedOnServer(elsewhere.id);
    await sale('elsewhere', elsewhere.id, cash);
    await sale('orphan', closed.id, cash); // the control: this one is swept
    const untouched = ['unclosed', 'already-late', 'elsewhere'];
    const before = await storedJson(untouched);
    expect(await sweepOrphanStamps(target())).toEqual(['orphan']);
    expect(await storedJson(untouched)).toEqual(before);
    expect(lateFacts()).toHaveLength(1);
  });

  it('patches an orphan once, with one fact, however many sweeps run', async () => {
    const session = await seed();
    await closedOnServer(session.id);
    await sale('orphan', session.id, cash);
    const runs = await Promise.all([sweepOrphanStamps(target()), sweepOrphanStamps(target())]);
    expect(runs.flat()).toEqual(['orphan']);
    expect(await sweepOrphanStamps(target())).toEqual([]);
    expect(await stored('orphan')).toMatchObject({ lateSessionId: session.id });
    expect(lateFacts()).toHaveLength(1);
  });

  it('sweeps a sale stored after the close read its orders, before that close returns', async () => {
    const session = await seed();
    const stamped = await stampSession({ id: 'raced' } as PosOrder, session.id, db.register_sessions);
    const result = await settled();
    // The insert lands after `writeClosure` read the orders, just before its closure row.
    const insert = db.closures.insert.bind(db.closures);
    vi.spyOn(db.closures, 'insert').mockImplementationOnce((async (row: Parameters<typeof insert>[0]) => {
      await sale('raced', stamped.sessionId, cash);
      return insert(row);
    }) as typeof insert);
    let closure!: Awaited<ReturnType<typeof result.current.actions.closeSession>>;
    await act(async () => {
      closure = await result.current.actions.closeSession({ counted: { cash: 10000 } });
    });
    expect(closure.order_ids).toEqual([]);
    expect(await stored('raced')).toMatchObject({ lateSessionId: session.id });
    expect(await stored('raced')).not.toHaveProperty('sessionId');
    expect(lateFacts()).toHaveLength(1);
  });

  // TallyUI (the #158 follow-ups): bounded by `swept_closure_ids` on the register document, so a
  // closure past the grace and already checked costs no `pos_orders` query. Revert: drop the
  // swept-set filter (sweep every closure every time).
  it('queries pos_orders only for a closure past the grace it has not swept before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = await seed();
    await closedOnServer(first.id);
    await sale('orphan-1', first.id, cash);
    expect(await sweepOrphanStamps(target())).toEqual(['orphan-1']); // within the grace: unswept still
    vi.setSystemTime(Date.now() + SWEEP_GRACE_MS + 1); // first's closure is now past the grace
    expect(await sweepOrphanStamps(target())).toEqual([]); // this sweep marks it swept
    const second = await seed();
    await closedOnServer(second.id);
    await sale('orphan-2', second.id, cash);
    const query = vi.spyOn(db.pos_orders.storageInstance, 'query');
    // first's closure costs nothing (swept); second's is new, so it is queried, but is still
    // within its own grace and so stays unswept.
    expect(await sweepOrphanStamps(target())).toEqual(['orphan-2']);
    expect(query).toHaveBeenCalledTimes(1);
    query.mockClear();
    vi.setSystemTime(Date.now() + SWEEP_GRACE_MS + 1); // second's closure is now past the grace too
    expect(await sweepOrphanStamps(target())).toEqual([]); // this sweep marks it swept
    query.mockClear();
    expect(await sweepOrphanStamps(target())).toEqual([]); // both closures are swept and past the grace
    expect(query).not.toHaveBeenCalled();
  });

  // TallyUI (the #158 follow-ups): a crash between the patch and the swept-set write (never here:
  // the write is the last step) leaves the next sweep re-checking that closure; the patch is
  // idempotent, so it patches nothing twice and logs no second fact. Revert: write the swept set
  // before the patch loop.
  it('re-checks a closure after a crash before the swept-set write, without patching twice', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const session = await seed();
    await closedOnServer(session.id);
    await sale('crash-orphan', session.id, cash);
    vi.setSystemTime(Date.now() + SWEEP_GRACE_MS + 1); // past the grace: this sweep tries to mark it swept
    const getLocal = db.register_sessions.getLocal.bind(db.register_sessions);
    let calls = 0;
    vi.spyOn(db.register_sessions, 'getLocal').mockImplementation((async (id: string) => {
      calls += 1;
      if (calls === 2) throw new Error('killed'); // the second call is markClosuresSwept's write
      return getLocal(id);
    }) as typeof getLocal);
    await expect(sweepOrphanStamps(target())).rejects.toThrow('killed');
    vi.restoreAllMocks();
    expect(await stored('crash-orphan')).toMatchObject({ lateSessionId: session.id });
    expect(lateFacts()).toHaveLength(1);
    expect(await sweepOrphanStamps(target())).toEqual([]); // re-checked, patched nothing twice
    expect(lateFacts()).toHaveLength(1);
  });

  // TallyUI (the #158 follow-ups): `closeSession` awaits its own sweep, however slow, before its
  // promise resolves. Revert: drop `await sweep()` in `closeSession`.
  it("closeSession awaits its own sweep before its promise resolves", async () => {
    const session = await seed();
    const stamped = await stampSession({ id: 'slow' } as PosOrder, session.id, db.register_sessions);
    const result = await settled();
    const insert = db.closures.insert.bind(db.closures);
    vi.spyOn(db.closures, 'insert').mockImplementationOnce((async (row: Parameters<typeof insert>[0]) => {
      await sale('slow', stamped.sessionId, cash);
      return insert(row);
    }) as typeof insert);
    const findOne = db.pos_orders.findOne.bind(db.pos_orders);
    vi.spyOn(db.pos_orders, 'findOne').mockImplementation(((id: string) => {
      const query = findOne(id);
      if (id !== 'slow') return query;
      const exec = query.exec.bind(query);
      query.exec = (() => new Promise((resolve) => setTimeout(() => resolve(exec()), 20))) as typeof query.exec;
      return query;
    }) as typeof findOne);
    await act(async () => {
      await result.current.actions.closeSession({ counted: { cash: 10000 } });
    });
    // Checked the instant closeSession's promise resolves, with no waitFor: a dropped `await`
    // would let this run before the delayed patch lands.
    expect(await stored('slow')).toMatchObject({ lateSessionId: session.id });
  });

  // TallyUI (the #158 follow-ups, the hole the bound left open): a closure isn't marked swept
  // until it is past the grace, so an insert racing the close that lands only after the post-close
  // sweep already ran and found nothing is still caught by the next sweep. Revert: mark closures
  // swept immediately, with no grace.
  it('catches an order whose insert lands only after the post-close sweep already ran and found nothing', async () => {
    const session = await seed();
    const stamped = await stampSession({ id: 'race' } as PosOrder, session.id, db.register_sessions);
    await closedOnServer(session.id); // the closure freezes with no orders
    expect(await sweepOrphanStamps(target())).toEqual([]); // the post-close sweep: finds nothing, marks nothing
    await sale('race', stamped.sessionId, cash); // the insert lands only now
    expect(await sweepOrphanStamps(target())).toEqual(['race']); // still unswept: the next sweep catches it
    expect(await stored('race')).toMatchObject({ lateSessionId: session.id });
  });

  // TallyUI (the #158 follow-ups): past the grace the closure joins the set, and the bounded,
  // fast-path sweep then skips it with no query; but a save that hangs longer than the grace and
  // lands only after that still reaches the till, and the next app start's full sweep, which
  // ignores the set, still catches it. Revert: make the start sweep honour the set.
  it("the app start's full sweep still catches a save that hung past the grace and landed after its closure was marked swept", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const session = await seed();
    const stamped = await stampSession({ id: 'hung' } as PosOrder, session.id, db.register_sessions);
    await closedOnServer(session.id);
    vi.setSystemTime(Date.now() + SWEEP_GRACE_MS + 1); // past the grace
    expect(await sweepOrphanStamps(target())).toEqual([]); // this sweep marks the closure swept
    const query = vi.spyOn(db.pos_orders.storageInstance, 'query');
    expect(await sweepOrphanStamps(target())).toEqual([]); // the fast path skips a swept closure: no query
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
    await sale('hung', stamped.sessionId, cash); // the hung save's insert lands only now
    render(); // the app start: a full sweep, ignoring the set
    await waitFor(async () => expect((await stored('hung'))?.lateSessionId).toBe(session.id));
  });
});

it.each([
  ['P9', 'carries an answer received between sessions exactly once'],
  ['P10', 'recovers a failed opening stamp at close'],
  ['P11', 'counts a current card without a carried list'],
  ['P12', 'counts both cards and lists only the earlier one'],
  ['P13', 'does not count the original taking again after confirmation'],
])('%s %s', async tc => {
  const { result } = render();
  await waitFor(() => expect(result.current.loading).toBe(false));
  const open = async () => {
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession(openInput)).id; });
    await waitFor(() => expect(result.current.session?.id).toBe(id));
    return id;
  };
  const stored = async (id: string) => (await db.closures.storageInstance.findDocumentsById([id], false))[0];
  const close = async (id: string) => {
    await act(() => result.current.actions.startCounting());
    await waitFor(() => expect(result.current.session?.status).toBe('counting'));
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
    await waitFor(() => expect(result.current.session).toBeNull());
    return stored(id);
  };
  const uncertain = (id: string): Partial<PosOrder> => ({ syncStatus: 'applied', warnings: [
    { code: 'payment_capture_uncertain', clientPaymentId: id + '-payment-0', paymentIntentId: 'pi_' + id },
  ] });
  const own = async (id: string) => {
    await act(async () => {
      await sale('own', id, [{ method: 'external', amountMinor: 200 }], { ...uncertain('own'), toCheckSessionId: id });
    });
  };
  if (tc === 'P11') {
    const t = await open();
    await own(t);
    expect((await close(t)).breakdowns.cards_to_check).toStrictEqual({ count: 1, amount_minor: 200 });
    return;
  }
  const s = await open();
  await act(async () => { await sale('earlier', s, [{ method: 'external', amountMinor: 600 }]); });
  const original = await close(s);
  expect(original.till_expected).toMatchObject({ external: 600 });
  expect(original.breakdowns.left_out).toEqual({ order_ids: [], payment_ids: [] });
  const order = () => db.pos_orders.findOne('earlier').exec(true);
  await act(async () => { await (await order()).incrementalPatch(uncertain('earlier')); });
  expect((await order()).toCheckSessionId).toBeUndefined();
  let refused = 0;
  if (tc === 'P10') {
    const doc = await order();
    const modify = doc.incrementalModify.bind(doc);
    vi.spyOn(doc, 'incrementalModify').mockImplementation(async (change) => {
      if (refused === 0) { refused += 1; throw new Error('stamp failed'); }
      return modify(change);
    });
  }
  const t = await open();
  expect(refused).toBe(tc === 'P10' ? 1 : 0);
  expect((await order()).toCheckSessionId).toBe(tc === 'P10' ? undefined : t);
  if (tc === 'P12') await own(t);
  const receiving = await close(t);
  expect((await order()).toCheckSessionId).toBe(t);
  expect(receiving.breakdowns.cards_to_check).toStrictEqual({
    count: tc === 'P12' ? 2 : 1, amount_minor: tc === 'P12' ? 800 : 600,
    carried: [{ order_id: 'earlier', payment_id: 'earlier-payment-0', session_id: s,
      closure_number: original.number, closed_at: original.closed_at, amount_minor: 600 }],
  });
  expect(await stored(s)).toStrictEqual(original);
  if (tc !== 'P9' && tc !== 'P13') return;
  const u = await open();
  if (tc === 'P13') {
    const at = new Date().toISOString();
    await act(async () => {
      await (await order()).incrementalPatch({ paymentOutcomes: [{ paymentId: 'earlier-payment-0', state: 'captured', at }], captureChangedAt: at });
    });
  }
  const next = await close(u);
  expect(next.breakdowns).not.toHaveProperty('cards_to_check');
  expect(next.breakdowns).not.toHaveProperty('late_card_payments');
  expect(next.till_expected).toEqual({ cash: 10000 });
  expect(next.period_sales_total_minor).toBe(0);
});

describe("the store's currency and running totals (#3335)", () => {
  const all = { lastClosureNumber: 41, perpetualSalesTotalMinor: 500000, perpetualRefundsTotalMinor: 2000 };
  const info = (id: string, more: Partial<RegisterInfo> = {}): RegisterInfo => ({ id, name: 'Front', storeId: '1', ...more });
  const bind = (row: RegisterInfo) => bindRegister(db.register_sessions, 'store', row);
  const bucket = async (id: string) => (await readRegister(db.register_sessions))?.stores.store?.registers?.[id];
  const ledger = async () => (await readFresh(db.register_commands, { selector: {} })).sort((a, b) => a.seq - b.seq);
  const on = (id: string, more: Partial<UseRegisterSessionOptions> = {}) =>
    ({ commands: db.register_commands, capabilities: { orderCreate: 1 as const, register: 2 }, registerId: id, ...more });
  const shown = async (more: Partial<UseRegisterSessionOptions>) => {
    const view = render(more);
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return view;
  };
  type View = Awaited<ReturnType<typeof shown>>;
  const open = async ({ result }: View) => {
    let id = '';
    await act(async () => { id = (await result.current.actions.openSession(openInput)).id; });
    await waitFor(() => expect(result.current.session?.id).toBe(id));
    return id;
  };
  const sell = (id: string, name = 'till-1') => act(async () => { await sale(`sale-${name}`, id, [{ method: 'cash', amountMinor: 1500 }], { syncStatus: 'applied' }); });
  const close = async ({ result }: View, id: string) => {
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 11500 } }); });
    await waitFor(async () => expect((await ledger()).map(({ key }) => key)).toContain(`closure.submit:${id}`));
    return (await db.closures.findOne(id).exec(true)).toJSON();
  };
  /** One day's opening, sale and close, and all it stored and queued, with this run's ids named. `midway` is given to the hook once the session is open. */
  const day = async (registerId: string, more: Partial<UseRegisterSessionOptions> = {}, midway = more) => {
    const view = await shown(on(registerId, more));
    const id = await open(view);
    view.rerender(options(on(registerId, midway)));
    const during = { refused: view.result.current.registerRefused, unused: view.result.current.storeTotalsUnused };
    await sell(id, registerId);
    const report = await close(view, id);
    const facts = { session: (await db.register_sessions.findOne(id).exec(true)).toJSON(), report, register: await bucket(registerId),
      commands: (await ledger()).filter((row) => row.registerId === registerId).map(({ key, type, version, payload }) => ({ key, type, version, payload })) };
    const stored = JSON.parse(JSON.stringify(facts).replaceAll(id, 'S').replaceAll(registerId, 'R')
      .replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g, 'U'));
    return { view, during, stored };
  };
  /** The date only: RxDB and the hook keep their timers. */
  const noon = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-09-16T12:00:00.000Z')); };
  const numbers = (value: unknown, from: number, to: number) =>
    JSON.parse(JSON.stringify(value).replace(new RegExp(`"(number|last_closure_number)":${from}\\b`, 'g'), `"$1":${to}`));

  it("R2 a till already bound to a register of another currency does not open: nothing is stored or queued", async () => {
    await bind(info('till-1', { counters: all }));
    const { result } = await shown(on('till-1', { storeRegister: info('till-1', { currencyMismatch: 'other' }) }));
    // The command queue's own start, written when the till starts, as today.
    await waitFor(async () => expect((await bucket('till-1'))?.commands_since).toBeDefined());
    const before = await readRegister(db.register_sessions);
    expect(result.current).toMatchObject({ registerRefused: true, storeTotalsUnused: false });
    await act(async () => { await expect(result.current.actions.openSession(openInput)).rejects.toBeInstanceOf(RegisterOtherCurrencyError); });
    expect(await readFresh(db.register_sessions, { selector: {} })).toStrictEqual([]);
    expect(await ledger()).toStrictEqual([]);
    expect(await readRegister(db.register_sessions)).toStrictEqual(before);
  });

  it('R2 a row of another register is ignored', async () => {
    const view = await shown(on('till-1', { storeRegister: info('till-2', { currencyMismatch: 'other' }) }));
    expect(view.result.current.registerRefused).toBe(false);
    await open(view);
  });

  const mixed = (id: string) => info(id, { currencyMismatch: 'other' });
  const refund = (sessionId: string): PosRefund => ({ id: 'r', commandId: 'r', orderId: 'sale', sessionId, registerId: 'till-1', status: 'applied',
    createdAt: '2026-12-20T11:00:00.000Z', updatedAt: '2026-12-20T11:00:00.000Z', result: { byMethod: { cash: 500 }, totalMinor: 500, refunds: [] },
    envelope: { payload: {} } as PosRefund['envelope'] });

  it.each([[false, 'no refund to answer for'], [true, 'a late refund answer']])(
    'F15 the row turns to another currency while the opening waits (late refund %s): refused, with nothing written', async (late) => {
      await bind(info('till-1'));
      if (late) {
        await db.register_sessions.insert({ id: 'B', register_id: 'till-1', status: 'superseded', opened_at_gmt: '2026-12-20T08:00:00.000Z', counted_float_minor: 0 });
        await db.pos_refunds.insert(refund('B'));
      }
      const props = (row: RegisterInfo) => on('till-1', { refunds: db.pos_refunds, storeRegister: row });
      const view = await shown(props(info('till-1')));
      expect(view.result.current.unlistedRefunds).toHaveLength(late ? 1 : 0);
      const stored = async () => [await readFresh(db.register_sessions, { selector: {} }), await readFresh(db.pos_refunds, { selector: {} }), await ledger()];
      const before = await stored();
      // The opening's read of the orders waits until the row has changed.
      const { storageInstance } = db.pos_orders, query = storageInstance.query.bind(storageInstance);
      let go = () => {};
      const gate = new Promise<void>((resolve) => { go = resolve; });
      const held = vi.spyOn(storageInstance, 'query').mockImplementation(async (...args) => { await gate; return query(...args); });
      const refused = expect(view.result.current.actions.openSession({ ...openInput,
        ...(late ? { lateRefunds: [{ refundId: 'r', cashMinor: 500, answer: 'not_yet' as const }] } : {}) })).rejects.toBeInstanceOf(RegisterOtherCurrencyError);
      await waitFor(() => expect(held).toHaveBeenCalled());
      view.rerender(options(props(mixed('till-1'))));
      await act(async () => { go(); await refused; });
      expect(await stored()).toStrictEqual(before);
    });

  it('F15 actions kept from before a register switch are refused by their own register, not by the new one', async () => {
    await bind(info('till-1'));
    await bind(info('till-2'));
    const view = await shown(on('till-1', { storeRegister: mixed('till-1') }));
    const first = view.result.current.actions;
    view.rerender(options(on('till-2', { storeRegister: info('till-2') })));
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    await act(async () => { await expect(first.openSession(openInput)).rejects.toBeInstanceOf(RegisterOtherCurrencyError); });
    const own = view.result.current.actions;
    view.rerender(options(on('till-1', { storeRegister: mixed('till-1') })));
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    await act(async () => { expect(await own.openSession(openInput)).toMatchObject({ register_id: 'till-2', status: 'open' }); });
  });

  it('F15 a register last seen in another currency stays refused when its row is no longer given', async () => {
    await bind(info('till-1'));
    const view = await shown(on('till-1', { storeRegister: mixed('till-1') }));
    view.rerender(options(on('till-1')));
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    await act(async () => { await expect(view.result.current.actions.openSession(openInput)).rejects.toBeInstanceOf(RegisterOtherCurrencyError); });
    expect(await readFresh(db.register_sessions, { selector: {} })).toStrictEqual([]);
  });

  it.each([['cashier', { id: '7', name: 'Pat' }], ['manager', { id: '1', name: 'Max' }]])(
    "R2b a currency that is not known, as a %s: the day is as without it, but for the store's number", async (_, who) => {
      noon();
      await bind(info('till-1'));
      const plain = await day('till-1', { actor: who });
      const row = info('till-2', { counters: { lastClosureNumber: 41 }, currencyMismatch: 'unknown' });
      await bind(row);
      const read = vi.fn(async () => all);
      const { view, during, stored } = await day('till-2', { actor: who, storeRegister: row, readStoreTotals: read });
      expect(plain.during).toStrictEqual({ refused: false, unused: false });
      expect(during).toStrictEqual({ refused: false, unused: true });
      expect(view.result.current).toMatchObject({ registerRefused: false, storeTotalsUnused: true });
      expect([plain.stored.report.number, stored.report.number]).toStrictEqual([1, 42]);
      expect(numbers(stored, 42, 1)).toStrictEqual(plain.stored);
      expect(read).not.toHaveBeenCalled();
    });

  it('R3 another currency found while a session is open: it sells and closes as today, and the next opening is refused', async () => {
    noon();
    await bind(info('till-1'));
    const plain = await day('till-1');
    await bind(info('till-2'));
    const { view, during, stored } = await day('till-2', {}, { storeRegister: info('till-2', { currencyMismatch: 'other' }) });
    expect(during.refused).toBe(false);
    expect(stored).toStrictEqual(plain.stored);
    await waitFor(() => expect(view.result.current.registerRefused).toBe(true));
    const before = await ledger();
    await act(async () => { await expect(view.result.current.actions.openSession(openInput)).rejects.toBeInstanceOf(RegisterOtherCurrencyError); });
    expect(await ledger()).toStrictEqual(before);
  });

  it('R4 one currency: what a day stores and queues is what it was before (literals from aa66b8e4c, with the empty clock answer of schema 4)', async () => {
    noon();
    const row = info('till-1', { counters: all });
    await bind(row);
    const read = vi.fn(async () => all);
    const { view, stored } = await day('till-1', { storeRegister: row, readStoreTotals: read });
    expect(stored).toStrictEqual({
      session: {
        id: 'S', register_id: 'R', store_key: 'store', status: 'closed', opened_at_gmt: '2026-09-16T12:00:00.000Z', opened_by: '7', business_day: '2026-09-16',
        expected_float_minor: null, counted_float_minor: 10000, opening_counted_minor: null, opening_held_minor: null, opening_held_order_ids: null,
        opening_variance_minor: null, approval_required: false, approver_token: null, closed_without: null, count_note: null, pending_status: 'closed',
        server_expected: null, server_sales_count: null, server_session_id: null, server_status: null, status_at: '2026-09-16T12:00:00.000Z',
        counted: { cash: 11500 }, closed_by: '7', closure_id: 'S', closed_at_gmt: '2026-09-16T12:00:00.000Z', opening_clock: null,
      },
      report: {
        id: 'S', session_id: 'S', register_id: 'R', store_key: 'store', number: 42, opened_at: '2026-09-16T12:00:00.000Z', business_day: '2026-09-16', closed_by: '7',
        closed_at: '2026-09-16T12:00:00.000Z', till_expected: { cash: 11500 }, expected: { cash: 11500 }, counted: { cash: 11500 }, variance: { cash: 0 },
        period_sales_total_minor: 1500, period_refunds_total_minor: 0, perpetual_sales_total_minor: 501500, perpetual_refunds_total_minor: 2000, unsynced_count: 0,
        unsynced_total_minor: 0, software_version: '1.0.0', printed_at: null, print_count: 0,
        breakdowns: {
          register_name: '', closed_by_name: 'Pat', opened_by_name: 'Pat', approved_by_name: '', opened_by: '7', approved_by: null,
          payment_methods: { cash: { sales_minor: 1500, refunds_minor: 0 } }, held_payments: [], left_out: { order_ids: [], payment_ids: [] }, tax_rates: {},
          opening_float: { expected_minor: null, counted_minor: 10000, variance_minor: null }, movements: [], transaction_count: 1, items_sold: 0, refund_count: 0,
          cashiers: [{ id: '7', name: '7' }],
        },
        order_ids: ['sale-R'], movement_ids: [], number_retried: false, server_closure_id: null,
      },
      register: {
        last_closure_number: 42, perpetual_sales_total_minor: 501500, perpetual_refunds_total_minor: 2000, commands_since: '2026-09-16T12:00:00.000Z',
        closure_reservation: {
          row: {
            id: 'S', session_id: 'S', register_id: 'R', store_key: 'store', number: 42, opened_at: '2026-09-16T12:00:00.000Z', business_day: '2026-09-16',
            closed_by: '7', closed_at: '2026-09-16T12:00:00.000Z', till_expected: { cash: 11500 }, expected: { cash: 11500 }, counted: { cash: 11500 },
            variance: { cash: 0 }, period_sales_total_minor: 1500, period_refunds_total_minor: 0, perpetual_sales_total_minor: 501500,
            perpetual_refunds_total_minor: 2000, unsynced_count: 0, unsynced_total_minor: 0, software_version: '1.0.0', printed_at: null, print_count: 0,
            breakdowns: {
              register_name: '', closed_by_name: 'Pat', opened_by_name: 'Pat', approved_by_name: '', opened_by: '7', approved_by: null,
              payment_methods: { cash: { sales_minor: 1500, refunds_minor: 0 } }, held_payments: [], left_out: { order_ids: [], payment_ids: [] }, tax_rates: {},
              opening_float: { expected_minor: null, counted_minor: 10000, variance_minor: null }, movements: [], transaction_count: 1, items_sold: 0,
              refund_count: 0, cashiers: [{ id: '7', name: '7' }],
            },
            order_ids: ['sale-R'], movement_ids: [],
          },
          applied: true,
        },
        counters_started_at: '2026-09-16T12:00:00.000Z',
      },
      commands: [
        {
          key: 'session.open:S', type: 'register.session.open', version: 2,
          payload: {
            sessionId: 'S', registerId: 'R', openedAt: '2026-09-16T12:00:00.000Z', countedFloatMinor: 10000, storeKey: 'store', businessDay: '2026-09-16',
            openedBy: '7',
          },
        },
        {
          key: 'session.transition:S:closed:2026-09-16T12:00:00.000Z', type: 'register.session.transition', version: 1,
          payload: { sessionId: 'S', status: 'closed', at: '2026-09-16T12:00:00.000Z', counted: { cash: 11500 }, closedBy: '7' },
        },
        {
          key: 'closure.submit:S', type: 'register.closure.submit', version: 1,
          payload: {
            closureId: 'S', sessionId: 'S', registerId: 'R', number: 42, openedAt: '2026-09-16T12:00:00.000Z', closedAt: '2026-09-16T12:00:00.000Z',
            businessDay: '2026-09-16', closedBy: '7', tillExpected: { cash: 11500 }, counted: { cash: 11500 }, periodSalesTotalMinor: 1500,
            periodRefundsTotalMinor: 0, perpetualSalesTotalMinor: 501500, perpetualRefundsTotalMinor: 2000, unsyncedCount: 0, unsyncedTotalMinor: 0,
            softwareVersion: '1.0.0', orderIds: ['sale-R'], movementIds: [],
          },
        },
      ],
    });
    expect(view.result.current).toMatchObject({ registerRefused: false, storeTotalsUnused: false });
    const after = await bucket('till-1');
    expect(after).toMatchObject({ last_closure_number: 42 });
    await bind(info('till-1'));
    expect(await bucket('till-1')).toStrictEqual(after);
    expect(read).not.toHaveBeenCalled();
  });

  describe('R4b a row without totals', () => {
    const row = info('till-1', { counters: { lastClosureNumber: 41 } });
    const raised = { last_closure_number: 41, perpetual_sales_total_minor: 500000, perpetual_refunds_total_minor: 2000 };
    /** The store answers when told to. */
    const waiting = () => {
      const answers: ((counters?: RegisterInfo['counters']) => void)[] = [];
      return { answers, read: vi.fn((_id: string) => new Promise<RegisterInfo['counters']>((resolve) => { answers.push(resolve); })) };
    };
    const answer = (resolve: (counters?: RegisterInfo['counters']) => void, counters?: RegisterInfo['counters']) =>
      act(async () => { resolve(counters); await new Promise((done) => setTimeout(done, 30)); });

    it("R4b the session opens while the read is pending; answered before the first sale, the close goes on from the store's totals", async () => {
      await bind(row);
      const { read, answers } = waiting();
      const view = await shown(on('till-1', { storeRegister: row, readStoreTotals: read }));
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      expect(read).toHaveBeenCalledWith('till-1');
      const id = await open(view);
      // One run at a time: the opening's own request waits for the first.
      expect(read).toHaveBeenCalledTimes(1);
      await answer(answers[0], all);
      expect(await bucket('till-1')).toMatchObject(raised);
      await sell(id);
      expect(await close(view, id)).toMatchObject({ number: 42, perpetual_sales_total_minor: 501500, perpetual_refunds_total_minor: 2000 });
    });

    it("R4b answered after the first sale, the close carries the till's own, and the read is asked again after it", async () => {
      await bind(row);
      const { read, answers } = waiting();
      const view = await shown(on('till-1', { storeRegister: row, readStoreTotals: read }));
      const id = await open(view);
      await sell(id);
      await answer(answers[0], all);
      await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      await answer(answers[1], all);
      expect(await bucket('till-1')).toStrictEqual({ commands_since: expect.any(String), last_closure_number: 41 });
      expect(await close(view, id)).toMatchObject({ number: 42, perpetual_sales_total_minor: 1500, perpetual_refunds_total_minor: 0 });
      await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
      await answer(answers[2], all);
      expect(await bucket('till-1')).toMatchObject({ ...raised, last_closure_number: 42 });
    });

    it("F16 answered after a refund and no sale, the till's own totals stay", async () => {
      await bind(row);
      const { read, answers } = waiting();
      const view = await shown(on('till-1', { storeRegister: row, readStoreTotals: read, refunds: db.pos_refunds }));
      const id = await open(view);
      await act(async () => { await db.pos_refunds.insert(refund(id)); });
      await answer(answers[0], all);
      expect(await bucket('till-1')).toStrictEqual({ commands_since: expect.any(String), last_closure_number: 41 });
    });

    it('F17 another number on the row asks again; the same number on a new row does not', async () => {
      await bind(row);
      const read = vi.fn(async () => undefined);
      const props = (lastClosureNumber: number) => on('till-1', { storeRegister: info('till-1', { counters: { lastClosureNumber } }), readStoreTotals: read });
      const view = await shown(props(41));
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      const again = async (number: number) => { view.rerender(options(props(number))); await act(async () => { await new Promise((done) => setTimeout(done, 30)); }); };
      await again(41);
      expect(read).toHaveBeenCalledTimes(1);
      await again(42);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it('R4b a read that throws: no notice and no failed opening', async () => {
      await bind(row);
      const read = vi.fn(async () => { throw new Error('offline'); });
      const view = await shown(on('till-1', { storeRegister: row, readStoreTotals: read }));
      await waitFor(() => expect(read).toHaveBeenCalled());
      const id = await open(view);
      expect(view.result.current).toMatchObject({ registerRefused: false, storeTotalsUnused: false });
      expect(logs.filter(({ level }) => level === 'error')).toStrictEqual([]);
      await sell(id);
      expect(await close(view, id)).toMatchObject({ number: 42, perpetual_sales_total_minor: 1500 });
    });

    it("R4b a register switched while the read is pending: only the first one's counters change", async () => {
      await bind(row);
      const { read, answers } = waiting();
      const view = await shown(on('till-1', { storeRegister: row, readStoreTotals: read }));
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      await bind(info('till-2', { counters: { lastClosureNumber: 7 } }));
      view.rerender(options(on('till-2')));
      await waitFor(() => expect(view.result.current.loading).toBe(false));
      await answer(answers[0], all);
      expect(await bucket('till-1')).toMatchObject(raised);
      expect(await bucket('till-2')).toStrictEqual({ commands_since: expect.any(String), last_closure_number: 7 });
      expect(read).toHaveBeenCalledTimes(1);
    });
  });
});
