// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegisterInfo } from '@tallyui/core';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { readFresh } from '../rxdb';
import { markOtherSession } from '../pos-order/other-session';
import { abandonSession, adoptRegisterResults, adoptStoreTotals, closureApprovalStatus, isLiveAtStore, reapproveClosure, RegisterReapproveError,
  takeOverSession } from './register-adoption';
import { reconcileRegisterCommands, registerCommandCollection, type RegisterCommand, type RegisterCommandCollection } from './register-commands';
import { adoptStoreCounters, advancePerpetual, ensureRegister, mintClosureNumber, readRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type Closure, type RegisterSession } from './schemas';
import { closeSession, openSession, recordMovement, startCounting, writeClosure, RegisterSessionRequiredError, RegisterTakeOverError,
  type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection } from './session-store';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { uuidv7 } from '../pos-order/uuidv7';
import { addPosRefundCollection } from '../refund/open';
import type { PosRefund, PosRefundCollection } from '../refund/pos-refund';

describe('adoptRegisterResults', () => {
  let db: RxDatabase<{
    register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
    closures: ClosureCollection; register_commands: RegisterCommandCollection;
  }>;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `adoption${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
      closures: { schema: closureSchema }, register_commands: registerCommandCollection() });
    await ensureRegister(db.register_sessions, 'web');
  });
  afterEach(async () => { await db.remove(); });
  const open = () => openSession(db.register_sessions, { registerId: 'register', expectedFloatMinor: 10000,
    countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 28 } });
  const reconcile = () => reconcileRegisterCommands({ commands: db.register_commands, sessions: db.register_sessions,
    movements: db.cash_movements, closures: db.closures, host: db.register_sessions, storeKey: 'store', registerId: 'register' });
  const adopt = () => adoptRegisterResults({ commands: db.register_commands, sessions: db.register_sessions, registerId: 'register' });
  const command = (id: string) => db.register_commands.findOne(`session.open:${id}`).exec(true);
  const stored = async (id: string) => (await db.register_sessions.storageInstance.findDocumentsById([id], false))[0];
  const refused = { syncStatus: 'rejected' as const, error: { code: 'register_session_already_open', message: 'Already open' } };
  const now = '2026-10-06T12:00:00.000Z';
  const takeOver = (sessionId: string) => takeOverSession({ commands: db.register_commands, sessions: db.register_sessions, sessionId, now, registerContract: 2 });
  const abandon = (sessionId: string) => abandonSession({ commands: db.register_commands, sessions: db.register_sessions, sessionId, now });
  const conflict = async (sessionId: string) => {
    await reconcile();
    await (await command(sessionId)).incrementalPatch({ ...refused, error: { ...refused.error, data: { sessionId: 'other' } } });
    await adopt();
  };

  it('take over refuses below register contract 2 and writes nothing', async () => {
    const session = await open();
    await conflict(session.id);
    const beforeCommand = (await command(session.id)).toJSON();
    const beforeSession = await stored(session.id);
    for (const contract of [{ registerContract: 1 }, { registerContract: 0 }, {}]) {
      const attempt = takeOverSession({ commands: db.register_commands, sessions: db.register_sessions,
        sessionId: session.id, now, ...contract });
      await expect(attempt).rejects.toBeInstanceOf(RegisterTakeOverError);
      await expect(attempt).rejects.toMatchObject({ code: 'REGISTER_TAKEOVER_UNSUPPORTED' });
    }
    expect((await command(session.id)).toJSON()).toStrictEqual(beforeCommand);
    expect(beforeCommand).toMatchObject({ syncStatus: 'rejected', error: { code: 'register_session_already_open' } });
    expect(await stored(session.id)).toStrictEqual(beforeSession);
    expect(beforeSession.status).toBe('conflict');
    await takeOver(session.id);
    expect((await command(session.id)).syncStatus).toBe('pending');
  });

  it('N11: take over refuses at register contract 5 with registerTakeOver false and writes nothing', async () => {
    const session = await open();
    await conflict(session.id);
    const beforeCommand = (await command(session.id)).toJSON();
    const beforeSession = await stored(session.id);
    const attempt = takeOverSession({ commands: db.register_commands, sessions: db.register_sessions,
      sessionId: session.id, now, registerContract: 5, registerTakeOver: false });
    await expect(attempt).rejects.toBeInstanceOf(RegisterTakeOverError);
    await expect(attempt).rejects.toMatchObject({ code: 'REGISTER_TAKEOVER_UNSUPPORTED' });
    expect((await command(session.id)).toJSON()).toStrictEqual(beforeCommand);
    expect(await stored(session.id)).toStrictEqual(beforeSession);
    expect(beforeSession.status).toBe('conflict');
  });

  it('take over requeues the refused open in its ledger place with a new command id, version 2 and supersedes, and keeps the session in conflict', async () => {
    const s = await open();
    await conflict(s.id);
    const before = (await command(s.id)).toJSON();
    const session = await stored(s.id);
    await takeOver(s.id);
    const after = (await command(s.id)).toJSON();
    expect(after).toMatchObject({ key: before.key, seq: before.seq, version: 2, syncStatus: 'pending', updatedAt: now,
      payload: { ...before.payload, sessionId: s.id, supersedes: 'other' } });
    expect(after.commandId).not.toBe(before.commandId);
    expect(after).not.toHaveProperty('error');
    expect(await stored(s.id)).toStrictEqual(session);
    expect(session.status).toBe('conflict');
    await expect(takeOver(s.id)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    expect((await command(s.id)).toJSON()).toStrictEqual(after);
  });

  it('take over at register contract 3 requeues the refused open as version 3 with supersedes (#1105)', async () => {
    const s = await open();
    await conflict(s.id);
    const before = (await command(s.id)).toJSON();
    await takeOverSession({ commands: db.register_commands, sessions: db.register_sessions, sessionId: s.id, now, registerContract: 3 });
    const after = (await command(s.id)).toJSON();
    expect(after).toMatchObject({ key: before.key, seq: before.seq, version: 3, syncStatus: 'pending', updatedAt: now,
      payload: { ...before.payload, sessionId: s.id, supersedes: 'other' } });
    expect(after.commandId).not.toBe(before.commandId);
    expect(after).not.toHaveProperty('error');
  });

  it('take over refused a second time stays in conflict with the new data', async () => {
    const s = await open();
    await conflict(s.id);
    const firstId = (await command(s.id)).commandId;
    await takeOver(s.id);
    const secondId = (await command(s.id)).commandId;
    await (await command(s.id)).incrementalPatch({ ...refused, error: { ...refused.error,
      data: { sessionId: 'other-2', deviceName: 'Back till' } } });
    await adopt();
    expect((await stored(s.id)).status).toBe('conflict');
    expect((await command(s.id)).toJSON().error?.data).toStrictEqual({ sessionId: 'other-2', deviceName: 'Back till' });
    await takeOver(s.id);
    expect((await command(s.id)).payload.supersedes).toBe('other-2');
    expect([firstId, secondId]).not.toContain((await command(s.id)).commandId);
  });

  it('an applied take-over moves the session out of conflict', async () => {
    const s = await open();
    await conflict(s.id);
    await takeOver(s.id);
    await (await command(s.id)).incrementalPatch({ syncStatus: 'applied' });
    await adopt();
    expect((await stored(s.id)).status).toBe('open');
    const before = (await command(s.id)).toJSON();
    await expect(takeOver(s.id)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    await expect(abandon(s.id)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    expect((await command(s.id)).toJSON()).toStrictEqual(before);
  });

  it('abandon marks every pending command of the session register_session_abandoned, then the session abandoned', async () => {
    const s = await open();
    const movement = await recordMovement(db.register_sessions, db.cash_movements, db.closures,
      { sessionId: s.id, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7' });
    const other = await open();
    await conflict(s.id);
    const before = await stored(s.id);
    const otherOpen = (await command(other.id)).toJSON();
    const refusedOpen = (await command(s.id)).toJSON();
    await abandon(s.id);
    expect((await db.register_commands.findOne(`movement.record:${movement.id}`).exec(true)).toJSON()).toMatchObject({
      syncStatus: 'rejected', error: { code: 'register_session_abandoned', message: 'The cashier chose another register.' }, updatedAt: now,
    });
    expect((await command(s.id)).toJSON()).toStrictEqual(refusedOpen);
    expect((await command(other.id)).toJSON()).toStrictEqual(otherOpen);
    const after = await stored(s.id);
    expect({ ...after, _rev: before._rev, _meta: before._meta }).toStrictEqual({ ...before, status: 'abandoned' });
  });

  it('abandon while a take-over is pending refuses and writes nothing', async () => {
    const s = await open();
    await conflict(s.id);
    await takeOver(s.id);
    const session = await stored(s.id);
    const rows = await readFresh(db.register_commands, { selector: {} });
    await expect(abandon(s.id)).rejects.toEqual(new RegisterTakeOverError('REGISTER_TAKEOVER_PENDING'));
    expect(await stored(s.id)).toStrictEqual(session);
    expect(await readFresh(db.register_commands, { selector: {} })).toStrictEqual(rows);
  });

  it('a half-done abandon is finished by adoption', async () => {
    const s = await open();
    const movement = await recordMovement(db.register_sessions, db.cash_movements, db.closures,
      { sessionId: s.id, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7' });
    await startCounting(db.register_sessions, s.id);
    await conflict(s.id);
    await (await db.register_commands.findOne(`movement.record:${movement.id}`).exec(true)).incrementalPatch({
      syncStatus: 'rejected', error: { code: 'register_session_abandoned', message: 'The cashier chose another register.' },
    });
    expect((await stored(s.id)).status).toBe('conflict');
    await adopt();
    expect((await stored(s.id)).status).toBe('abandoned');
    const [transition] = await readFresh(db.register_commands, { selector: { type: 'register.session.transition' } });
    expect(transition).toMatchObject({ syncStatus: 'rejected', error: { code: 'register_session_abandoned' } });
  });

  const halfDoneAbandon = async ({ takeOverFirst = false } = {}) => {
    const session = await open();
    const movement = await recordMovement(db.register_sessions, db.cash_movements, db.closures,
      { sessionId: session.id, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7' });
    await conflict(session.id);
    if (takeOverFirst) await takeOver(session.id);
    await (await db.register_commands.findOne(`movement.record:${movement.id}`).exec(true)).incrementalPatch({
      syncStatus: 'rejected', error: { code: 'register_session_abandoned', message: 'The cashier chose another register.' },
    });
    return session;
  };

  it('adoption leaves a pending take-over alone after a half-done abandon (#2494)', async () => {
    const session = await halfDoneAbandon({ takeOverFirst: true });
    const before = await stored(session.id);
    const rows = await readFresh(db.register_commands, { selector: {} });
    await adopt();
    expect(await stored(session.id)).toStrictEqual(before);
    expect(await readFresh(db.register_commands, { selector: {} })).toStrictEqual(rows);
    expect(before.status).toBe('conflict');
    expect((await command(session.id)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { supersedes: 'other' } });
  });

  it('an applied take-over after a half-done abandon opens the session instead of abandoning it (#2494)', async () => {
    const session = await halfDoneAbandon({ takeOverFirst: true });
    await (await command(session.id)).incrementalPatch({ syncStatus: 'applied' });
    await adopt();
    expect((await stored(session.id)).status).toBe('open');
    expect((await command(session.id)).syncStatus).toBe('applied');
  });

  it('take over after a half-done abandon finishes the abandon and refuses (#2494)', async () => {
    const session = await halfDoneAbandon();
    const openRow = (await command(session.id)).toJSON();
    await expect(takeOver(session.id)).rejects.toBeInstanceOf(RegisterSessionRequiredError);
    expect((await stored(session.id)).status).toBe('abandoned');
    expect((await command(session.id)).toJSON()).toStrictEqual(openRow);
    const pending = await readFresh(db.register_commands, { selector: { syncStatus: 'pending' } });
    expect(pending.some((row) => row.payload.sessionId === session.id)).toBe(false);
  });

  it('a half-done abandon whose open was itself rejected as abandoned is still finished (#2494)', async () => {
    const session = await halfDoneAbandon();
    await (await command(session.id)).incrementalPatch({
      syncStatus: 'rejected', error: { code: 'register_session_abandoned', message: 'The cashier chose another register.' },
    });
    await adopt();
    expect((await stored(session.id)).status).toBe('abandoned');
  });

  it('an abandoned session stays abandoned over its refused open', async () => {
    const s = await open();
    await conflict(s.id);
    await abandon(s.id);
    const before = await stored(s.id);
    await abandon(s.id);
    await adopt();
    expect(await stored(s.id)).toStrictEqual(before);
    expect(before.status).toBe('abandoned');
  });

  it('terminal and unknown statuses ignore a superseded rejection too', async () => {
    for (const status of ['abandoned', 'later-state'] as const) {
      const s = await db.register_sessions.insert({ id: status, register_id: 'register',
        status: (status === 'abandoned' ? 'conflict' : status) as unknown as RegisterSession['status'],
        opened_at_gmt: '2026-09-28T08:00:00.000Z', counted_float_minor: 10000 });
      await reconcile();
      if (status === 'abandoned') await s.incrementalPatch({ status: 'abandoned' });
      const before = await stored(s.id);
      await (await command(s.id)).incrementalPatch({ syncStatus: 'rejected', error: { code: 'register_session_superseded', message: 'Superseded' } });
      await adopt();
      expect(await stored(s.id)).toStrictEqual(before);
      expect((await stored(s.id)).status).toBe(status);
    }
  });

  it('a refused open moves an open session to conflict, and running again writes nothing', async () => {
    const s = await open();
    const before = (await readFresh(db.register_sessions, { selector: { id: s.id } }))[0];
    await reconcile();
    await (await command(s.id)).incrementalPatch(refused);
    await adopt();
    expect((await readFresh(db.register_sessions, { selector: { id: s.id } }))[0]).toStrictEqual({ ...before, status: 'conflict' });
    const revision = (await stored(s.id))._rev;
    await adopt();
    expect((await stored(s.id))._rev).toBe(revision);
  });

  it('a counting session whose open is refused becomes conflict, and an applied take-over brings it back to counting', async () => {
    const s = await open();
    await startCounting(db.register_sessions, s.id);
    const before = (await readFresh(db.register_sessions, { selector: { id: s.id } }))[0];
    await reconcile();
    await (await command(s.id)).incrementalPatch(refused);
    await adopt();
    expect((await stored(s.id)).status).toBe('conflict');
    await (await command(s.id)).incrementalPatch({ syncStatus: 'applied' });
    await adopt();
    expect((await readFresh(db.register_sessions, { selector: { id: s.id } }))[0]).toStrictEqual(before);
    const revision = (await stored(s.id))._rev;
    await adopt();
    expect((await stored(s.id))._rev).toBe(revision);
  });

  it('an applied open of a conflict session with no counting transition goes back to open', async () => {
    const s = await open();
    await reconcile();
    await (await command(s.id)).incrementalPatch(refused);
    await adopt();
    expect((await stored(s.id)).status).toBe('conflict');
    await (await command(s.id)).incrementalPatch({ syncStatus: 'applied' });
    await adopt();
    expect((await stored(s.id)).status).toBe('open');
  });

  it('a pending open leaves a conflict session in conflict', async () => {
    const s = await open();
    await reconcile();
    await (await command(s.id)).incrementalPatch(refused);
    await adopt();
    const before = await stored(s.id);
    await (await command(s.id)).incrementalPatch({ syncStatus: 'pending' });
    await adopt();
    expect(await stored(s.id)).toStrictEqual(before);
    expect((await stored(s.id)).status).toBe('conflict');
  });

  it('an applied open that resumed records server_session_id and never overwrites a different one', async () => {
    for (const server_session_id of [undefined, null, 'server-0']) {
      const s = await open();
      if (server_session_id !== undefined) await s.incrementalPatch({ server_session_id });
      await reconcile();
      await (await command(s.id)).incrementalPatch({ syncStatus: 'applied',
        result: { session: { id: 'server-1', status: 'open' }, resumed: { fromSessionId: s.id } } });
      await adopt();
      expect(await stored(s.id)).toMatchObject({ status: 'open', server_session_id: server_session_id ?? 'server-1' });
      const revision = (await stored(s.id))._rev;
      await adopt();
      expect((await stored(s.id))._rev).toBe(revision);
    }
  });

  it("a resume records session.id, never the till's own fromSessionId", async () => {
    const session = await open();
    await reconcile();
    await (await command(session.id)).incrementalPatch({ syncStatus: 'applied',
      result: { session: { id: 'store-7', status: 'open' }, resumed: { fromSessionId: session.id } } });
    await adopt();
    expect((await stored(session.id)).server_session_id).toBe('store-7');
  });

  it('a row holding its own id from the old adoption is corrected', async () => {
    const session = await open();
    await session.incrementalPatch({ server_session_id: session.id });
    await reconcile();
    await (await command(session.id)).incrementalPatch({ syncStatus: 'applied',
      result: { session: { id: 'store-7', status: 'open' }, resumed: { fromSessionId: session.id } } });
    await adopt();
    const corrected = await stored(session.id);
    expect(corrected.server_session_id).toBe('store-7');
    await adopt();
    expect((await stored(session.id))._rev).toBe(corrected._rev);
  });

  it('an applied open without resumed, or a resume without session.id, leaves server_session_id null', async () => {
    const first = await open();
    await reconcile();
    await (await command(first.id)).incrementalPatch({ syncStatus: 'applied', result: { session: { id: 'store-8', status: 'open' } } });
    await adopt();
    expect((await stored(first.id)).server_session_id).toBeNull();

    const second = await open();
    await reconcile();
    await (await command(second.id)).incrementalPatch({ syncStatus: 'applied', result: { resumed: { fromSessionId: second.id } } });
    await adopt();
    expect((await stored(second.id)).server_session_id).toBeNull();
  });

  it("a resume whose session.id is the till's own id leaves server_session_id null", async () => {
    const session = await open();
    await reconcile();
    await (await command(session.id)).incrementalPatch({ syncStatus: 'applied',
      result: { session: { id: session.id, status: 'open' }, resumed: { fromSessionId: session.id } } });
    await adopt();
    expect((await stored(session.id)).server_session_id).toBeNull();
  });

  it('a superseded rejection on any command moves open or counting to superseded, and leaves a conflict session in conflict', async () => {
    for (const status of ['open', 'counting', 'conflict'] as const) {
      const s = await open();
      let key = `session.open:${s.id}`;
      if (status === 'counting') {
        const movement = await recordMovement(db.register_sessions, db.cash_movements, db.closures,
          { sessionId: s.id, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7' });
        key = `movement.record:${movement.id}`;
        await startCounting(db.register_sessions, s.id);
      }
      await reconcile();
      if (status === 'conflict') {
        await (await command(s.id)).incrementalPatch(refused);
        await adopt();
      }
      expect((await stored(s.id)).status).toBe(status);
      if (status === 'counting') await (await command(s.id)).incrementalPatch({ syncStatus: 'applied',
        result: { session: { id: 'server-1', status: 'open' }, resumed: { fromSessionId: s.id } } });
      await (await db.register_commands.findOne(key).exec(true)).incrementalPatch({
        syncStatus: 'rejected', error: { code: 'register_session_superseded', message: 'Superseded' },
      });
      const before = await stored(s.id);
      await adopt();
      if (status === 'conflict') {
        expect((await stored(s.id)).status).toBe('conflict');
        expect((await stored(s.id))._rev).toBe(before._rev);
      } else expect((await stored(s.id)).status).toBe('superseded');
      if (status === 'counting') expect((await stored(s.id)).server_session_id).toBe('server-1');
      const revision = (await stored(s.id))._rev;
      await adopt();
      expect((await stored(s.id))._rev).toBe(revision);
    }
  });

  it('an applied take-over then a superseded answer in one walk ends superseded', async () => {
    const s = await open();
    await reconcile();
    await (await command(s.id)).incrementalPatch({ ...refused, error: { ...refused.error, data: { sessionId: 'other-1' } } });
    await adopt();
    expect((await stored(s.id)).status).toBe('conflict');
    await takeOver(s.id);
    await (await command(s.id)).incrementalPatch({ syncStatus: 'applied' });
    const openRow = (await command(s.id)).toJSON();
    const later = await db.register_commands.insert({ ...openRow, key: `session.transition:${s.id}:open`,
      commandId: 'later-answer', seq: openRow.seq + 1, type: 'register.session.transition' });
    await later.incrementalPatch({ syncStatus: 'rejected', error: { code: 'register_session_superseded', message: 'Superseded' } });
    await adopt();
    expect((await stored(s.id)).status).toBe('superseded');
  });

  it('terminal statuses are never moved', async () => {
    const closed = await open();
    const superseded = await open();
    const abandoned = await db.register_sessions.insert({ id: 'abandoned', register_id: 'register', status: 'conflict',
      opened_at_gmt: '2026-09-28T08:00:00.000Z', counted_float_minor: 10000 });
    await reconcile();
    await abandoned.incrementalPatch({ status: 'abandoned' });
    await closeSession(db.register_sessions, closed.id, { counted: { cash: 10000 } });
    await (await command(superseded.id)).incrementalPatch({ syncStatus: 'rejected', error: { code: 'register_session_superseded', message: 'Superseded' } });
    await adopt();
    expect((await stored(superseded.id)).status).toBe('superseded');
    const before = await Promise.all([closed, abandoned, superseded].map((s) => stored(s.id)));
    await (await command(closed.id)).incrementalPatch(refused);
    await (await command(abandoned.id)).incrementalPatch(refused);
    await (await command(superseded.id)).incrementalPatch({ syncStatus: 'applied',
      result: { session: { id: 'server-1', status: 'open' }, resumed: { fromSessionId: superseded.id } } });
    await adopt();
    expect(await Promise.all([closed, abandoned, superseded].map((s) => stored(s.id)))).toStrictEqual(before);
  });

  it('a status this build does not know is left alone', async () => {
    const s = await db.register_sessions.insert({ id: 'unknown', register_id: 'register',
      status: 'later-state' as unknown as RegisterSession['status'], opened_at_gmt: '2026-09-28T08:00:00.000Z', counted_float_minor: 10000 });
    await reconcile();
    const before = await stored(s.id);
    await (await command(s.id)).incrementalPatch(refused);
    await adopt();
    expect(await stored(s.id)).toStrictEqual(before);
    expect((await stored(s.id)).status).toBe('later-state');
  });

  describe("the store's counters (#651)", () => {
    const adoptWithCounters = () => adoptRegisterResults({ commands: db.register_commands, sessions: db.register_sessions,
      registerId: 'register', host: db.register_sessions, storeKey: 'store' });
    const bucket = async () => (await readRegister(db.register_sessions))?.stores.store?.registers?.register;
    const mint = () => mintClosureNumber(db.register_sessions, 'store', 'register');
    const counters = (lastClosureNumber: number, perpetualSalesTotalMinor: number, perpetualRefundsTotalMinor: number) =>
      ({ counters: { lastClosureNumber, perpetualSalesTotalMinor, perpetualRefundsTotalMinor } });
    const answer = async (type: RegisterCommand['type'], patch: Partial<RegisterCommand>) => {
      const [row] = await readFresh(db.register_commands, { selector: { type } });
      await (await db.register_commands.findOne(row.key).exec(true)).incrementalPatch(patch);
    };

    it("fresh storage takes the store's counters from an applied open, and numbers its next closure after them", async () => {
      await open();
      await reconcile();
      await answer('register.session.open', { syncStatus: 'applied', result: counters(41, 500000, 2000) });
      await adoptWithCounters();
      expect(await bucket()).toMatchObject({ last_closure_number: 41, perpetual_sales_total_minor: 500000, perpetual_refunds_total_minor: 2000 });
      expect(await mint()).toBe(42);
    });

    it('never lowers a counter, and raises each one on its own, from any applied row', async () => {
      for (let i = 0; i < 5; i++) await mint();
      await advancePerpetual(db.register_sessions, 'store', 'register', { salesMinor: 1000, refundsMinor: 0 });
      const s = await open();
      await startCounting(db.register_sessions, s.id);
      await reconcile();
      await answer('register.session.open', { syncStatus: 'applied' });
      await answer('register.session.transition', { syncStatus: 'applied', result: counters(3, 500, 300) });
      await adoptWithCounters();
      expect(await bucket()).toMatchObject({ last_closure_number: 5, perpetual_sales_total_minor: 1000, perpetual_refunds_total_minor: 300 });
      expect(await mint()).toBe(6);
    });

    it('is idempotent, a stale duplicate regresses nothing, and malformed or rejected counters are ignored', async () => {
      const s = await open();
      await recordMovement(db.register_sessions, db.cash_movements, db.closures,
        { sessionId: s.id, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7' });
      await startCounting(db.register_sessions, s.id);
      await reconcile();
      await answer('register.session.open', { syncStatus: 'applied', result: counters(41, 500000, 2000) });
      // A duplicate replays the counters recorded when its command was applied: older than the open's here.
      await answer('register.session.transition', { syncStatus: 'applied', result: counters(2, 10, 0) });
      await answer('register.movement.record', { syncStatus: 'rejected',
        error: { code: 'register_session_closed', message: 'Closed', data: counters(99, 900000, 9000) } });
      await adoptWithCounters();
      const first = await readRegister(db.register_sessions);
      expect(await bucket()).toMatchObject({ last_closure_number: 41, perpetual_sales_total_minor: 500000, perpetual_refunds_total_minor: 2000 });
      await adoptWithCounters();
      expect(await readRegister(db.register_sessions)).toStrictEqual(first);
      await answer('register.session.transition', { syncStatus: 'applied', result: { counters: { lastClosureNumber: 100.5,
        perpetualSalesTotalMinor: '900000', perpetualRefundsTotalMinor: Number.MAX_SAFE_INTEGER + 2 } } as unknown as RegisterCommand['result'] });
      await adoptWithCounters();
      expect(await readRegister(db.register_sessions)).toStrictEqual(first);
    });
  });

  describe('renumbering a refused closure (#655)', () => {
    const renumber = () => adoptRegisterResults({ commands: db.register_commands, sessions: db.register_sessions,
      registerId: 'register', host: db.register_sessions, storeKey: 'store', closures: db.closures });
    const bucket = async () => (await readRegister(db.register_sessions))?.stores.store?.registers?.register;
    const submit = (id: string) => db.register_commands.findOne(`closure.submit:${id}`).exec(true);
    const closure = async (id: string) => (await db.closures.findOne(id).exec(true)).toJSON();
    const counters = (lastClosureNumber: number, perpetualSalesTotalMinor: number, perpetualRefundsTotalMinor: number) =>
      ({ counters: { lastClosureNumber, perpetualSalesTotalMinor, perpetualRefundsTotalMinor } });
    const refuse = async (id: string, data?: Record<string, unknown>) => (await submit(id)).incrementalPatch({ syncStatus: 'rejected',
      error: { code: 'register_closure_number_invalid', message: 'Number', ...(data ? { data } : {}) } });
    /** Opens, closes and writes a closure with one cash sale of `salesMinor`. */
    const closeWith = async (salesMinor: number, closedAt: string, storeKey = 'store') => {
      const s = await openSession(db.register_sessions, { registerId: 'register', expectedFloatMinor: 10000,
        countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 28 }, storeKey });
      await reconcile();
      const closed = await closeSession(db.register_sessions, s.id, { counted: { cash: 10000 + salesMinor } });
      const sale = { id: `sale-${s.id}`, commandId: `command-${s.id}`, createdAt: closedAt, updatedAt: closedAt, currency: 'EUR',
        pricesIncludeTax: false, lines: [], subtotalMinor: salesMinor, discountMinor: 0, taxMinor: 0, totalMinor: salesMinor,
        customer: null, syncStatus: 'applied', sessionId: s.id, cashierRef: '7', taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, payments: [{ id: `pay-${s.id}`, method: 'cash', amountMinor: salesMinor }] } as PosOrder;
      await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey,
        session: { ...closed.toJSON(), closed_at_gmt: closedAt } as RegisterSession, counted: 10000 + salesMinor, otherTenders: {}, movements: [], orders: [sale], softwareVersion: '1.0.0' });
      return s.id;
    };

    it('R1 updates only the noted refund number in the next queued report', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      expect((await closure(a)).number).toBe(1);
      expect((await closure(b)).number).toBe(2);
      const refund = { session_id: a, closure_number: 1, refund_id: 'r', amount_minor: 500, by_method: { cash: 500 },
        answer: 'paid_out', answered_by: '7', answered_at: now };
      const breakdowns = { ...(await closure(b)).breakdowns, noted_late_refunds: [refund] };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect((await closure(a)).number).toBe(42);
      expect((await closure(b)).number).toBe(43);
      expect((await closure(b)).breakdowns).toStrictEqual({ ...breakdowns, noted_late_refunds: [{ ...refund, closure_number: 42 }] });
    });

    it('R2 updates carried cards and keeps the count and amount', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const card = { session_id: a, closure_number: 1, closed_at: (await closure(a)).closed_at,
        order_id: 'o', payment_id: 'p', amount_minor: 700 };
      const cards = { count: 1, amount_minor: 700, carried: [card] };
      const breakdowns = { ...(await closure(b)).breakdowns, cards_to_check: cards };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect((await closure(a)).number).toBe(42);
      expect((await closure(b)).number).toBe(43);
      expect((await closure(b)).breakdowns).toStrictEqual({ ...breakdowns,
        cards_to_check: { ...cards, carried: [{ ...card, closure_number: 42 }] } });
    });

    it('R3 updates both late card lists and keeps tax rates and sale count', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const unknown = { session_id: a, closure_number: 1, closed_at: (await closure(a)).closed_at,
        order_id: 'o', payment_id: 'p', method: 'card', state: 'captured', amount_minor: 700 };
      const line = { ...unknown, payment_id: 'q', tax_rates: [{ rate: '20', tax_minor: 100 }], sale_count: 1 };
      const breakdowns = { ...(await closure(b)).breakdowns, late_card_payments: { lines: [line], unknown: [unknown] } };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect((await closure(a)).number).toBe(42);
      expect((await closure(b)).number).toBe(43);
      expect((await closure(b)).breakdowns).toStrictEqual({ ...breakdowns,
        late_card_payments: { lines: [{ ...line, closure_number: 42 }], unknown: [{ ...unknown, closure_number: 42 }] } });
    });

    it('R4 keeps the reference to an earlier accepted closure beside the renumbered one', async () => {
      const z = await closeWith(1000, '2026-11-09T17:00:00.000Z');
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await (await submit(z)).incrementalPatch({ syncStatus: 'applied' });
      const kept = { session_id: z, closure_number: 1 };
      const breakdowns = { ...(await closure(b)).breakdowns,
        noted_late_refunds: [{ session_id: a, closure_number: 2 }, kept, { session_id: a, closure_number: 2, refund_id: 'second' }] };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect((await closure(b)).breakdowns.noted_late_refunds).toStrictEqual([
        { session_id: a, closure_number: 42 }, kept, { session_id: a, closure_number: 42, refund_id: 'second' }]);
    });

    it('R5 leaves absent closure numbers absent', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const breakdowns = { ...(await closure(b)).breakdowns, noted_late_refunds: [{ session_id: a }],
        cards_to_check: { carried: [{ session_id: a }] } };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect((await closure(a)).number).toBe(42);
      expect((await closure(b)).breakdowns).toStrictEqual(breakdowns);
    });

    it('R6 updates only the carried reference on another register and store key', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const card = { session_id: a, closure_number: 1, amount_minor: 700 };
      const breakdowns = { ...(await closure(b)).breakdowns, cards_to_check: { carried: [card] } };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ register_id: 'other', store_key: 'elsewhere', breakdowns });
      const row = await submit(b);
      await row.incrementalPatch({ registerId: 'other', payload: { ...row.toJSON().payload, registerId: 'other' } });
      const before = await closure(b);
      const commandBefore = (await submit(b)).toJSON();
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect(await closure(b)).toStrictEqual({ ...before, breakdowns: { ...breakdowns,
        cards_to_check: { carried: [{ ...card, closure_number: 42 }] } } });
      expect((await submit(b)).toJSON()).toStrictEqual(commandBefore);
    });

    it('R7 updates only the reference on an applied closure of this register', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const breakdowns = { ...(await closure(b)).breakdowns, noted_late_refunds: [{ session_id: a, closure_number: 1 }] };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await (await submit(b)).incrementalPatch({ syncStatus: 'applied' });
      const before = await closure(b);
      const commandBefore = (await submit(b)).toJSON();
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect(await closure(b)).toStrictEqual({ ...before, breakdowns: { ...breakdowns,
        noted_late_refunds: [{ session_id: a, closure_number: 42 }] } });
      expect((await submit(b)).toJSON()).toStrictEqual(commandBefore);
    });

    it('R8 the reference adds nothing to the renumbered submit command', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const breakdowns = { ...(await closure(b)).breakdowns, noted_late_refunds: [{ session_id: a, closure_number: 1 }] };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      const before = (await submit(b)).toJSON();
      await renumber();
      const after = (await submit(b)).toJSON();
      expect(after.commandId).not.toBe(before.commandId);
      expect(after).toStrictEqual({ ...before, commandId: after.commandId, syncStatus: 'pending', updatedAt: after.updatedAt,
        payload: { ...before.payload, number: 43, perpetualSalesTotalMinor: 507000, perpetualRefundsTotalMinor: 2000 } });
    });

    it('R9 leaves broken lists alone and completes the renumbering', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const breakdowns = { noted_late_refunds: 'x', cards_to_check: null, late_card_payments: { lines: [null, 3], unknown: {} } };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect((await closure(a)).number).toBe(42);
      expect((await closure(b)).number).toBe(43);
      expect((await closure(b)).breakdowns).toStrictEqual(breakdowns);
    });

    it('R10 finishes with the right reference after the refused closure patch rejects once', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const breakdowns = { ...(await closure(b)).breakdowns, noted_late_refunds: [{ session_id: a, closure_number: 1 }] };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      const doc = await db.closures.findOne(a).exec(true);
      const patch = doc.incrementalPatch.bind(doc);
      const crash = vi.spyOn(doc, 'incrementalPatch').mockImplementation(patch).mockRejectedValueOnce(new Error('interrupted'));
      await renumber();
      await expect(crash.mock.results[0].value).rejects.toThrow('interrupted');
      expect(await closure(a)).toMatchObject({ number: 1, number_retried: false });
      expect((await submit(a)).syncStatus).toBe('rejected');
      expect((await closure(b)).number).toBe(43);
      await renumber();
      crash.mockRestore();
      expect((await closure(a)).number).toBe(42);
      expect((await closure(b)).number).toBe(43);
      expect((await closure(b)).breakdowns.noted_late_refunds).toStrictEqual([{ session_id: a, closure_number: 42 }]);
    });

    it('R11 does not write an unrelated closure', async () => {
      const z = await closeWith(1000, '2026-11-09T17:00:00.000Z');
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      await (await submit(z)).incrementalPatch({ syncStatus: 'applied' });
      await refuse(a, counters(41, 500000, 2000));
      const [before] = await db.closures.storageInstance.findDocumentsById([z], false);
      await renumber();
      expect((await closure(a)).number).toBe(42);
      const [after] = await db.closures.storageInstance.findDocumentsById([z], false);
      expect(after._rev).toBe(before._rev);
    });

    it('R12 leaves reports and references alone when the retry is spent', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await (await db.closures.findOne(a).exec(true)).incrementalPatch({ number_retried: true });
      const breakdowns = { ...(await closure(b)).breakdowns, noted_late_refunds: [{ session_id: a, closure_number: 1 }] };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      const before = await db.closures.storageInstance.findDocumentsById([a, b], false);
      const commands = [(await submit(a)).toJSON(), (await submit(b)).toJSON()];
      const register = await bucket();
      await renumber();
      expect(await db.closures.storageInstance.findDocumentsById([a, b], false)).toStrictEqual(before);
      expect([(await submit(a)).toJSON(), (await submit(b)).toJSON()]).toStrictEqual(commands);
      expect(await bucket()).toStrictEqual(register);
    });

    it('R13 carries the updated reference into the register reservation', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const breakdowns = { ...(await closure(b)).breakdowns, noted_late_refunds: [{ session_id: a, closure_number: 1 }] };
      await (await db.closures.findOne(b).exec(true)).incrementalPatch({ breakdowns });
      expect((await bucket())?.closure_reservation?.row.id).toBe(b);
      await refuse(a, counters(41, 500000, 2000));
      await renumber();
      expect((await bucket())?.closure_reservation?.row).toMatchObject({ id: b, number: 43,
        breakdowns: { noted_late_refunds: [{ session_id: a, closure_number: 42 }] } });
    });

    it('R15 corrects the reference to an already renumbered closure after the next patch rejects once', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      const c = await closeWith(5000, '2026-11-12T17:00:00.000Z');
      await reconcile();
      const breakdowns = { ...(await closure(c)).breakdowns, noted_late_refunds: [{ session_id: b, closure_number: 2 }] };
      await (await db.closures.findOne(c).exec(true)).incrementalPatch({ breakdowns });
      await refuse(a, counters(41, 500000, 2000));
      const doc = await db.closures.findOne(c).exec(true);
      const patch = doc.incrementalPatch.bind(doc);
      const crash = vi.spyOn(doc, 'incrementalPatch').mockImplementation(patch).mockRejectedValueOnce(new Error('interrupted'));
      await renumber();
      await expect(crash.mock.results[0].value).rejects.toThrow('interrupted');
      expect((await closure(b)).number).toBe(43);
      expect((await closure(c)).number).toBe(3);
      expect((await closure(c)).breakdowns.noted_late_refunds).toStrictEqual([{ session_id: b, closure_number: 2 }]);
      await renumber();
      crash.mockRestore();
      expect((await closure(a)).number).toBe(42);
      expect((await closure(b)).number).toBe(43);
      expect((await closure(c)).number).toBe(44);
      expect((await closure(c)).breakdowns.noted_late_refunds).toStrictEqual([{ session_id: b, closure_number: 43 }]);
    });

    it('R16 keeps the corrected reference on an applied closure after the refused patch rejects once', async () => {
      const a = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const b = await closeWith(4000, '2026-11-11T17:00:00.000Z');
      const c = await closeWith(5000, '2026-11-12T17:00:00.000Z');
      await reconcile();
      const breakdowns = { ...(await closure(c)).breakdowns, noted_late_refunds: [{ session_id: b, closure_number: 2 }] };
      await (await db.closures.findOne(c).exec(true)).incrementalPatch({ breakdowns });
      await (await submit(c)).incrementalPatch({ syncStatus: 'applied' });
      await refuse(a, counters(41, 500000, 2000));
      const doc = await db.closures.findOne(a).exec(true);
      const patch = doc.incrementalPatch.bind(doc);
      const crash = vi.spyOn(doc, 'incrementalPatch').mockImplementation(patch).mockRejectedValueOnce(new Error('interrupted'));
      await renumber();
      await expect(crash.mock.results[0].value).rejects.toThrow('interrupted');
      expect((await closure(b)).number).toBe(43);
      expect((await closure(c)).breakdowns.noted_late_refunds).toStrictEqual([{ session_id: b, closure_number: 43 }]);
      await renumber();
      crash.mockRestore();
      expect((await closure(a)).number).toBe(42);
      expect((await closure(c)).breakdowns.noted_late_refunds).toStrictEqual([{ session_id: b, closure_number: 43 }]);
    });

    it('an offline open: the refused #1 is renumbered from the counters, requeued under a new command id, and the next closure is #43', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      expect((await closure(id)).number).toBe(1);
      await (await command(id)).incrementalPatch({ syncStatus: 'applied', result: counters(41, 500000, 2000) });
      await refuse(id, counters(41, 500000, 2000));
      const { error: _refusal, ...before } = (await submit(id)).toJSON();
      await renumber();
      const after = (await submit(id)).toJSON();
      expect(after).toStrictEqual({ ...before, commandId: after.commandId, syncStatus: 'pending', updatedAt: after.updatedAt,
        payload: { ...before.payload, number: 42, perpetualSalesTotalMinor: 503000, perpetualRefundsTotalMinor: 2000 } });
      expect(after.commandId).not.toBe(before.commandId);
      expect(await closure(id)).toMatchObject({ number: 42, perpetual_sales_total_minor: 503000, perpetual_refunds_total_minor: 2000,
        number_retried: true, period_sales_total_minor: 3000 });
      expect(await bucket()).toMatchObject({ last_closure_number: 42, perpetual_sales_total_minor: 503000, perpetual_refunds_total_minor: 2000,
        closure_reservation: { applied: true, row: { id, number: 42, number_retried: true, perpetual_sales_total_minor: 503000 } } });
      expect(await mintClosureNumber(db.register_sessions, 'store', 'register')).toBe(43);
    });

    it('(RN-float3) a row below v4 carrying openingFloat (6.10.0) is renumbered without it', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      const row = await submit(id);
      expect(row.version).toBeLessThan(4);
      await row.incrementalPatch({ payload: { ...row.toJSON().payload, openingFloat: { countedMinor: 10000 } } });
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      const { payload } = (await submit(id)).toJSON();
      expect(payload.number).toBe(42);
      expect(payload).not.toHaveProperty('openingFloat');
    });

    const held = [{ clientPaymentId: 'one', method: 'cash', amountMinor: 10 }];
    it.each([8, 7])('C11 renumbering requeues the outcome lists only at v8 (v%i)', async version => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      const row = await submit(id);
      const leftOut = { orderIds: ['o'], paymentIds: ['p'] };
      const latePayments = [{ clientOrderId: 'a', clientPaymentId: 'b', sessionId: 's', state: 'failed', amountMinor: -10 }];
      await row.incrementalPatch({ version, payload: { ...row.toJSON().payload, leftOut, latePayments } });
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      const after = (await submit(id)).toJSON();
      expect(after).toMatchObject({ version, syncStatus: 'pending', payload: { number: 42 } });
      if (version === 8) expect(after.payload).toMatchObject({ leftOut, latePayments });
      else {
        expect(after.payload).not.toHaveProperty('leftOut');
        expect(after.payload).not.toHaveProperty('latePayments');
      }
    });

    it.each([['C1', 7, held], ['C1', 7, []], ['C2', 5, held]] as const)('%s renumber v%i with %j', async (_, version, heldPayments) => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      const row = await submit(id);
      const refundIds = heldPayments.length ? ['own', 'late'] : [];
      await row.incrementalPatch({ version, payload: { ...row.toJSON().payload, refundIds, heldPayments } });
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      const after = (await submit(id)).toJSON();
      expect(after).toMatchObject({ version, payload: { number: 42 } });
      if (version === 7) expect(after.payload.heldPayments).toStrictEqual(heldPayments);
      else expect(after.payload).not.toHaveProperty('heldPayments');
      if (version === 7) expect(after.payload.refundIds).toStrictEqual(refundIds);
      else expect(after.payload).not.toHaveProperty('refundIds');
    });

    it.each([5, 4])('(RN-note%s) renumber keeps the note only on a v5 row', async (version) => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      const row = await submit(id);
      const openingFloat = { countedMinor: 10000 };
      await row.incrementalPatch({ version, payload: { ...row.toJSON().payload, openingFloat, countNote: 'Till short' } });
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      const after = (await submit(id)).toJSON();
      expect(after.version).toBe(version);
      expect(after.payload.number).toBe(42);
      expect(after.payload.openingFloat).toStrictEqual(openingFloat);
      if (version === 5) expect(after.payload.countNote).toBe('Till short');
      else expect(after.payload).not.toHaveProperty('countNote');
    });

    it('(RN-float4) a v4 row keeps its openingFloat when renumbered', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      const row = await submit(id);
      await row.incrementalPatch({ version: 4, payload: { ...row.toJSON().payload, openingFloat: { countedMinor: 10000 } } });
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      const after = (await submit(id)).toJSON();
      expect(after.version).toBe(4);
      expect(after.payload.number).toBe(42);
      expect(after.payload.openingFloat).toStrictEqual({ countedMinor: 10000 });
    });

    it('a second device took the number: the till re-sends the store\'s last plus one', async () => {
      for (let i = 0; i < 5; i++) await mintClosureNumber(db.register_sessions, 'store', 'register');
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      expect((await closure(id)).number).toBe(6);
      await refuse(id, counters(6, 70000, 100));
      await renumber();
      expect((await submit(id)).toJSON()).toMatchObject({ syncStatus: 'pending',
        payload: { number: 7, perpetualSalesTotalMinor: 73000, perpetualRefundsTotalMinor: 100 } });
      expect(await bucket()).toMatchObject({ last_closure_number: 7, perpetual_sales_total_minor: 73000 });
    });

    it('C12: a closure of another register stored without breakdowns does not stop the renumbering', async () => {
      // The schema requires breakdowns, so only a store without validation can hold such a row.
      await db.remove();
      db = await createRxDatabase({ name: `adoption${Math.random().toString(36).slice(2)}`, storage: getRxStorageMemory(), multiInstance: false });
      await db.addCollections({ register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema },
        closures: { schema: closureSchema }, register_commands: registerCommandCollection() });
      await ensureRegister(db.register_sessions, 'web');
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      const { breakdowns: _breakdowns, ...bare } = await closure(id);
      await db.closures.insert({ ...bare, id: 'bare', session_id: 'bare', register_id: 'other' } as Closure);
      expect(await closure('bare')).not.toHaveProperty('breakdowns');
      const before = await closure('bare');
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      expect((await submit(id)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { number: 42, perpetualSalesTotalMinor: 503000 } });
      expect((await closure(id)).number).toBe(42);
      expect(await closure('bare')).toStrictEqual(before);
    });

    it('two closures refused in one batch number after each other, and a later batch numbers after them', async () => {
      const first = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const second = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await refuse(first, counters(41, 500000, 2000));
      await refuse(second, counters(41, 500000, 2000));
      await renumber();
      expect((await submit(first)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { number: 42, perpetualSalesTotalMinor: 503000 } });
      expect((await submit(second)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { number: 43, perpetualSalesTotalMinor: 505000 } });
      expect(await bucket()).toMatchObject({ last_closure_number: 43, perpetual_sales_total_minor: 505000, perpetual_refunds_total_minor: 2000 });
      await (await submit(first)).incrementalPatch({ syncStatus: 'applied' });
      await (await submit(second)).incrementalPatch({ syncStatus: 'applied' });
      const [third, fourth] = [await closeWith(1000, '2026-11-12T17:00:00.000Z'), await closeWith(500, '2026-11-13T17:00:00.000Z')];
      await reconcile();
      await refuse(third, counters(43, 505000, 2000));
      await refuse(fourth, counters(43, 505000, 2000));
      await renumber();
      expect((await submit(third)).payload).toMatchObject({ number: 44, perpetualSalesTotalMinor: 506000 });
      expect((await submit(fourth)).payload).toMatchObject({ number: 45, perpetualSalesTotalMinor: 506500 });
    });

    it('a closure refused for its number behind a superseded closure is renumbered: superseded does not block (#657)', async () => {
      const first = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const second = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await (await submit(first)).incrementalPatch({ syncStatus: 'rejected', error: { code: 'register_session_superseded', message: 'Superseded' } });
      await refuse(second, counters(0, 0, 0));
      await renumber();
      expect((await submit(second)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { number: 1, perpetualSalesTotalMinor: 2000 } });
      expect(await closure(second)).toMatchObject({ number: 1, number_retried: true });
      expect((await bucket())?.last_closure_number).toBe(1);
    });

    it('a till ahead of the store takes the store\'s counter outright: closure #6, last 6, next 7 (#657)', async () => {
      for (let i = 0; i < 10; i++) await mintClosureNumber(db.register_sessions, 'store', 'register');
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      expect((await closure(id)).number).toBe(11);
      await refuse(id, counters(5, 70000, 100));
      await renumber();
      expect(await closure(id)).toMatchObject({ number: 6, perpetual_sales_total_minor: 73000, number_retried: true });
      expect((await submit(id)).payload).toMatchObject({ number: 6, perpetualSalesTotalMinor: 73000, perpetualRefundsTotalMinor: 100 });
      expect(await bucket()).toMatchObject({ last_closure_number: 6, perpetual_sales_total_minor: 73000, perpetual_refunds_total_minor: 100 });
      expect(await mintClosureNumber(db.register_sessions, 'store', 'register')).toBe(7);
    });

    it('a second refusal stays refused and blocking, with no third number, and holds the closures behind it', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const behind = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      await refuse(id, counters(42, 600000, 2000));
      await refuse(behind, counters(42, 600000, 2000));
      const rows = await Promise.all([submit(id), submit(behind)].map(async (row) => (await row).toJSON()));
      const [closures, register] = [await Promise.all([closure(id), closure(behind)]), await readRegister(db.register_sessions)];
      await renumber();
      expect(await Promise.all([submit(id), submit(behind)].map(async (row) => (await row).toJSON()))).toStrictEqual(rows);
      expect(rows[0]).toMatchObject({ syncStatus: 'rejected', error: { code: 'register_closure_number_invalid' }, payload: { number: 42 } });
      expect(await Promise.all([closure(id), closure(behind)])).toStrictEqual(closures);
      expect(await readRegister(db.register_sessions)).toStrictEqual(register);
    });

    it('closures queued behind a refused one renumber with it in one pass, keep their retry, and the next close mints after them (#657)', async () => {
      const ids = [await closeWith(3000, '2026-11-10T17:00:00.000Z'), await closeWith(2000, '2026-11-11T17:00:00.000Z'),
        await closeWith(1000, '2026-11-12T17:00:00.000Z')];
      const elsewhere = await closeWith(500, '2026-11-12T18:00:00.000Z', 'other');
      await reconcile();
      expect((await Promise.all(ids.map(closure))).map(({ number }) => number)).toStrictEqual([1, 2, 3]);
      const sent = await Promise.all(ids.map(async (id) => (await submit(id)).commandId));
      const other = [(await submit(elsewhere)).toJSON(), await closure(elsewhere)];
      await refuse(ids[0], counters(41, 500000, 2000));
      await renumber();
      const rows = await Promise.all(ids.map(closure));
      expect(rows.map(({ number }) => number)).toStrictEqual([42, 43, 44]);
      expect(rows.map((row) => row.perpetual_sales_total_minor)).toStrictEqual([503000, 505000, 506000]);
      expect(rows.map((row) => row.number_retried === true)).toStrictEqual([true, false, false]);
      const commands = await Promise.all(ids.map(async (id) => (await submit(id)).toJSON()));
      expect(commands.map(({ syncStatus, payload }) => [syncStatus, payload.number, payload.perpetualSalesTotalMinor]))
        .toStrictEqual([['pending', 42, 503000], ['pending', 43, 505000], ['pending', 44, 506000]]);
      commands.forEach(({ commandId }, index) => expect(commandId).not.toBe(sent[index]));
      expect([(await submit(elsewhere)).toJSON(), await closure(elsewhere)]).toStrictEqual(other);
      expect(await bucket()).toMatchObject({ last_closure_number: 44, perpetual_sales_total_minor: 506000 });
      expect(await mintClosureNumber(db.register_sessions, 'store', 'register')).toBe(45);
    });

    it('a refused closure of another store is not renumbered, nor this store\'s closure queued behind it (#657)', async () => {
      const elsewhere = await closeWith(3000, '2026-11-10T17:00:00.000Z', 'other');
      const behind = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await refuse(elsewhere, counters(41, 500000, 2000));
      const read = async () => [(await submit(elsewhere)).toJSON(), (await submit(behind)).toJSON(), await closure(elsewhere),
        await closure(behind), await readRegister(db.register_sessions)];
      const before = await read();
      await renumber();
      expect(await read()).toStrictEqual(before);
    });

    it('K3: a closure the store accepted after the refused one is never renumbered', async () => {
      const [a, b, c] = [await closeWith(3000, '2026-11-10T17:00:00.000Z'), await closeWith(2000, '2026-11-11T17:00:00.000Z'),
        await closeWith(1000, '2026-11-12T17:00:00.000Z')];
      await reconcile();
      await (await submit(a)).incrementalPatch({ syncStatus: 'applied' });
      expect((await submit(c)).payload.number).toBe((await closure(c)).number);
      await (await submit(c)).incrementalPatch({ syncStatus: 'applied' });
      await refuse(b, counters(41, 500000, 2000));
      const before = [await closure(c), (await submit(c)).toJSON()];
      await renumber();
      expect(await closure(b)).toMatchObject({ number: 42, perpetual_sales_total_minor: 502000, number_retried: true });
      expect([await closure(c), (await submit(c)).toJSON()]).toStrictEqual(before);
      expect(before[1]).toMatchObject({ syncStatus: 'applied', payload: { number: 3 } });
    });

    /** Rewrites a stored closure as one written before `store_key` existed: absent, or `null` when `key` is null. */
    const unkey = async (id: string, key?: null) => (await db.closures.findOne(id).exec(true))
      .incrementalModify(({ store_key: _key, ...rest }) => (key === null ? { ...rest, store_key: null } : rest));

    it('a refused closure with no store_key is renumbered from the store\'s counter', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      await unkey(id);
      expect(await closure(id)).not.toHaveProperty('store_key');
      await refuse(id, counters(41, 500000, 2000));
      const { error: _refusal, ...before } = (await submit(id)).toJSON();
      await renumber();
      const after = (await submit(id)).toJSON();
      expect(after).toStrictEqual({ ...before, commandId: after.commandId, syncStatus: 'pending', updatedAt: after.updatedAt,
        payload: { ...before.payload, number: 42, perpetualSalesTotalMinor: 503000, perpetualRefundsTotalMinor: 2000 } });
      expect(after.commandId).not.toBe(before.commandId);
      const row = await closure(id);
      expect(row).toMatchObject({ number: 42, perpetual_sales_total_minor: 503000, perpetual_refunds_total_minor: 2000, number_retried: true });
      expect(row).not.toHaveProperty('store_key');
      expect(await bucket()).toMatchObject({ last_closure_number: 42, perpetual_sales_total_minor: 503000 });
    });

    it('a later unsent closure with store_key null is renumbered in the same pass, after a keyed one', async () => {
      const ids = [await closeWith(3000, '2026-11-10T17:00:00.000Z'), await closeWith(2000, '2026-11-11T17:00:00.000Z'),
        await closeWith(1000, '2026-11-12T17:00:00.000Z')];
      await reconcile();
      await unkey(ids[1], null);
      const sent = await Promise.all(ids.map(async (id) => (await submit(id)).commandId));
      await refuse(ids[0], counters(41, 500000, 2000));
      await renumber();
      const rows = await Promise.all(ids.map(closure));
      expect(rows.map(({ store_key }) => store_key)).toStrictEqual(['store', null, 'store']);
      expect(rows.map(({ number }) => number)).toStrictEqual([42, 43, 44]);
      expect(rows.map((row) => row.perpetual_sales_total_minor)).toStrictEqual([503000, 505000, 506000]);
      expect(rows.map((row) => row.number_retried === true)).toStrictEqual([true, false, false]);
      const commands = await Promise.all(ids.map(async (id) => (await submit(id)).toJSON()));
      expect(commands.map(({ syncStatus, payload }) => [syncStatus, payload.number, payload.perpetualSalesTotalMinor]))
        .toStrictEqual([['pending', 42, 503000], ['pending', 43, 505000], ['pending', 44, 506000]]);
      commands.forEach(({ commandId }, index) => expect(commandId).not.toBe(sent[index]));
      expect(await bucket()).toMatchObject({ last_closure_number: 44, perpetual_sales_total_minor: 506000 });
    });

    it('a closure of another store is still left alone', async () => {
      const elsewhere = await closeWith(3000, '2026-11-10T17:00:00.000Z', 'other');
      const behind = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await unkey(behind);
      await refuse(elsewhere, counters(41, 500000, 2000));
      const read = async () => [(await submit(elsewhere)).toJSON(), (await submit(behind)).toJSON(), await closure(elsewhere),
        await closure(behind), await readRegister(db.register_sessions)];
      const before = await read();
      expect(before[2]).toMatchObject({ store_key: 'other', number: 1 });
      await renumber();
      expect(await read()).toStrictEqual(before);
    });

    it('a second refusal of a renumbered keyless closure writes nothing', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const behind = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await unkey(id);
      await unkey(behind, null);
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      await refuse(id, counters(42, 600000, 2000));
      await refuse(behind, counters(42, 600000, 2000));
      const rows = await Promise.all([submit(id), submit(behind)].map(async (row) => (await row).toJSON()));
      const [closures, register] = [await Promise.all([closure(id), closure(behind)]), await readRegister(db.register_sessions)];
      await renumber();
      expect(await Promise.all([submit(id), submit(behind)].map(async (row) => (await row).toJSON()))).toStrictEqual(rows);
      expect(rows[0]).toMatchObject({ syncStatus: 'rejected', error: { code: 'register_closure_number_invalid' }, payload: { number: 42 } });
      expect(await Promise.all([closure(id), closure(behind)])).toStrictEqual(closures);
      expect(await readRegister(db.register_sessions)).toStrictEqual(register);
    });

    it('a closure closed before the refused one, still pending ahead of it, keeps its number, command id and payload (#657)', async () => {
      const ahead = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const id = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const [command, row] = [(await submit(ahead)).toJSON(), await closure(ahead)];
      await refuse(id, counters(41, 500000, 2000));
      await renumber();
      expect((await submit(ahead)).toJSON()).toStrictEqual(command);
      expect(await closure(ahead)).toStrictEqual(row);
      expect(await closure(id)).toMatchObject({ number: 42, perpetual_sales_total_minor: 502000, number_retried: true });
      expect((await bucket())?.last_closure_number).toBe(42);
    });

    it('a pending closure and an unreconciled one behind the refused #1 renumber to #43 and #44 without spending their retry (#657)', async () => {
      const first = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const second = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      const third = await closeWith(1000, '2026-11-12T17:00:00.000Z');
      expect(await db.register_commands.findOne(`closure.submit:${third}`).exec()).toBeNull();
      const pending = (await submit(second)).toJSON();
      expect(pending).toMatchObject({ syncStatus: 'pending', payload: { number: 2, perpetualSalesTotalMinor: 5000 } });
      // The store's totals are the till's own, so only the numbers move: the pending command is rewritten for its number.
      await refuse(first, counters(41, 0, 0));
      await renumber();
      const rows = await Promise.all([first, second, third].map(closure));
      expect(rows.map(({ number }) => number)).toStrictEqual([42, 43, 44]);
      expect(rows.map((row) => row.perpetual_sales_total_minor)).toStrictEqual([3000, 5000, 6000]);
      expect(rows.map((row) => row.number_retried === true)).toStrictEqual([true, false, false]);
      const after = (await submit(second)).toJSON();
      expect(after).toStrictEqual({ ...pending, commandId: after.commandId, updatedAt: after.updatedAt,
        payload: { ...pending.payload, number: 43 } });
      expect(after.commandId).not.toBe(pending.commandId);
      expect(await db.register_commands.findOne(`closure.submit:${third}`).exec()).toBeNull();
      expect(await bucket()).toMatchObject({ last_closure_number: 44, perpetual_sales_total_minor: 6000 });
      expect(await mintClosureNumber(db.register_sessions, 'store', 'register')).toBe(45);
    });

    it('a closure refused with another code is not renumbered, nor the closure queued behind it, even when its refusal carries counters', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const behind = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await (await submit(id)).incrementalPatch({ syncStatus: 'rejected',
        error: { code: 'register_closure_exists', message: 'Exists', data: counters(41, 500000, 2000) } });
      const read = async () => [(await submit(id)).toJSON(), (await submit(behind)).toJSON(), await closure(id), await closure(behind),
        await readRegister(db.register_sessions)];
      const before = await read();
      await renumber();
      expect(await read()).toStrictEqual(before);
    });

    it('a closure behind another refusal is not renumbered until that refusal clears', async () => {
      const first = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      const second = await closeWith(2000, '2026-11-11T17:00:00.000Z');
      await reconcile();
      await (await submit(first)).incrementalPatch({ syncStatus: 'rejected', error: { code: 'register_approval_required', message: 'Approval' } });
      await refuse(second, counters(41, 500000, 2000));
      const row = (await submit(second)).toJSON();
      await renumber();
      expect((await submit(second)).toJSON()).toStrictEqual(row);
      await (await submit(first)).incrementalPatch({ syncStatus: 'applied' });
      await renumber();
      expect((await submit(second)).payload).toMatchObject({ number: 42, perpetualSalesTotalMinor: 502000 });
    });

    it('missing or malformed counters leave the row refused and write nothing', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      for (const data of [undefined, {}, { counters: null }, { counters: { lastClosureNumber: '41', perpetualSalesTotalMinor: 0, perpetualRefundsTotalMinor: 0 } },
        { counters: { lastClosureNumber: 41, perpetualSalesTotalMinor: 1.5, perpetualRefundsTotalMinor: 0 } },
        { counters: { lastClosureNumber: 41, perpetualSalesTotalMinor: 0 } }, { counters: { lastClosureNumber: -1, perpetualSalesTotalMinor: 0, perpetualRefundsTotalMinor: 0 } }]) {
        await refuse(id, data);
        const [row, before, register] = [(await submit(id)).toJSON(), await closure(id), await readRegister(db.register_sessions)];
        await renumber();
        expect((await submit(id)).toJSON()).toStrictEqual(row);
        expect(await closure(id)).toStrictEqual(before);
        expect(await readRegister(db.register_sessions)).toStrictEqual(register);
      }
      // The same row, refused with whole counters, is renumbered: only the figures kept it refused.
      await refuse(id, counters(0, 0, 0));
      await renumber();
      expect((await submit(id)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { number: 1, perpetualSalesTotalMinor: 3000 } });
      expect((await closure(id)).number_retried).toBe(true);
    });

    it('running adoption twice renumbers once, and a renumber interrupted before its command row is finished from the closure row', async () => {
      const id = await closeWith(3000, '2026-11-10T17:00:00.000Z');
      await reconcile();
      await refuse(id, counters(41, 500000, 2000));
      await Promise.all([renumber(), renumber()]);
      const once = (await submit(id)).toJSON();
      await renumber();
      expect((await submit(id)).toJSON()).toStrictEqual(once);
      expect(once.payload.number).toBe(42);
      // A crash after the closure row was written: the command still carries the refused number.
      await (await submit(id)).incrementalPatch({ syncStatus: 'rejected', payload: { ...once.payload, number: 1 },
        error: { code: 'register_closure_number_invalid', message: 'Number', data: counters(41, 500000, 2000) } });
      await renumber();
      expect((await submit(id)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { number: 42, perpetualSalesTotalMinor: 503000 } });
      expect((await submit(id)).commandId).not.toBe(once.commandId);
      expect((await closure(id)).number).toBe(42);
      expect((await bucket())?.last_closure_number).toBe(42);
    });
  });

  describe('settling perpetual refunds to the store (rule R)', () => {
    const settle = () => adoptRegisterResults({ commands: db.register_commands, sessions: db.register_sessions,
      registerId: 'register', host: db.register_sessions, storeKey: 'store', closures: db.closures });
    const bucket = async () => (await readRegister(db.register_sessions))?.stores.store?.registers?.register;
    const refunds = async () => (await bucket())?.perpetual_refunds_total_minor;
    const submit = (id: string) => db.register_commands.findOne(`closure.submit:${id}`).exec(true);
    const closure = async (id: string) => (await db.closures.findOne(id).exec(true)).toJSON();
    const counters = (lastClosureNumber: number, perpetualSalesTotalMinor: number, perpetualRefundsTotalMinor: number) =>
      ({ lastClosureNumber, perpetualSalesTotalMinor, perpetualRefundsTotalMinor });
    /** The store applied the closure's submit: its counters, and `closure.number` unless `number` is null. */
    const apply = async (id: string, store: Record<string, unknown>, number: number | null) => (await submit(id)).incrementalPatch({
      syncStatus: 'applied', result: { counters: store, ...(number === null ? {} : { closure: { serverClosureId: 'x', number } }) } as RegisterCommand['result'] });
    const refuse = async (id: string, code: string, data?: Record<string, unknown>) => (await submit(id)).incrementalPatch({
      syncStatus: 'rejected', error: { code, message: 'Refused', ...(data ? { data } : {}) } });
    /** A later session whose applied open carries the store's counters. */
    const openAnswered = async (store: ReturnType<typeof counters>) => {
      const s = await openSession(db.register_sessions, { registerId: 'register', expectedFloatMinor: 10000,
        countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 28 }, storeKey: 'store' });
      await reconcile();
      await (await command(s.id)).incrementalPatch({ syncStatus: 'applied', result: { counters: store } });
    };
    const day = (n: number) => `2026-11-1${n}T17:00:00.000Z`;
    /** Opens, closes and writes a closure with one cash sale of `salesMinor` and one applied cash refund of `refundsMinor`. */
    const closeWith = async (salesMinor: number, closedAt: string, storeKey = 'store', refundsMinor = 0) => {
      const s = await openSession(db.register_sessions, { registerId: 'register', expectedFloatMinor: 10000,
        countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 28 }, storeKey });
      await reconcile();
      const closed = await closeSession(db.register_sessions, s.id, { counted: { cash: 10000 + salesMinor - refundsMinor } });
      const sale = { id: `sale-${s.id}`, commandId: `command-${s.id}`, createdAt: closedAt, updatedAt: closedAt, currency: 'EUR',
        pricesIncludeTax: false, lines: [], subtotalMinor: salesMinor, discountMinor: 0, taxMinor: 0, totalMinor: salesMinor,
        customer: null, syncStatus: 'applied', sessionId: s.id, cashierRef: '7', taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, payments: [{ id: `pay-${s.id}`, method: 'cash', amountMinor: salesMinor }] } as PosOrder;
      const refund = { id: `refund-${s.id}`, commandId: `refund-command-${s.id}`, orderId: `sale-${s.id}`, sessionId: s.id, registerId: 'register',
        envelope: {}, status: 'applied', result: { byMethod: { cash: refundsMinor } }, createdAt: closedAt, updatedAt: closedAt } as unknown as PosRefund;
      await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey,
        session: { ...closed.toJSON(), closed_at_gmt: closedAt } as RegisterSession, counted: 10000 + salesMinor - refundsMinor, otherTenders: {},
        movements: [], orders: [sale], refunds: refundsMinor ? [refund] : [], softwareVersion: '1.0.0' });
      return s.id;
    };
    /** Closure #1 with 3000 sales and 1200 refunds (P = 1200), its submit queued. */
    const first = async () => {
      const id = await closeWith(3000, day(0), 'store', 1200);
      await reconcile();
      return id;
    };

    it('R1: the store applied the newest closure: the till takes its refunds, 1200 down to 1000', async () => {
      const id = await first();
      expect(await bucket()).toMatchObject({ last_closure_number: 1, perpetual_refunds_total_minor: 1200 });
      await apply(id, counters(1, 3000, 1000), 1);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 1, perpetual_sales_total_minor: 3000, perpetual_refunds_total_minor: 1000 });
    });

    it("C13: an applied closure the store renumbered raises the till, and the next one is the store's last plus one", async () => {
      const id = await first();
      await apply(id, counters(42, 503000, 3200), 42);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 42, perpetual_sales_total_minor: 503000, perpetual_refunds_total_minor: 3200 });
      expect((await closure(await closeWith(500, day(1)))).number).toBe(43);
    });

    it('R2: the store agrees with the till: nothing is written', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1200), 1);
      // The document's data, not its revision: adoptStoreCounters' no-op modify still bumps the revision on every run.
      const before = await readRegister(db.register_sessions);
      await settle();
      expect(await readRegister(db.register_sessions)).toStrictEqual(before);
      expect(await refunds()).toBe(1200);
      await settle();
      expect(await readRegister(db.register_sessions)).toStrictEqual(before);
      expect(await refunds()).toBe(1200);
    });

    it('R3: another till has closed since: the store\'s figure only raises, and R writes nothing', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      await openAnswered(counters(2, 9000, 1500));
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 2, perpetual_refunds_total_minor: 1500 });
    });

    it('R4: a later closure\'s submit is pending: no write until its own answer, then that answer\'s figure', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      const next = await closeWith(2000, day(1), 'store', 200);
      await reconcile();
      await settle();
      expect(await refunds()).toBe(1400);
      await apply(next, counters(2, 5000, 1200), 2);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 2, perpetual_refunds_total_minor: 1200 });
    });

    it('R5: two later closures pending: no write until both are applied, then the newest answer\'s figure', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      const [second, third] = [await closeWith(2000, day(1), 'store', 200), await closeWith(1000, day(2), 'store', 300)];
      await reconcile();
      await settle();
      expect(await refunds()).toBe(1700);
      await apply(second, counters(2, 5000, 1200), 2);
      await settle();
      expect(await refunds()).toBe(1700);
      await apply(third, counters(3, 6000, 1500), 3);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 3, perpetual_refunds_total_minor: 1500 });
    });

    it('R6: a closure above the anchor with no submit row yet: no write', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      const next = await closeWith(2000, day(1), 'store', 200);
      expect(await db.register_commands.findOne(`closure.submit:${next}`).exec()).toBeNull();
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 2, perpetual_refunds_total_minor: 1400 });
    });

    it('R7: a later closure answered with the till\'s own figure: no write, and its command is never rewritten', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      const next = await closeWith(2000, day(1), 'store', 200);
      await reconcile();
      const { commandId, payload } = (await submit(next)).toJSON();
      const row = await closure(next);
      expect(payload.perpetualRefundsTotalMinor).toBe(1400);
      await settle();
      expect(await refunds()).toBe(1400);
      const pending = (await submit(next)).toJSON();
      expect([pending.commandId, pending.payload, await closure(next)]).toStrictEqual([commandId, payload, row]);
      await apply(next, counters(2, 5000, 1400), 2);
      await settle();
      expect(await refunds()).toBe(1400);
      const after = (await submit(next)).toJSON();
      expect([after.commandId, after.payload]).toStrictEqual([commandId, payload]);
    });

    it('R8: a reserved closure not yet applied: no write', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      await mintClosureNumber(db.register_sessions, 'store', 'register', { ...(await closure(id)), id: 'draft' } as Closure);
      expect(await bucket()).toMatchObject({ closure_reservation: { applied: false, row: { id: 'draft' } } });
      await settle();
      expect(await refunds()).toBe(1200);
    });

    it('R9: a closure refused for its number: R writes nothing, and renumbering goes on as before', async () => {
      const refused = await closeWith(3000, day(0), 'store', 1200);
      const anchor = await closeWith(2000, day(1));
      await reconcile();
      await apply(anchor, counters(2, 5000, 1000), 2);
      await refuse(refused, 'register_closure_number_invalid');
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 2, perpetual_refunds_total_minor: 1200 });
      expect((await submit(refused)).syncStatus).toBe('rejected');
      await refuse(refused, 'register_closure_number_invalid', { counters: counters(41, 500000, 2000) });
      await settle();
      expect((await submit(refused)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { number: 42, perpetualRefundsTotalMinor: 3200 } });
      expect(await bucket()).toMatchObject({ last_closure_number: 42, perpetual_sales_total_minor: 503000, perpetual_refunds_total_minor: 3200 });
    });

    it('R10: a closure refused for its approval: no write', async () => {
      const refused = await closeWith(3000, day(0), 'store', 1200);
      const anchor = await closeWith(2000, day(1));
      await reconcile();
      await apply(anchor, counters(2, 5000, 1000), 2);
      await refuse(refused, 'register_approval_required');
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 2, perpetual_refunds_total_minor: 1200 });
    });

    it('R11: a resent answer, adopted twice, settles the same both times', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 1, perpetual_refunds_total_minor: 1000 });
      const once = await readRegister(db.register_sessions);
      await settle();
      expect(await readRegister(db.register_sessions)).toStrictEqual(once);
    });

    it('R12: a replayed older closure carries today\'s counters with its old number, and the newest has no closure number: no write', async () => {
      const older = await closeWith(3000, day(0), 'store', 1200);
      const newest = await closeWith(2000, day(1));
      await reconcile();
      await apply(newest, counters(2, 5000, 1000), null);
      await apply(older, counters(2, 5000, 1000), 1);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 2, perpetual_refunds_total_minor: 1200 });
    });

    it('R13: a replayed older closure beside the newest closure\'s own answer: the newest anchors', async () => {
      const older = await closeWith(3000, day(0), 'store', 1200);
      const newest = await closeWith(2000, day(1));
      await reconcile();
      await apply(newest, counters(2, 5000, 1000), 2);
      await apply(older, counters(2, 5000, 1000), 1);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 2, perpetual_refunds_total_minor: 1000 });
    });

    it('R14: a closure renumbered after another till\'s settles to its own answer', async () => {
      const id = await closeWith(3000, day(0));
      await reconcile();
      await refuse(id, 'register_closure_number_invalid', { counters: counters(41, 500000, 1200) });
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 42, perpetual_refunds_total_minor: 1200 });
      expect((await submit(id)).toJSON()).toMatchObject({ syncStatus: 'pending', payload: { number: 42 } });
      await apply(id, counters(42, 503000, 1000), 42);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 42, perpetual_refunds_total_minor: 1000 });
    });

    it('R15: never below any store figure read at the anchor\'s number', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      await openAnswered(counters(1, 3000, 1100));
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 1, perpetual_refunds_total_minor: 1100 });
    });

    it('R16: malformed counters: no write', async () => {
      const id = await first();
      for (const store of [counters(1, 3000, -5), { ...counters(1, 3000, 0), perpetualRefundsTotalMinor: '1000' },
        { perpetualSalesTotalMinor: 3000, perpetualRefundsTotalMinor: 1000 }]) {
        await apply(id, store, 1);
        await settle();
        expect(await bucket()).toMatchObject({ last_closure_number: 1, perpetual_refunds_total_minor: 1200 });
      }
    });

    it('R17: sales are never lowered: only refunds take the store\'s figure', async () => {
      const id = await first();
      await apply(id, counters(1, 1000, 1000), 1);
      await settle();
      expect(await bucket()).toMatchObject({ perpetual_sales_total_minor: 3000, perpetual_refunds_total_minor: 1000 });
    });

    it('R18: another store\'s closure numbered above the anchor does not count', async () => {
      for (let i = 0; i < 3; i++) await mintClosureNumber(db.register_sessions, 'other', 'register');
      const elsewhere = await closeWith(500, day(0), 'other');
      const id = await first();
      // The other store's submit is answered, so only its row's number is at issue.
      await (await submit(elsewhere)).incrementalPatch({ syncStatus: 'applied' });
      expect(await closure(elsewhere)).toMatchObject({ store_key: 'other', number: 4 });
      await apply(id, counters(1, 3000, 1000), 1);
      await settle();
      expect(await bucket()).toMatchObject({ last_closure_number: 1, perpetual_refunds_total_minor: 1000 });
    });

    it('R18b: another store\'s applied closure answer never anchors: this store\'s refunds are not lowered', async () => {
      for (let i = 0; i < 3; i++) await mintClosureNumber(db.register_sessions, 'other', 'register');
      const elsewhere = await closeWith(500, day(0), 'other');
      const id = await first();
      await apply(elsewhere, counters(4, 500, 0), 4);
      await apply(id, counters(1, 3000, 1000), 1);
      await settle();
      expect(await refunds()).toBe(1200);
    });

    it('R19: a closure of this store above the anchor, with no submit and no number in the bucket: no write', async () => {
      const id = await first();
      await apply(id, counters(1, 3000, 1000), 1);
      await db.closures.insert({ ...(await closure(id)), id: 'later', number: 2, store_key: 'store' } as Closure);
      expect(await bucket()).toMatchObject({ last_closure_number: 1 });
      await settle();
      expect(await refunds()).toBe(1200);
    });

    it('R20: an older answer with the till\'s inflated figure never raises refunds above the newest answer\'s', async () => {
      const one = await closeWith(3000, day(0), 'store', 1500);
      await reconcile();
      expect(await refunds()).toBe(1500);
      await apply(one, counters(1, 3000, 1500), 1);
      const two = await closeWith(2000, day(1), 'store', 100);
      await reconcile();
      expect(await refunds()).toBe(1600);
      await apply(two, counters(2, 5000, 1000), 2);
      await settle();
      expect(await refunds()).toBe(1000);
      await settle();
      expect(await refunds()).toBe(1000);
      const three = await closeWith(1000, day(2), 'store', 200);
      await reconcile();
      await settle();
      expect(await closure(three)).toMatchObject({ perpetual_refunds_total_minor: 1200 });
      expect((await submit(three)).payload.perpetualRefundsTotalMinor).toBe(1200);
      expect(await refunds()).toBe(1200);
    });

    it('R21: a final refusal of an earlier closure does not block: the newest answer\'s figure', async () => {
      const id = await first();
      const next = await closeWith(2000, day(1));
      await reconcile();
      expect(await refunds()).toBe(1200);
      await refuse(id, 'register_session_superseded');
      await apply(next, counters(2, 5000, 1000), 2);
      await settle();
      expect(await refunds()).toBe(1000);
    });

    it('R22: a refusal the outbox resends blocks: no write', async () => {
      const id = await first();
      const next = await closeWith(2000, day(1));
      await reconcile();
      expect(await refunds()).toBe(1200);
      await refuse(id, 'network_timeout');
      await apply(next, counters(2, 5000, 1000), 2);
      await settle();
      expect(await refunds()).toBe(1200);
    });

    it('R23: an older closure still pending while a newer one is applied: no write', async () => {
      const id = await first();
      const next = await closeWith(2000, day(1));
      await reconcile();
      expect(await refunds()).toBe(1200);
      const before = await submit(id);
      expect(before.syncStatus).toBe('pending');
      await apply(next, counters(2, 5000, 1000), 2);
      await settle();
      expect(await refunds()).toBe(1200);
      const after = await submit(id);
      expect(after.syncStatus).toBe('pending');
      expect(after.commandId).toBe(before.commandId);
      expect(after.payload).toStrictEqual(before.payload);
    });

    describe('the store gives its number and maybe no totals (#3335)', () => {
      const report = async (id: string) => {
        const { number, perpetual_sales_total_minor: sales, perpetual_refunds_total_minor: refunded } = await closure(id);
        const { commandId, syncStatus, payload } = (await submit(id)).toJSON();
        expect(payload).toMatchObject({ number, perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunded });
        return { number, sales, refunds: refunded, commandId, syncStatus };
      };
      /** Three applied reports (100.00 sales, 5.00 refunds), then reports 4 and 5 (10.00 and 20.00 sales, 1.00 and 2.00 refunds), queued. */
      const fiveReports = async () => {
        for (const [n, sales, refunded] of [[0, 5000, 500], [1, 3000, 0], [2, 2000, 0]]) {
          const id = await closeWith(sales, day(n), 'store', refunded);
          await reconcile();
          await (await submit(id)).incrementalPatch({ syncStatus: 'applied' });
        }
        const four = await closeWith(1000, day(3), 'store', 100), five = await closeWith(2000, day(4), 'store', 200);
        await reconcile();
        expect(await report(four)).toMatchObject({ number: 4, sales: 11000, refunds: 600 });
        expect(await report(five)).toMatchObject({ number: 5, sales: 13000, refunds: 800 });
        return [four, five];
      };

      it("T13: refused with the number alone, the unsent reports take the store's next numbers and keep this till's totals", async () => {
        const [four, five] = await fiveReports();
        const before = [(await report(four)).commandId, (await report(five)).commandId];
        await refuse(four, 'register_closure_number_invalid', { counters: { lastClosureNumber: 9 } });
        await refuse(five, 'register_closure_number_invalid', { counters: { lastClosureNumber: 9 } });
        await settle();
        const after = [await report(four), await report(five)];
        expect(after).toMatchObject([{ number: 10, sales: 11000, refunds: 600, syncStatus: 'pending' }, { number: 11, sales: 13000, refunds: 800, syncStatus: 'pending' }]);
        for (const [index, { commandId }] of after.entries()) expect(commandId).not.toBe(before[index]);
        expect(await bucket()).toMatchObject({ last_closure_number: 11, perpetual_sales_total_minor: 13000, perpetual_refunds_total_minor: 800 });
        await settle();
        expect([await report(four), await report(five)]).toStrictEqual(after);
        expect(await closure(await closeWith(500, day(5)))).toMatchObject({ number: 12, perpetual_sales_total_minor: 13500, perpetual_refunds_total_minor: 800 });
      });

      /** 100.00 sales and 5.00 refunds applied, then report 4 (10.00, 1.00), a store total of 500.00 and 30.00 taken over, and report 5 (20.00, 2.00). */
      const takenOver = async () => {
        const id = await closeWith(10000, day(0), 'store', 500);
        await reconcile();
        await (await submit(id)).incrementalPatch({ syncStatus: 'applied' });
        await adoptStoreCounters(db.register_sessions, 'store', 'register', [{ lastClosureNumber: 3 }]);
        const four = await closeWith(1000, day(1), 'store', 100);
        await adoptStoreCounters(db.register_sessions, 'store', 'register', [{ perpetualSalesTotalMinor: 50000, perpetualRefundsTotalMinor: 3000 }]);
        const five = await closeWith(2000, day(2), 'store', 200);
        await reconcile();
        expect(await report(four)).toMatchObject({ number: 4, sales: 11000, refunds: 600 });
        expect(await report(five)).toMatchObject({ number: 5, sales: 52000, refunds: 3200 });
        return [four, five];
      };

      it.each([
        ['the last report is the highest', undefined, { perpetual_sales_total_minor: 52000, perpetual_refunds_total_minor: 3200 }],
        ['a higher store total came after it', { perpetualSalesTotalMinor: 60000, perpetualRefundsTotalMinor: 4000 },
          { perpetual_sales_total_minor: 60000, perpetual_refunds_total_minor: 4000 }],
      ])('C1: refused with the number alone after a store total was taken over, every report keeps its totals (%s)', async (_, later, totals) => {
        const [four, five] = await takenOver();
        if (later) await adoptStoreCounters(db.register_sessions, 'store', 'register', [later]);
        const before = [(await report(four)).commandId, (await report(five)).commandId];
        await refuse(four, 'register_closure_number_invalid', { counters: { lastClosureNumber: 9 } });
        await settle();
        const after = [await report(four), await report(five)];
        expect(after).toMatchObject([{ number: 10, sales: 11000, refunds: 600, syncStatus: 'pending' }, { number: 11, sales: 52000, refunds: 3200, syncStatus: 'pending' }]);
        for (const [index, { commandId }] of after.entries()) expect(commandId).not.toBe(before[index]);
        expect(await bucket()).toMatchObject({ last_closure_number: 11, ...totals });
        await settle();
        expect([await report(four), await report(five)]).toStrictEqual(after);
        expect(await closure(await closeWith(500, day(3)))).toMatchObject({ number: 12, perpetual_sales_total_minor: totals.perpetual_sales_total_minor + 500,
          perpetual_refunds_total_minor: totals.perpetual_refunds_total_minor });
      });

      it("T1: refused with all three counters, the reports chain from the store's as before", async () => {
        const [four, five] = await fiveReports();
        await refuse(four, 'register_closure_number_invalid', { counters: counters(9, 50000, 3000) });
        await settle();
        expect(await report(four)).toMatchObject({ number: 10, sales: 51000, refunds: 3100, syncStatus: 'pending' });
        expect(await report(five)).toMatchObject({ number: 11, sales: 53000, refunds: 3300, syncStatus: 'pending' });
        expect(await bucket()).toMatchObject({ last_closure_number: 11, perpetual_sales_total_minor: 53000, perpetual_refunds_total_minor: 3300 });
        expect(await closure(await closeWith(500, day(5)))).toMatchObject({ number: 12, perpetual_sales_total_minor: 53500, perpetual_refunds_total_minor: 3300 });
      });

      it("T1: refused with all three counters below the till's own, the register document comes down to the store's", async () => {
        const [four, five] = await fiveReports();
        await refuse(four, 'register_closure_number_invalid', { counters: counters(9, 5000, 300) });
        await settle();
        expect(await report(four)).toMatchObject({ number: 10, sales: 6000, refunds: 400, syncStatus: 'pending' });
        expect(await report(five)).toMatchObject({ number: 11, sales: 8000, refunds: 600, syncStatus: 'pending' });
        expect(await bucket()).toMatchObject({ last_closure_number: 11, perpetual_sales_total_minor: 8000, perpetual_refunds_total_minor: 600 });
        expect(await closure(await closeWith(500, day(5)))).toMatchObject({ number: 12, perpetual_sales_total_minor: 8500, perpetual_refunds_total_minor: 600 });
      });

      it('T14: an applied answer without counters is final: no second send and the register document stays', async () => {
        const id = await first();
        // Refused with the store's last number alone, so it was sent again as number 10.
        await refuse(id, 'register_closure_number_invalid', { counters: { lastClosureNumber: 9 } });
        await settle();
        expect(await report(id)).toMatchObject({ number: 10, sales: 3000, refunds: 1200, syncStatus: 'pending' });
        // The connector hands the store's total_mismatch finding on as this: applied under the same number, no counters.
        await (await submit(id)).incrementalPatch({ syncStatus: 'applied', result: { closure: { serverClosureId: 'x', number: 10 } } });
        const before = [(await submit(id)).toJSON(), await closure(id), await readRegister(db.register_sessions)];
        await settle();
        await reconcile();
        expect([(await submit(id)).toJSON(), await closure(id), await readRegister(db.register_sessions)]).toStrictEqual(before);
      });

      it('T15: an applied answer with the number alone raises the number and leaves both totals', async () => {
        const id = await first();
        await apply(id, { lastClosureNumber: 42 }, 42);
        await settle();
        expect(await bucket()).toMatchObject({ last_closure_number: 42, perpetual_sales_total_minor: 3000, perpetual_refunds_total_minor: 1200 });
      });
    });
  });

  describe('adoptStoreTotals (#3335)', () => {
    const totals = { lastClosureNumber: 9, perpetualSalesTotalMinor: 50000, perpetualRefundsTotalMinor: 2000 };
    const row: RegisterInfo = { id: 'register', name: 'Till', storeId: '18', counters: { lastClosureNumber: 9 } };
    const raised = { last_closure_number: 9, perpetual_sales_total_minor: 50000, perpetual_refunds_total_minor: 2000 };
    let orders: RxCollection<PosOrder>, refunds: PosRefundCollection;
    beforeEach(async () => {
      orders = (await db.addCollections({ pos_orders: posOrderCollection() })).pos_orders;
      refunds = await addPosRefundCollection(db as unknown as RxDatabase);
    });
    const bucket = async () => (await readRegister(db.register_sessions))?.stores.store?.registers?.register;
    const take = (read: () => Promise<RegisterInfo['counters'] | undefined>, info = row) => adoptStoreTotals({ host: db.register_sessions,
      storeKey: 'store', row: info, read, sessions: db.register_sessions, orders, refunds });
    const refund = (sessionId: string, more: Partial<PosRefund> = {}) => refunds.insert({ id: uuidv7(), commandId: uuidv7(), orderId: 'sale', sessionId,
      registerId: 'register', envelope: {} as PosRefund['envelope'], status: 'pending', createdAt: now, updatedAt: now, ...more });
    const sell = (sessionId: string) => orders.insert({ id: uuidv7(), commandId: uuidv7(), createdAt: now, updatedAt: now, currency: 'EUR', pricesIncludeTax: false,
      lines: [], payments: [], customer: null, subtotalMinor: 0, discountMinor: 0, taxMinor: 0, totalMinor: 0, syncStatus: 'pending',
      taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, sessionId });

    it('T16: raises the register without a session, and with an open one that has no order', async () => {
      await take(async () => totals);
      expect(await bucket()).toMatchObject(raised);
      await open();
      await take(async () => ({ ...totals, perpetualSalesTotalMinor: 60000 }));
      expect(await bucket()).toMatchObject({ ...raised, perpetual_sales_total_minor: 60000 });
    });

    it('T16: an order of the open session, saved before or while the store answers, writes nothing', async () => {
      const { id } = await open();
      const before = await readRegister(db.register_sessions);
      await take(async () => { await sell(id); return totals; });
      expect(await readRegister(db.register_sessions)).toStrictEqual(before);
      await take(async () => totals);
      expect(await readRegister(db.register_sessions)).toStrictEqual(before);
      await startCounting(db.register_sessions, id);
      await take(async () => totals);
      expect(await readRegister(db.register_sessions)).toStrictEqual(before);
    });

    it.each([[true, 'writes nothing'], [false, 'is raised']])('C2: the session closes while the store answers, with an order %s: the register %s', async (sold) => {
      const { id } = await open();
      const before = await readRegister(db.register_sessions);
      await take(async () => {
        if (sold) await sell(id);
        await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
        return totals;
      });
      if (sold) expect(await readRegister(db.register_sessions)).toStrictEqual(before);
      else expect(await bucket()).toMatchObject(raised);
    });

    it('C2: a session opened, sold at and closed while the store answers counts too', async () => {
      const before = await readRegister(db.register_sessions);
      await take(async () => {
        const { id } = await open();
        await sell(id);
        await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
        return totals;
      });
      expect(await readRegister(db.register_sessions)).toStrictEqual(before);
    });

    it.each<[string, string, string | undefined, boolean]>([
      ['another session', 'the open session', 'other', true], ['no session', 'the open session', undefined, true], ['another session', 'a third session', 'other', false],
    ])('PSX21: an order sold in %s with a payment of %s', async (_sold, _paid, sessionId, stops) => {
      const { id } = await open();
      const before = await readRegister(db.register_sessions);
      const order = await sell('other');
      await order.incrementalModify((doc) => {
        if (sessionId === undefined) delete doc.sessionId;
        doc.payments = [{ id: uuidv7(), method: 'cash', amountMinor: 100, takenAt: '2026-09-01T10:00:00.000Z', sessionId: stops ? id : 'third' }];
        return markOtherSession(doc);
      });
      await take(async () => totals);
      if (stops) expect(await readRegister(db.register_sessions)).toStrictEqual(before);
      else expect(await bucket()).toMatchObject(raised);
    });

    it('T16: an order of an earlier session does not count', async () => {
      const { id } = await open();
      await sell(id);
      await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
      await open();
      await take(async () => totals);
      expect(await bucket()).toMatchObject(raised);
    });

    it.each<[string, (id: string) => Promise<unknown>]>([['taken in it', (id) => refund(id)], ['refused', (id) => refund(id, { status: 'rejected' })],
      ['of an earlier session that it counts', (id) => refund('earlier', { status: 'applied', appliedSessionId: id })],
    ])('F16: the session closes while the store answers, with only a refund %s: nothing is written', async (_, refundIn) => {
      const { id } = await open();
      const before = await readRegister(db.register_sessions);
      await take(async () => {
        await refundIn(id);
        await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
        return totals;
      });
      expect(await readRegister(db.register_sessions)).toStrictEqual(before);
    });

    it('F16: a refund of an earlier session does not count', async () => {
      const { id } = await open();
      await refund(id);
      await refund('earlier', { appliedSessionId: id });
      await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
      await open();
      await take(async () => totals);
      expect(await bucket()).toMatchObject(raised);
    });

    it('T16: a read that fails or gives nothing writes nothing and does not throw', async () => {
      const before = await readRegister(db.register_sessions);
      await take(async () => { throw new Error('offline'); });
      await take(async () => undefined);
      expect(await readRegister(db.register_sessions)).toStrictEqual(before);
    });

    it('T16: a row with totals, with a currency mismatch or without counters is not asked for', async () => {
      const read = vi.fn(async () => totals), { counters: _none, ...bare } = row;
      for (const info of [{ ...row, counters: totals }, { ...row, currencyMismatch: 'unknown' as const }, { ...bare, currencyMismatch: 'other' as const }, bare]) await take(read, info);
      expect(read).not.toHaveBeenCalled();
      expect(await bucket()).toBeUndefined();
    });

    it("T16: the till's own higher total stays", async () => {
      await adoptStoreCounters(db.register_sessions, 'store', 'register', [{ perpetualSalesTotalMinor: 70000 }]);
      await take(async () => totals);
      expect(await bucket()).toMatchObject({ ...raised, perpetual_sales_total_minor: 70000 });
    });
  });
});

describe('ADR-082 unit 4: live at the store, approval status and reapproval', () => {
  const caps = { register: 3, registerApproval: { thresholdMinor: 500 } };
  const over = { counted: { cash: 9000 }, till_expected: { cash: 10000 } };
  const row = (syncStatus: RegisterCommand['syncStatus'], version: number, approval?: string) =>
    ({ syncStatus, version, payload: approval === undefined ? {} : { approval } });

  it('isLiveAtStore is true for an applied open of an open, counting or closed session', () => {
    for (const status of ['open', 'counting', 'closed'] as const) {
      expect(isLiveAtStore({ id: 's1', status }, { key: 'session.open:s1', syncStatus: 'applied' })).toBe(true);
    }
  });

  it('isLiveAtStore is false with no open row, a pending or refused one, another session\'s, or a conflict, superseded or abandoned session', () => {
    expect(isLiveAtStore(null, { key: 'session.open:s1', syncStatus: 'applied' })).toBe(false);
    expect(isLiveAtStore({ id: 's1', status: 'open' }, undefined)).toBe(false);
    expect(isLiveAtStore({ id: 's1', status: 'open' }, { key: 'session.open:s1', syncStatus: 'pending' })).toBe(false);
    expect(isLiveAtStore({ id: 's1', status: 'open' }, { key: 'session.open:s1', syncStatus: 'rejected' })).toBe(false);
    expect(isLiveAtStore({ id: 's1', status: 'open' }, { key: 'session.open:s2', syncStatus: 'applied' })).toBe(false);
    for (const status of ['conflict', 'superseded', 'abandoned'] as const) {
      expect(isLiveAtStore({ id: 's1', status }, { key: 'session.open:s1', syncStatus: 'applied' })).toBe(false);
    }
  });

  it('closureApprovalStatus is verified only once the store applies a version 3 row with a proof', () => {
    expect(closureApprovalStatus(over, null, caps)).toBe('unverified'); // offline: no row yet
    expect(closureApprovalStatus(over, row('pending', 1), caps)).toBe('unverified'); // queued without a proof
    expect(closureApprovalStatus(over, row('pending', 3, 'proof'), caps)).toBe('unverified');
    expect(closureApprovalStatus(over, row('rejected', 3, 'proof'), caps)).toBe('unverified');
    expect(closureApprovalStatus(over, row('rejected', 1), caps)).toBe('unverified');
    expect(closureApprovalStatus(over, row('applied', 1), caps)).toBe('unverified'); // recorded without a check
    expect(closureApprovalStatus(over, row('applied', 1, 'proof'), caps)).toBe('unverified'); // a version 1 row is never checked
    expect(closureApprovalStatus(over, row('applied', 3, ''), caps)).toBe('unverified');
    expect(closureApprovalStatus(over, row('applied', 3, 'proof'), caps)).toBe('verified');
  });

  it('closureApprovalStatus is not_required below the threshold, below contract 3 or without the store\'s registerApproval', () => {
    const applied = row('applied', 1);
    expect(closureApprovalStatus({ counted: { cash: 9500 }, till_expected: { cash: 10000 } }, applied, caps)).toBe('not_required');
    expect(closureApprovalStatus({ counted: { cash: 9499 }, till_expected: { cash: 10000 } }, applied, caps)).toBe('unverified');
    expect(closureApprovalStatus(over, applied, { register: 2, registerApproval: { thresholdMinor: 500 } })).toBe('not_required');
    expect(closureApprovalStatus(over, applied, { register: 3 })).toBe('not_required');
    expect(closureApprovalStatus(over, applied, undefined)).toBe('not_required');
  });

  describe('reapproveClosure', () => {
    let db: RxDatabase<{ register_commands: RegisterCommandCollection }>;
    const now = '2026-11-10T12:00:00.000Z';
    const key = 'closure.submit:c1';
    const payload = { closureId: 'c1', sessionId: 's1', registerId: 'register', number: 4, counted: { cash: 9000 },
      tillExpected: { cash: 10000 }, approvedBy: '8', approval: 'old-proof', orderIds: ['o1'] };
    beforeEach(async () => {
      db = await createRxDatabase({ name: `reapprove${Math.random().toString(36).slice(2)}`,
        storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
      await db.addCollections({ register_commands: registerCommandCollection() });
    });
    afterEach(async () => { await db.remove(); });
    const seed = (patch: Partial<RegisterCommand> = {}) => db.register_commands.insert({ key, registerId: 'register', seq: 7,
      commandId: 'old-command', type: 'register.closure.submit', version: 3, payload, createdAt: '2026-11-10T09:00:00.000Z',
      updatedAt: '2026-11-10T10:00:00.000Z', syncStatus: 'rejected',
      error: { code: 'register_approval_invalid', message: 'Refused', data: { reason: 'expired' } }, ...patch });
    const reapprove = (input: Partial<Parameters<typeof reapproveClosure>[0]> = {}) => reapproveClosure({ commands: db.register_commands,
      closureId: 'c1', approval: 'new-proof', approvedBy: '9', registerContract: 3, now, ...input });
    const current = async () => (await db.register_commands.findOne(key).exec(true)).toJSON();

    for (const code of ['register_approval_required', 'register_approval_invalid']) {
      it(`requeues a closure refused ${code} in its ledger place with a new command id, version 3 and the new proof`, async () => {
        const { error: _refused, ...before } = (await seed({ version: 1, error: { code, message: 'Refused' } })).toJSON();
        await reapprove();
        const after = await current();
        expect(after).toStrictEqual({ ...before, commandId: after.commandId, version: 3, syncStatus: 'pending', updatedAt: now,
          payload: { ...payload, approval: 'new-proof', approvedBy: '9' } });
        expect(after.commandId).not.toBe('old-command');
        expect(after).not.toHaveProperty('error');
        expect(await db.register_commands.find().exec()).toHaveLength(1);
      });
    }

    const held = [{ clientPaymentId: 'one', method: 'cash', amountMinor: 10 }];
    it.each([8, 7])('C12 reapproves a v8 closure at contract %i', async registerContract => {
      const lists = { leftOut: { orderIds: ['o'], paymentIds: ['p'] }, latePayments: [
        { clientOrderId: 'a', clientPaymentId: 'b', sessionId: 's', state: 'captured', amountMinor: 10 },
      ] };
      await seed({ version: 8, payload: { ...payload, heldPayments: held, ...lists } });
      await reapprove({ registerContract });
      const after = await current();
      expect(after.version).toBe(registerContract);
      expect(after.payload).toStrictEqual({ ...payload, heldPayments: held, ...(registerContract === 8 ? lists : {}),
        approval: 'new-proof', approvedBy: '9' });
    });

    it.each([
      ['C3', 7, 7, 7, held], ['C3', 7, 7, 7, []], ['C4', 7, 6, 5, held], ['C4', 7, 5, 5, held],
      ['C5', 7, 4, 4, held], ['C5', 7, 3, 3, held], ['C6', 5, 7, 5, held],
    ] as const)('%s reapprove v%i at contract %i as %i with %j', async (_, version, registerContract, next, heldPayments) => {
      const openingFloat = { countedMinor: 10000 }, countNote = 'Short';
      const refundIds = heldPayments.length ? ['own', 'late'] : [];
      await seed({ version, payload: { ...payload, openingFloat, countNote, refundIds, heldPayments } });
      await reapprove({ registerContract });
      const after = await current();
      expect(after.version).toBe(next);
      expect(after.payload).toStrictEqual({ ...payload, ...(next >= 4 ? { openingFloat } : {}), ...(next >= 5 ? { countNote } : {}),
        ...(next >= 7 ? { refundIds, heldPayments } : {}), approval: 'new-proof', approvedBy: '9' });
      if (next === 7) expect(Object.keys(after.payload).slice(-4)).toEqual(['countNote', 'refundIds', 'heldPayments', 'approval']);
    });

    it.each([['R-note5', 5], ['R-note5-down', 4]] as const)('(%s) reapproves a v5 row at contract %i', async (_label, registerContract) => {
      const openingFloat = { countedMinor: 10000 };
      await seed({ version: 5, payload: { ...payload, openingFloat, countNote: 'Till short' } });
      await reapprove({ registerContract });
      const after = await current();
      expect(after.version).toBe(registerContract);
      expect(after.payload).toStrictEqual({ ...payload, openingFloat, ...(registerContract === 5 ? { countNote: 'Till short' } : {}),
        approval: 'new-proof', approvedBy: '9' });
    });

    it('(R-note4) drops a note on a v4 row even when the store advertises 5', async () => {
      await seed({ version: 4, payload: { ...payload, countNote: 'Till short' } });
      await reapprove({ registerContract: 5 });
      const after = await current();
      expect(after.version).toBe(4);
      expect(after.payload).not.toHaveProperty('countNote');
    });

    it('(R-note5-at-3) a v5 row reapproved at contract 3 goes to version 3 without the float or the note', async () => {
      await seed({ version: 5, payload: { ...payload, openingFloat: { countedMinor: 10000 }, countNote: 'Till short' } });
      await reapprove({ registerContract: 3 });
      const after = await current();
      expect(after.version).toBe(3);
      expect(after.payload).toStrictEqual({ ...payload, approval: 'new-proof', approvedBy: '9' });
    });

    it('(R-float4) a version-4 row keeps version 4 and its openingFloat', async () => {
      const openingFloat = { countedMinor: 5000 };
      await seed({ version: 4, payload: { ...payload, openingFloat } });
      await reapprove({ registerContract: 4 });
      const after = await current();
      expect(after.version).toBe(4);
      expect(after.payload).toStrictEqual({ ...payload, openingFloat, approval: 'new-proof', approvedBy: '9' });
    });

    it('(R-float4-down) a v4 row reapproved at contract 3 goes to version 3 without the float', async () => {
      await seed({ version: 4, payload: { ...payload, openingFloat: { countedMinor: 5000 } } });
      await reapprove({ registerContract: 3 });
      const after = await current();
      expect(after.version).toBe(3);
      expect(after.payload).toStrictEqual({ ...payload, approval: 'new-proof', approvedBy: '9' });
      expect(after.payload).not.toHaveProperty('openingFloat');
    });

    it('(R-float3) a row below version 4 that carries openingFloat (6.10.0) is requeued at version 3 without it', async () => {
      await seed({ version: 3, payload: { ...payload, openingFloat: { countedMinor: 5000 } } });
      await reapprove();
      const after = await current();
      expect(after.version).toBe(3);
      expect(after.payload).toStrictEqual({ ...payload, approval: 'new-proof', approvedBy: '9' });
      expect(after.payload).not.toHaveProperty('openingFloat');
    });

    it('refuses below contract 3, without a proof or approver, and for a row the store did not refuse for its approval, writing nothing', async () => {
      await expect(reapprove()).rejects.toMatchObject({ code: 'REGISTER_REAPPROVE_NOT_REFUSED' }); // no row
      const before = (await seed()).toJSON();
      const refusals: Array<[Partial<Parameters<typeof reapproveClosure>[0]>, string]> = [
        [{ registerContract: 2 }, 'REGISTER_REAPPROVE_UNSUPPORTED'], [{ registerContract: undefined }, 'REGISTER_REAPPROVE_UNSUPPORTED'],
        [{ approval: '' }, 'REGISTER_REAPPROVE_PROOF_MISSING'], [{ approvedBy: '' }, 'REGISTER_REAPPROVE_PROOF_MISSING'],
      ];
      for (const [input, code] of refusals) {
        const attempt = reapprove(input);
        await expect(attempt).rejects.toBeInstanceOf(RegisterReapproveError);
        await expect(attempt).rejects.toMatchObject({ code });
      }
      expect(await current()).toStrictEqual(before);
      for (const patch of [{ error: { code: 'register_session_superseded', message: 'Superseded' } }, { syncStatus: 'pending' as const }]) {
        await (await db.register_commands.findOne(key).exec(true)).incrementalPatch(patch);
        const unchanged = await current();
        await expect(reapprove()).rejects.toMatchObject({ code: 'REGISTER_REAPPROVE_NOT_REFUSED' });
        expect(await current()).toStrictEqual(unchanged);
      }
    });
  });
});
