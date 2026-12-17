// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createRegisterOutbox, REGISTER_COMMAND_DROPPED } from '../outbox/register-outbox';
import { readFresh } from '../rxdb';
import { abandonSession, adoptRegisterResults, dropRegisterCommands, previewRegisterDrop } from './register-adoption';
import { reconcileRegisterCommands, registerCommandCollection, type RegisterCommand, type RegisterCommandCollection } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { openSession, recordMovement, type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection } from './session-store';

describe('register command drop', () => {
  let db: RxDatabase<{
    register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
    closures: ClosureCollection; register_commands: RegisterCommandCollection;
  }>;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `drop${Math.random().toString(36).slice(2)}`,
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
  const abandon = (sessionId: string) => abandonSession({ commands: db.register_commands, sessions: db.register_sessions, sessionId, now });
  const conflict = async (sessionId: string) => {
    await reconcile();
    await (await command(sessionId)).incrementalPatch({ ...refused, error: { ...refused.error, data: { sessionId: 'other' } } });
    await adopt();
  };
  const drop = (commandIds: string[], storeRecordIds = ['r1']) => dropRegisterCommands({ commands: db.register_commands,
    sessions: db.register_sessions, commandIds, storeRecordIds, now });
  const preview = (...commandIds: string[]) => previewRegisterDrop({ commands: db.register_commands, commandIds });
  const rejected = { syncStatus: 'rejected' as const, error: { code: 'register_session_closed', message: 'Session closed' } };
  const insert = (commandId: string, seq: number, patch: Partial<RegisterCommand> = {}) => db.register_commands.insert({
    key: `key:${commandId}`, registerId: 'register', commandId, seq, type: 'register.movement.record', payload: { sessionId: 's', movementId: commandId },
    version: 1, syncStatus: 'pending', createdAt: '2026-10-01', updatedAt: '2026-10-01', ...patch,
  });
  const row = async (commandId: string) => (await readFresh(db.register_commands, { selector: { commandId } }))[0];
  const outboxWith = (sent: string[]) => createRegisterOutbox({ collection: db.register_commands, deviceId: 'device-1',
    transport: { send: async (batch) => {
      sent.push(...batch.map(({ id }) => id));
      return { kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) };
    } } });

  it('drops a rejected movement once and keeps its evidence', async () => {
    await insert('a', 1, rejected);
    expect(await drop(['a', 'a'])).toEqual({ dropped: ['a'], refused: [] });
    expect(await row('a')).toMatchObject({ syncStatus: 'rejected', updatedAt: now, error: { code: 'register_command_dropped',
      message: 'The host dropped this command.', data: { previous: rejected.error, storeRecordIds: ['r1'] } } });
  });

  it('rejects empty storeRecordIds before writing', async () => {
    await insert('a', 1, rejected);
    const before = await row('a');
    await expect(drop(['a'], [])).rejects.toBeInstanceOf(TypeError);
    expect(await row('a')).toStrictEqual(before);
  });

  it('returns the refusal for each ineligible command in input order', async () => {
    const session = await open();
    await conflict(session.id);
    const openId = (await command(session.id)).commandId;
    const before = await row(openId);
    await insert('pending', 3);
    await insert('applied', 4, { syncStatus: 'applied' });
    for (const [index, code] of ['register_session_abandoned', 'register_session_superseded', REGISTER_COMMAND_DROPPED].entries()) {
      await insert(code, 5 + index, { syncStatus: 'rejected', error: { code, message: 'Final' } });
    }
    expect(await drop(['missing', 'pending', 'applied', 'register_session_abandoned', 'register_session_superseded', REGISTER_COMMAND_DROPPED, openId])).toEqual({
      dropped: [], refused: [{ commandId: 'missing', reason: 'not_found' }, { commandId: 'pending', reason: 'not_rejected' },
        { commandId: 'applied', reason: 'not_rejected' }, { commandId: 'register_session_abandoned', reason: 'final' },
        { commandId: 'register_session_superseded', reason: 'final' }, { commandId: REGISTER_COMMAND_DROPPED, reason: 'final' },
        { commandId: openId, reason: 'conflict_open' }],
    });
    expect(await row(openId)).toStrictEqual(before);
  });

  it('refuses a second drop as final and keeps the first store record', async () => {
    await insert('a', 1, rejected);
    await drop(['a']);
    const before = await row('a');
    expect(await drop(['a'], ['r2'])).toEqual({ dropped: [], refused: [{ commandId: 'a', reason: 'final' }] });
    expect(await row('a')).toStrictEqual(before);
  });

  it('refuses an already-open rejection before adoption marks the session in conflict', async () => {
    const session = await open();
    await reconcile();
    const entry = await command(session.id);
    await entry.incrementalPatch(refused);
    expect((await stored(session.id)).status).toBe('open');
    expect(await drop([entry.commandId])).toEqual({ dropped: [], refused: [{ commandId: entry.commandId, reason: 'conflict_open' }] });
    expect((await row(entry.commandId)).error?.code).toBe('register_session_already_open');
  });

  it('drops an already-open rejection after the session is abandoned', async () => {
    const session = await open();
    await conflict(session.id);
    await abandon(session.id);
    const entry = await command(session.id);
    expect((await stored(session.id)).status).toBe('abandoned');
    expect(entry.error?.code).toBe('register_session_already_open');
    expect(await drop([entry.commandId])).toEqual({ dropped: [entry.commandId], refused: [] });
    expect((await row(entry.commandId)).error?.code).toBe(REGISTER_COMMAND_DROPPED);
  });

  it('drops an already-open rejection when the session is closed', async () => {
    const session = await open();
    await reconcile();
    const entry = await command(session.id);
    await (await db.register_sessions.findOne(session.id).exec(true)).incrementalPatch({ status: 'closed' });
    await entry.incrementalPatch(refused);
    expect(await drop([entry.commandId])).toEqual({ dropped: [entry.commandId], refused: [] });
    expect((await row(entry.commandId)).error?.code).toBe(REGISTER_COMMAND_DROPPED);
  });

  it('drops an already-open rejection when the session is superseded', async () => {
    const session = await open();
    await reconcile();
    const entry = await command(session.id);
    await (await db.register_sessions.findOne(session.id).exec(true)).incrementalPatch({ status: 'superseded' });
    await entry.incrementalPatch(refused);
    expect(await drop([entry.commandId])).toEqual({ dropped: [entry.commandId], refused: [] });
    expect((await row(entry.commandId)).error?.code).toBe(REGISTER_COMMAND_DROPPED);
  });

  it('refuses an already-open rejection when the session is counting', async () => {
    const session = await open();
    await reconcile();
    const entry = await command(session.id);
    await (await db.register_sessions.findOne(session.id).exec(true)).incrementalPatch({ status: 'counting' });
    await entry.incrementalPatch(refused);
    expect(await drop([entry.commandId])).toEqual({ dropped: [], refused: [{ commandId: entry.commandId, reason: 'conflict_open' }] });
    expect((await row(entry.commandId)).error?.code).toBe('register_session_already_open');
  });

  it('drops an already-open rejection when the session is missing', async () => {
    await insert('open', 1, { ...refused, type: 'register.session.open', payload: { sessionId: 'missing' } });
    expect(await drop(['open'])).toEqual({ dropped: ['open'], refused: [] });
    expect((await row('open')).error?.code).toBe(REGISTER_COMMAND_DROPPED);
  });

  it('refuses a row requeued between the drop read and write', async () => {
    const entry = await insert('a', 1, { syncStatus: 'rejected', error: { code: 'temporary_error', message: 'Try again' } });
    const { commandId } = entry;
    const outbox = outboxWith([]);
    outbox.stop();
    const findOne = db.register_commands.findOne.bind(db.register_commands);
    const spy = vi.spyOn(db.register_commands, 'findOne').mockImplementationOnce((key) => {
      const query = findOne(key);
      if (key !== entry.key) return query;
      return { exec: async () => {
        expect(await outbox.requeue([commandId])).toBe(1);
        return query.exec(true);
      } } as typeof query;
    });
    try {
      expect(await drop([commandId])).toEqual({ dropped: [], refused: [{ commandId, reason: 'not_rejected' }] });
      const current = await row(commandId);
      expect(current.syncStatus).toBe('pending');
      expect(current.error?.code).not.toBe(REGISTER_COMMAND_DROPPED);
    } finally { spy.mockRestore(); }
  });

  it('wakes the outbox and sends the row behind the drop', async () => {
    await insert('a', 1, rejected);
    await insert('b', 2);
    const sent: string[] = [];
    const outbox = outboxWith(sent);
    let rejectedCount: number | undefined;
    const subscription = outbox.state$.subscribe((state) => { rejectedCount = state.rejected; });
    try {
      outbox.start();
      await outbox.flush();
      expect(sent).toEqual([]);
      expect(rejectedCount).toBe(1);
      await drop(['a']);
      await vi.waitFor(async () => {
        expect(sent).toEqual(['b']);
        expect((await row('b')).syncStatus).toBe('applied');
        expect(rejectedCount).toBe(0);
      }, { timeout: 2000 });
    } finally { outbox.stop(); subscription.unsubscribe(); }
  });

  it('does not wake the outbox when a rejection becomes superseded', async () => {
    const entry = await insert('a', 1, rejected);
    await insert('b', 2);
    const sent: string[] = [];
    const outbox = outboxWith(sent);
    try {
      outbox.start();
      await outbox.flush();
      expect(sent).toEqual([]);
      await entry.incrementalModify((doc) => ({ ...doc, syncStatus: 'rejected', error: { code: 'register_session_superseded', message: 'Superseded' } }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(sent).toEqual([]);
    } finally { outbox.stop(); }
  });

  it('does not requeue a dropped row even when named', async () => {
    await insert('a', 1, rejected);
    await drop(['a']);
    const sent: string[] = [];
    const outbox = outboxWith(sent);
    try {
      expect(await outbox.requeue()).toBe(0);
      expect(await outbox.requeue(['a'])).toBe(0);
      expect(await row('a')).toMatchObject({ syncStatus: 'rejected', error: { code: REGISTER_COMMAND_DROPPED } });
      expect(sent).toEqual([]);
    } finally { outbox.stop(); }
  });

  it('does not re-append the dropped command during reconcile', async () => {
    const session = await open();
    await reconcile();
    const original = await command(session.id);
    await original.incrementalPatch(rejected);
    expect(await drop([original.commandId])).toEqual({ dropped: [original.commandId], refused: [] });
    expect(await reconcile()).toEqual([]);
    expect(await readFresh(db.register_commands, { selector: { key: original.key } })).toEqual([
      expect.objectContaining({ commandId: original.commandId, syncStatus: 'rejected', error: expect.objectContaining({ code: REGISTER_COMMAND_DROPPED }) }),
    ]);
  });

  it('does not abandon a conflict session when adopting a dropped movement', async () => {
    const session = await open();
    await conflict(session.id);
    await insert('movement', 3, { ...rejected, payload: { sessionId: session.id, movementId: 'movement' } });
    expect(await drop(['movement'])).toEqual({ dropped: ['movement'], refused: [] });
    await adopt();
    expect((await stored(session.id)).status).toBe('conflict');
  });

  it('waits for abandon to turn a pending movement into a final refusal', async () => {
    const session = await open();
    const movement = await recordMovement(db.register_sessions, db.cash_movements, db.closures,
      { sessionId: session.id, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7' });
    await conflict(session.id);
    const entry = await db.register_commands.findOne(`movement.record:${movement.id}`).exec(true);
    expect(entry.syncStatus).toBe('pending');
    const abandoning = abandon(session.id);
    const dropping = drop([entry.commandId]);
    await abandoning;
    expect(await dropping).toEqual({ dropped: [], refused: [{ commandId: entry.commandId, reason: 'final' }] });
    expect((await row(entry.commandId)).error?.code).toBe('register_session_abandoned');
  });

  it('previews unsent dependants of an open on the same register and session, in sequence', async () => {
    await insert('open', 1, { type: 'register.session.open', payload: { sessionId: 's' } });
    await insert('a-later', 8);
    await insert('z-earlier', 2, rejected);
    await insert('sent', 3, { syncStatus: 'applied' });
    await insert('other-register', 4, { registerId: 'other' });
    await insert('other-session', 5, { payload: { sessionId: 'other' } });
    expect(await preview('open')).toEqual({ risks: [{ commandId: 'open', kind: 'unknown_session', dependants: ['z-earlier', 'a-later'] }] });
  });

  it('previews exactly the unsent voids of a recorded movement, in sequence', async () => {
    await insert('record', 1, { payload: { movementId: 'movement' } });
    const matching = { type: 'register.movement.void' as const, payload: { voids: 'movement' } };
    await insert('a-later', 5, { ...matching, registerId: 'other' });
    await insert('z-earlier', 2, { ...matching, ...rejected });
    await insert('sent', 3, { ...matching, syncStatus: 'applied' });
    await insert('unrelated', 4, { ...matching, payload: { voids: 'other' } });
    await insert('not-void', 6, { payload: matching.payload });
    expect(await preview('record')).toEqual({ risks: [{ commandId: 'record', kind: 'expected_cash', dependants: ['z-earlier', 'a-later'] }] });
  });

  it('previews a void as expected cash without dependants', async () => {
    await insert('void', 1, { type: 'register.movement.void' });
    expect(await preview('void')).toEqual({ risks: [{ commandId: 'void', kind: 'expected_cash', dependants: [] }] });
  });

  it('previews a transition as session state without dependants', async () => {
    await insert('transition', 1, { type: 'register.session.transition' });
    expect(await preview('transition')).toEqual({ risks: [{ commandId: 'transition', kind: 'session_state', dependants: [] }] });
  });

  it('previews closure state and only later unsent submits on its register, in sequence', async () => {
    const submit = { type: 'register.closure.submit' as const };
    await insert('closure', 3, submit);
    await insert('before', 2, submit);
    await insert('a-later', 9, submit);
    await insert('z-earlier', 4, { ...submit, ...rejected });
    await insert('sent', 5, { ...submit, syncStatus: 'applied' });
    await insert('other', 6, { ...submit, registerId: 'other' });
    await insert('not-submit', 7);
    expect(await preview('closure')).toEqual({ risks: [{ commandId: 'closure', kind: 'session_state', dependants: [] },
      { commandId: 'closure', kind: 'closure_order', dependants: ['z-earlier', 'a-later'] }] });
  });

  it('previews no risk for an unrecognized type', async () => {
    await insert('other', 1, { type: 'register.other' as RegisterCommand['type'] });
    expect(await preview('other')).toEqual({ risks: [] });
  });

  it('skips missing ids and writes nothing to the ledger', async () => {
    await insert('first', 1, { ...rejected, type: 'register.session.transition' });
    await insert('second', 2, { syncStatus: 'applied', type: 'register.movement.void' });
    const before = await readFresh(db.register_commands, { selector: {} });
    expect(await preview('second', 'missing', 'first')).toEqual({ risks: [{ commandId: 'second', kind: 'expected_cash', dependants: [] },
      { commandId: 'first', kind: 'session_state', dependants: [] }] });
    expect(await readFresh(db.register_commands, { selector: {} })).toStrictEqual(before);
  });
});
