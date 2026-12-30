// The till's clock is checked when a register opens (#3570 (i)): what refuses, what asks, and what an accepted question records.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection } from '../pos-order/open';
import { addPosRefundCollection } from '../refund/open';
import { readFresh } from '../rxdb';
import { registerFactsLogger } from './facts';
import { ensureRegister } from './register-document';
import { registerCommandCollection } from './register-commands';
import { cashMovementSchema, closureSchema, registerSessionCreator, type Closure, type RegisterSession } from './schemas';
import * as sessionStore from './session-store';
import { useRegisterSession, type UseRegisterSessionOptions } from './use-register-session';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const actor = { id: '7', name: 'Pat' };
type Reader = NonNullable<UseRegisterSessionOptions['readStoreClock']>;
type Till = { current: ReturnType<typeof useRegisterSession> };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: RxDatabase<any>;
const logs: { data?: unknown }[] = [];
registerFactsLogger.addSink({ id: 'opening-clock-capture', levels: ['debug', 'info', 'warn', 'error'], write: (e) => logs.push(e) });

beforeEach(async () => {
  logs.length = 0;
  db = await createRxDatabase({
    name: `clock${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
    multiInstance: false,
  });
  await db.addCollections({
    register_sessions: registerSessionCreator(),
    cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema },
    register_commands: registerCommandCollection(),
  });
  await addPosOrderCollection(db);
  await addPosRefundCollection(db);
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

/** Sets the device's clock. Timers stay real. */
function device(at: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(at);
}
const says = (at: number, refusesAhead?: true): Reader => async () => ({ at: iso(at), ...(refusesAhead && { refusesAhead }) });
const unreachable: Reader = async () => undefined;

async function till(readStoreClock?: Reader, overrides: Partial<UseRegisterSessionOptions> = {}): Promise<Till> {
  const props: UseRegisterSessionOptions = {
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey: 'store', registerId: 'register', enabled: true, actor,
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
    ...(readStoreClock && { readStoreClock }), ...overrides,
  };
  const { result } = renderHook(() => useRegisterSession(props));
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result;
}
type Input = Partial<Parameters<Till['current']['actions']['openSession']>[0]>;
/** Presses Open: the session, or the error it was stopped with. */
async function press(result: Till, input: Input = {}): Promise<unknown> {
  let outcome: unknown;
  await act(async () => {
    outcome = await result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000, ...input })
      .catch((error: unknown) => error);
  });
  return outcome;
}
const rows = () => readFresh<RegisterSession>(db.register_sessions, { selector: {} });
const facts = () => logs.map((e) => (e.data as { context?: { type?: string } } | undefined)?.context)
  .filter((context) => context?.type === 'register.opening-clock-accepted');

const opened = { status: 'open', opening_clock: null };
const refused = (shown: number) => ({ name: 'RegisterClockRefusedError', shown: iso(shown) });
const question = (shown: number, compared: number, comparedWith: 'store' | 'last_use') =>
  ({ name: 'RegisterClockQuestionError', shown: iso(shown), compared: iso(compared), comparedWith });

/** A session of this register that ended without a closing report, so it stops nothing. */
const ended = (openedAt: number, registerId = 'register', closedAt: number | null = null): RegisterSession => ({
  id: `old-${registerId}`, register_id: registerId, store_key: 'store', status: 'superseded', opened_at_gmt: iso(openedAt),
  closed_at_gmt: closedAt === null ? null : iso(closedAt), counted_float_minor: 0,
});

describe('the store\'s time is known', () => {
  it.each<[string, number, Reader, object]>([
    ['CK1 9:59.999 ahead opens', NOW + 10 * MINUTE - 1, says(NOW), opened],
    ['CK2 10 minutes ahead asks', NOW + 10 * MINUTE, says(NOW), question(NOW + 10 * MINUTE, NOW, 'store')],
    ['CK3 9:59.999 behind opens', NOW - 10 * MINUTE + 1, says(NOW), opened],
    ['CK4 10 minutes behind asks', NOW - 10 * MINUTE, says(NOW), question(NOW - 10 * MINUTE, NOW, 'store')],
    ['CK5 a store that refuses such times: 24 hours ahead asks', NOW + DAY, says(NOW, true), question(NOW + DAY, NOW, 'store')],
    ['CK6 a store that refuses such times: 1 ms more is refused', NOW + DAY + 1, says(NOW, true), refused(NOW + DAY + 1)],
    ['CK7 any other store: 3 days ahead asks', NOW + 3 * DAY, says(NOW), question(NOW + 3 * DAY, NOW, 'store')],
    ['CK8 a store that refuses such times: 3 days behind asks', NOW - 3 * DAY, says(NOW, true), question(NOW - 3 * DAY, NOW, 'store')],
    ['CK9 before 2020 is refused', Date.parse('2019-12-31T23:59:59.999Z'), says(NOW), refused(Date.parse('2019-12-31T23:59:59.999Z'))],
  ])('%s', async (_name, clock, reader, expected) => {
    const result = await till(reader);
    device(clock);
    expect(await press(result)).toMatchObject(expected);
    // A refusal and a question write nothing.
    expect(await rows()).toHaveLength(expected === opened ? 1 : 0);
    expect(facts()).toEqual([]);
  });

  it('CK10 a clock that agrees with the store opens, whatever this register\'s records say', async () => {
    await db.register_sessions.insert(ended(NOW + 30 * DAY));
    const result = await till(says(NOW));
    device(NOW);
    expect(await press(result)).toMatchObject(opened);
  });
});

describe('the store\'s time is not known', () => {
  const closure = (closedAt: number, registerId = 'register'): Partial<Closure> => ({
    id: `closure-${registerId}`, session_id: `gone-${registerId}`, register_id: registerId, store_key: 'store', number: 1,
    opened_at: iso(closedAt - HOUR), closed_at: iso(closedAt), till_expected: {}, expected: {}, counted: {}, variance: {},
    period_sales_total_minor: 0, period_refunds_total_minor: 0, perpetual_sales_total_minor: 0, perpetual_refunds_total_minor: 0,
    unsynced_count: 0, unsynced_total_minor: 0, software_version: '1.0.0', breakdowns: {}, order_ids: [], movement_ids: [],
  });
  const LAST = NOW + DAY + 1;

  it('CK11 nothing to compare with: opens', async () => {
    const result = await till(unreachable);
    device(NOW);
    expect(await press(result)).toMatchObject(opened);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['CK12 the last opening', () => db.register_sessions.insert(ended(LAST))],
    ['CK13 the last close', () => db.register_sessions.insert(ended(NOW - HOUR, 'register', LAST))],
    ['CK14 the last closing report', () => db.closures.insert(closure(LAST))],
  ])('%s is more than 24 hours ahead of the clock: asks', async (_name, seed) => {
    await seed();
    const result = await till(unreachable);
    device(NOW);
    expect(await press(result)).toMatchObject(question(NOW, LAST, 'last_use'));
    expect((await rows()).filter((row) => row.status === 'open')).toEqual([]);
    expect(facts()).toEqual([]);
  });

  it('CK15 the latest of several records is the one named', async () => {
    await db.register_sessions.insert(ended(NOW + 2 * DAY));
    await db.closures.insert(closure(NOW + 5 * DAY));
    const result = await till(unreachable);
    device(NOW);
    expect(await press(result)).toMatchObject(question(NOW, NOW + 5 * DAY, 'last_use'));
  });

  it('CK16 exactly 24 hours is not asked about, nor is another register\'s last use', async () => {
    await db.register_sessions.insert(ended(NOW + DAY));
    await db.register_sessions.insert(ended(NOW + 9 * DAY, 'other'));
    await db.closures.insert(closure(NOW + 9 * DAY, 'other'));
    const result = await till(unreachable);
    device(NOW);
    expect(await press(result)).toMatchObject(opened);
  });

  it('CK17 before 2020 is refused, at 2020 it opens', async () => {
    const result = await till(unreachable);
    device(Date.parse('2019-12-31T23:59:59.999Z'));
    expect(await press(result)).toMatchObject(refused(Date.parse('2019-12-31T23:59:59.999Z')));
    expect(await rows()).toEqual([]);
    device(Date.parse('2020-01-01T00:00:00.000Z'));
    expect(await press(result)).toMatchObject(opened);
  });

  it('CK18 a record whose time can\'t be read is passed over', async () => {
    await db.register_sessions.insert({ ...ended(NOW - HOUR), opened_at_gmt: 'not a time' });
    const result = await till(unreachable);
    device(NOW);
    expect(await press(result)).toMatchObject(opened);
  });

  it.each<[string, Reader | undefined]>([
    ['CK19 the app passes no reader', undefined],
    ['CK20 the read fails', async () => { throw new Error('offline'); }],
    ['CK21 the answer is no time', async () => ({ at: 'yesterday' })],
  ])('%s: this register\'s records are looked at', async (_name, reader) => {
    await db.register_sessions.insert(ended(LAST));
    const result = await till(reader);
    device(NOW);
    expect(await press(result)).toMatchObject(question(NOW, LAST, 'last_use'));
  });

  it('CK22 a store that never answers holds the opening for 3 seconds, no longer', async () => {
    const result = await till(() => new Promise(() => {}));
    device(NOW);
    const start = performance.now();
    expect(await press(result)).toMatchObject(opened);
    const waited = performance.now() - start;
    expect(waited).toBeGreaterThan(2500);
    expect(waited).toBeLessThan(6000);
  }, 20_000);

  it('CK23 a late answer changes nothing', async () => {
    let answer: (clock: { at: string }) => void = () => {};
    const result = await till(() => new Promise((resolve) => { answer = resolve; }));
    device(NOW);
    expect(await press(result)).toMatchObject(opened);
    await act(async () => { answer({ at: iso(NOW + 9 * DAY) }); });
    expect(await rows()).toMatchObject([opened]);
  }, 20_000);
});

describe('Open anyway', () => {
  const OFF = NOW + 2 * HOUR;
  const store = { shown: iso(OFF), compared: iso(NOW), comparedWith: 'store' as const };
  const recorded = { by: '7', shown_at: iso(OFF), compared_at: iso(NOW), compared_with: 'store' };

  it('CK24 is recorded with the session: who, the time shown, the time compared', async () => {
    const result = await till(says(NOW));
    device(OFF);
    expect(await press(result)).toMatchObject(question(OFF, NOW, 'store'));
    device(OFF + 5 * SECOND);
    expect(await press(result, { acceptClock: store })).toMatchObject({ status: 'open' });
    expect(await rows()).toMatchObject([{ opened_at_gmt: iso(OFF + 5 * SECOND), opened_by: '7', opening_clock: recorded }]);
    expect(facts()).toMatchObject([{ shown: iso(OFF), compared: iso(NOW), comparedWith: 'store' }]);
  });

  it('CK25 is recorded for the last use too', async () => {
    await db.register_sessions.insert(ended(NOW + 9 * DAY));
    const result = await till(unreachable);
    device(NOW);
    expect(await press(result)).toMatchObject(question(NOW, NOW + 9 * DAY, 'last_use'));
    const acceptClock = { shown: iso(NOW), compared: iso(NOW + 9 * DAY), comparedWith: 'last_use' as const };
    expect(await press(result, { acceptClock })).toMatchObject({
      status: 'open', opening_clock: { by: '7', shown_at: iso(NOW), compared_at: iso(NOW + 9 * DAY), compared_with: 'last_use' },
    });
    expect(facts()).toHaveLength(1);
  });

  it.each<[string, number, Reader, object]>([
    ['CK26 10 minutes after the question still counts', OFF + 10 * MINUTE, says(NOW), { status: 'open', opening_clock: recorded }],
    ['CK27 after more than 10 minutes the till asks again', OFF + 10 * MINUTE + 1, says(NOW), question(OFF + 10 * MINUTE + 1, NOW, 'store')],
    ['CK28 for a clock that went back since, the till asks again', OFF - 1, says(NOW), question(OFF - 1, NOW, 'store')],
    ['CK29 the clock was put right: opens, nothing recorded', NOW + MINUTE, says(NOW), opened],
    ['CK30 the store agrees now: opens, nothing recorded', OFF, says(OFF), opened],
    ['CK31 the store can\'t be reached now: opens with what was asked', OFF, unreachable, { status: 'open', opening_clock: recorded }],
    ['CK32 it never opens a register before 2020', Date.parse('2019-06-01T00:00:00Z'), says(NOW), refused(Date.parse('2019-06-01T00:00:00Z'))],
  ])('%s', async (_name, clock, reader, expected) => {
    const result = await till(reader);
    device(clock);
    expect(await press(result, { acceptClock: store })).toMatchObject(expected);
    expect(facts()).toHaveLength('opening_clock' in expected && expected.opening_clock !== null ? 1 : 0);
  });

  it('CK53 an answer without a readable time is no answer', async () => {
    const result = await till(says(NOW));
    device(OFF);
    expect(await press(result, { acceptClock: { ...store, shown: 'soon' } })).toMatchObject(question(OFF, NOW, 'store'));
    expect(await rows()).toHaveLength(0);
  });

  it('CK33 it never opens a register the store would refuse', async () => {
    const shown = NOW + DAY + 1;
    const result = await till(says(NOW, true));
    device(shown);
    expect(await press(result, { acceptClock: { shown: iso(shown), compared: iso(NOW), comparedWith: 'store' } })).toMatchObject(refused(shown));
    expect(await rows()).toEqual([]);
  });

  it('CK34 an answer about the last use does not answer for the store\'s time', async () => {
    await db.register_sessions.insert(ended(NOW + 9 * DAY));
    const result = await till(says(NOW + 8 * DAY));
    device(NOW);
    const acceptClock = { shown: iso(NOW), compared: iso(NOW + 9 * DAY), comparedWith: 'last_use' as const };
    expect(await press(result, { acceptClock })).toMatchObject(question(NOW, NOW + 8 * DAY, 'store'));
    expect(facts()).toEqual([]);
  });

  it('CK35 before 2020 it does not count for the last use either', async () => {
    const early = Date.parse('2019-06-01T00:00:00Z');
    await db.register_sessions.insert(ended(NOW));
    const result = await till(unreachable);
    device(early);
    const acceptClock = { shown: iso(early), compared: iso(NOW), comparedWith: 'last_use' as const };
    expect(await press(result, { acceptClock })).toMatchObject(refused(early));
  });

  it('CK36 the store and the closing report are not told, and the session closes as any other', async () => {
    const result = await till(says(NOW), { commands: db.register_commands, capabilities: { orderCreate: 1, register: 2 } });
    device(OFF);
    const session = await press(result, { acceptClock: store }) as { id: string };
    await waitFor(async () => expect((await readFresh(db.register_commands, { selector: {} }) as { key: string }[]).map((row) => row.key))
      .toEqual([`session.open:${session.id}`]));
    await waitFor(() => expect(result.current.session?.id).toBe(session.id));
    device(OFF + HOUR);
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
    await waitFor(async () => expect(await readFresh(db.closures, { selector: {} })).toHaveLength(1));
    const told = JSON.stringify([await readFresh(db.closures, { selector: {} }), await readFresh(db.register_commands, { selector: {} })]);
    expect(told).not.toContain('opening_clock');
    expect(told).not.toContain(iso(NOW));
    expect(await rows()).toMatchObject([{ status: 'closed', opening_clock: recorded, opened_at_gmt: iso(OFF), closed_at_gmt: iso(OFF + HOUR) }]);
  });
});

describe('a record dated in the future is asked about once', () => {
  const ODD = NOW + 16 * DAY;
  type Clock = RegisterSession['opening_clock'];
  const passed = (compared: number, comparedWith: 'store' | 'last_use' = 'last_use'): Clock =>
    ({ by: '7', shown_at: iso(NOW), compared_at: iso(compared), compared_with: comparedWith });
  /** A closed session with its closing report. */
  const report = async (id: string, number: number, openedAt: number, clock: Clock = null, closedAt = openedAt + HOUR) => {
    await db.register_sessions.insert({ ...ended(openedAt, 'register', closedAt), id, status: 'closed', opening_clock: clock });
    await db.closures.insert({
      id, session_id: id, register_id: 'register', store_key: 'store', number, opened_at: iso(openedAt), closed_at: iso(closedAt),
      till_expected: {}, expected: {}, counted: {}, variance: {}, period_sales_total_minor: 0, period_refunds_total_minor: 0,
      perpetual_sales_total_minor: 0, perpetual_refunds_total_minor: 0, unsynced_count: 0, unsynced_total_minor: 0,
      software_version: '1.0.0', breakdowns: {}, order_ids: [], movement_ids: [],
    });
  };
  /** The report made while the clock was wrong (closed at ODD), and the opening with "Open anyway" after it was put right. */
  const oddThenPassed = async () => { await report('odd', 1, ODD - HOUR); await report('passed', 2, NOW, passed(ODD)); };
  const pressAt = async (at: number, reader = unreachable) => { const result = await till(reader); device(at); return press(result); };

  it('CK40 with real openings and closings: asked at the first opening after it, not at the next', async () => {
    const result = await till(unreachable);
    const close = async () => {
      await waitFor(() => expect(result.current.session?.status).toBe('open'));
      await act(async () => { await result.current.actions.closeSession({ counted: { cash: 10000 } }); });
      await waitFor(() => expect(result.current.session).toBeNull());
    };
    device(ODD);
    expect(await press(result)).toMatchObject(opened);
    await close();
    device(NOW);
    expect(await press(result)).toMatchObject(question(NOW, ODD, 'last_use'));
    const acceptClock = { shown: iso(NOW), compared: iso(ODD), comparedWith: 'last_use' as const };
    expect(await press(result, { acceptClock })).toMatchObject({ status: 'open', opening_clock: passed(ODD) });
    await close();
    device(NOW + DAY);
    expect(await press(result)).toMatchObject(opened);
    expect(facts()).toHaveLength(1);
  }, 20_000);

  it('CK41 the opening after "Open anyway" is not asked again', async () => {
    await oddThenPassed();
    expect(await pressAt(NOW + 3 * DAY)).toMatchObject(opened);
  });

  it('CK42 a clock put back more than a day after the answer is asked about, against the answered session', async () => {
    await oddThenPassed();
    expect(await pressAt(NOW - 2 * DAY)).toMatchObject(question(NOW - 2 * DAY, NOW + HOUR, 'last_use'));
  });

  it('CK43 later sessions with the right clock count, though they lie before the odd date', async () => {
    await oddThenPassed();
    await report('later', 3, NOW + 5 * DAY);
    expect(await pressAt(NOW + 3 * DAY)).toMatchObject(question(NOW + 3 * DAY, NOW + 5 * DAY + HOUR, 'last_use'));
  });

  it.each([['CK44 before the first odd date', 9], ['CK45 after the first odd date', 30]])(
    'a second odd record, made later, is asked about once: %s', async (_name, days) => {
      await oddThenPassed();
      const second = NOW + days * DAY;
      await report('second', 3, second - HOUR);
      const result = await till(unreachable);
      device(NOW + 2 * DAY);
      expect(await press(result)).toMatchObject(question(NOW + 2 * DAY, second, 'last_use'));
      await report('passed-2', 4, NOW + 2 * DAY, passed(second));
      device(NOW + 3 * DAY);
      expect(await press(result)).toMatchObject(opened);
    });

  it('CK46 an answer about the store\'s time does not settle the odd record', async () => {
    await report('odd', 1, ODD - HOUR);
    await report('passed', 2, NOW, passed(ODD, 'store'));
    expect(await pressAt(NOW + DAY)).toMatchObject(question(NOW + DAY, ODD, 'last_use'));
  });

  /** Opened with "Open anyway" and then taken over by another till: no closing time and no report. */
  const passedThenTakenOver = () => db.register_sessions.insert({ ...ended(NOW), id: 'passed', opening_clock: passed(ODD) });

  it('CK47 an answered session that was taken over still settles it, and its own opening still counts', async () => {
    await report('odd', 1, ODD - HOUR);
    await passedThenTakenOver();
    const result = await till(unreachable);
    device(NOW - 2 * DAY);
    expect(await press(result)).toMatchObject(question(NOW - 2 * DAY, NOW, 'last_use'));
    device(NOW + 3 * DAY);
    expect(await press(result)).toMatchObject(opened);
  });

  it.each([
    ['CK55 the odd report closed at that date', ODD - HOUR, ODD], ['CK56 the odd report opened at that date', ODD, NOW - DAY],
  ])('after an answered session that was taken over, later reports count: %s', async (_name, openedAt, closedAt) => {
    await report('odd', 1, openedAt, null, closedAt);
    await passedThenTakenOver();
    await report('later', 2, NOW + 5 * DAY);
    expect(await pressAt(NOW + 3 * DAY)).toMatchObject(question(NOW + 3 * DAY, NOW + 5 * DAY + HOUR, 'last_use'));
  });

  it('CK57 neither the odd nor the answered session has a report: settled, and later reports count', async () => {
    await db.register_sessions.insert({ ...ended(ODD), id: 'odd' });
    await passedThenTakenOver();
    await report('later', 1, NOW + 5 * DAY);
    const result = await till(unreachable);
    device(NOW + 3 * DAY);
    expect(await press(result)).toMatchObject(question(NOW + 3 * DAY, NOW + 5 * DAY + HOUR, 'last_use'));
    device(NOW + 6 * DAY);
    expect(await press(result)).toMatchObject(opened);
  });

  it('CK58 two odd reports are settled by one answer of a session that was taken over', async () => {
    await report('odd-1', 1, ODD - 5 * DAY);
    await report('odd-2', 2, ODD - HOUR);
    await passedThenTakenOver();
    expect(await pressAt(NOW + DAY)).toMatchObject(opened);
  });

  it('CK59 an odd report that was numbered again, above the answered one, is asked about once more', async () => {
    await report('passed', 1, NOW, passed(ODD));
    await report('odd', 2, ODD - HOUR);
    const result = await till(unreachable);
    device(NOW + DAY);
    expect(await press(result)).toMatchObject(question(NOW + DAY, ODD, 'last_use'));
    await report('passed-2', 3, NOW + DAY, passed(ODD));
    device(NOW + 2 * DAY);
    expect(await press(result)).toMatchObject(opened);
  });

  it('CK48 an odd session without a report is settled up to the date asked about, not past it', async () => {
    await db.register_sessions.insert({ ...ended(ODD), id: 'odd' });
    await report('passed', 1, NOW, passed(ODD));
    const result = await till(unreachable);
    device(NOW + DAY);
    await db.register_sessions.insert({ ...ended(ODD + 1), id: 'past' });
    expect(await press(result)).toMatchObject(question(NOW + DAY, ODD + 1, 'last_use'));
    await (await db.register_sessions.findOne('past').exec(true)).remove();
    expect(await press(result)).toMatchObject(opened);
  });

  it('CK49 another register\'s answer settles nothing here', async () => {
    await report('odd', 1, ODD - HOUR);
    await db.register_sessions.insert({ ...ended(NOW, 'other'), id: 'passed', opening_clock: passed(ODD) });
    expect(await pressAt(NOW + DAY)).toMatchObject(question(NOW + DAY, ODD, 'last_use'));
  });

  it.each<[string, Reader, object]>([
    ['CK50 a store that refuses times ahead refuses it', says(NOW, true), refused(ODD)],
    ['CK51 WooCommerce\'s time asks', says(NOW), question(ODD, NOW, 'store')],
  ])('setting the clock to the odd date is no way round where the store gives its time: %s', async (_name, reader, expected) => {
    await report('odd', 1, ODD - HOUR);
    expect(await pressAt(ODD, reader)).toMatchObject(expected);
    expect((await rows()).filter((row) => row.status === 'open')).toEqual([]);
  });

  it('CK52 a settled record does not quiet the question about the store\'s time', async () => {
    await oddThenPassed();
    expect(await pressAt(NOW + 3 * DAY, says(NOW))).toMatchObject(question(NOW + 3 * DAY, NOW, 'store'));
  });
});

describe('the order of the checks', () => {
  it('CK37 an open register is named before the clock', async () => {
    await db.register_sessions.insert({ ...ended(NOW), id: 'now', status: 'open' });
    const result = await till(says(NOW));
    device(NOW + 2 * HOUR);
    expect(await press(result)).toMatchObject({ name: 'RegisterSessionAlreadyOpenError' });
  });

  it('CK38 a register opened by someone else while the store was asked is seen', async () => {
    const result = await till(async () => {
      await db.register_sessions.insert({ ...ended(NOW), id: 'now', status: 'open' });
      return { at: iso(NOW) };
    });
    device(NOW);
    expect(await press(result)).toMatchObject({ name: 'RegisterSessionAlreadyOpenError' });
    expect(await rows()).toHaveLength(1);
  });

  it('CK54 the register that was pressed is swept before the store is asked', async () => {
    const swept = vi.spyOn(sessionStore, 'sweepOrphanStamps');
    const fullSweeps = () => swept.mock.calls.filter(([options]) => options.full).length;
    let before = -1;
    const result = await till(async () => {
      before = fullSweeps();
      return { at: iso(NOW) };
    });
    swept.mockClear();
    device(NOW);
    expect(await press(result)).toMatchObject({ status: 'open' });
    expect(before).toBe(1);
  });

  it('CK39 two presses at once ask the store once', async () => {
    const reader = vi.fn(says(NOW)), result = await till(reader);
    device(NOW);
    const both = await act(async () => Promise.allSettled([0, 1].map(() =>
      result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }))));
    expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(reader).toHaveBeenCalledTimes(1);
  });
});
