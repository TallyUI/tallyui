// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import { uuidv7 } from '../pos-order';
import { registerCommandCollection, type RegisterCommand } from '../register/register-commands';
import { registerSessionCreator } from '../register/schemas';
import { createRegisterOutbox, type RegisterOutbox, type RegisterOutboxOptions } from './register-outbox';

const epoch = Date.parse('2026-12-21T10:00:00.000Z');
function command(seq: number): RegisterCommand {
  return { key: `session.transition:a-${seq}`, registerId: 'a', seq, commandId: uuidv7(),
    type: 'register.session.transition', version: 1, payload: { sessionId: `a-${seq}`, registerId: 'a', countedFloatMinor: 0 },
    createdAt: new Date(epoch - seq * 1000).toISOString(), updatedAt: new Date(epoch).toISOString(), syncStatus: 'pending' };
}
const first = command(1);
const unauthorized = { kind: 'unauthorized' } as const;
const retry = { kind: 'retry', reason: 'network' } as const;
const send = vi.fn<RegisterOutboxOptions['transport']['send']>();
let db: RxDatabase;
let collection: RxCollection<RegisterCommand>;
let outbox: RegisterOutbox;
let release: () => void;
const state = () => firstValueFrom(outbox.state$);

beforeEach(async () => {
  db = await createRxDatabase({ name: `registerfinishing${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  ({ register_commands: collection } = await db.addCollections({ register_commands: registerCommandCollection() }));
  await collection.insert(first);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(epoch);
  release = () => {};
  send.mockReset().mockImplementation(async batch => ({ kind: 'results',
    results: batch.map(({ id }) => ({ id, status: 'applied' })) }));
  outbox = createRegisterOutbox({ collection, transport: { send }, deviceId: 'till', random: () => 0.5 });
});

afterEach(async () => {
  outbox.stop();
  release();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

async function twoFailures() {
  send.mockResolvedValueOnce(unauthorized).mockResolvedValueOnce(unauthorized);
  await outbox.flush();
  await outbox.flush();
  expect((await state()).authRequired).not.toBe(true);
}

async function holdFinalCount(parked = false) {
  if (parked) await twoFailures();
  send.mockResolvedValueOnce(parked ? unauthorized : retry);
  let armed = false;
  let reached = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const subscription = outbox.state$.subscribe(current => {
    if (parked ? current.authRequired : current.nextAttemptAt !== undefined) armed = true;
  });
  const count = collection.storageInstance.count.bind(collection.storageInstance);
  vi.spyOn(collection.storageInstance, 'count').mockImplementation(async query => {
    if (armed) { armed = false; reached = true; await gate; }
    return count(query);
  });
  outbox.start();
  await vi.advanceTimersByTimeAsync(0);
  subscription.unsubscribe();
  expect(reached).toBe(true);
  expect(send).toHaveBeenCalledTimes(parked ? 3 : 1);
  expect((await state()).nextAttemptAt).toBe(parked ? undefined : epoch + 1000);
}

it('Register finishing F1 resends immediately when flushed as the third unauthorized parks the queue', async () => {
  await holdFinalCount(true);
  const late = outbox.flush();
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(4);
  await late;
});

it('Register finishing F3 two late flushes retry once immediately', async () => {
  await holdFinalCount();
  const late = [outbox.flush(), outbox.flush()];
  release();
  await Promise.all(late);
  expect(send).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(send).toHaveBeenCalledTimes(2);
});

it('Register finishing F4 restarting during the last count retries immediately', async () => {
  await holdFinalCount();
  outbox.stop();
  outbox.start();
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(2);
});

it.each(['flush then stop', 'stop then flush', 'stop then start then stop'])('Register finishing F5 stays stopped after %s', async sequence => {
  await holdFinalCount();
  let late: Promise<void> | undefined;
  if (sequence === 'flush then stop') late = outbox.flush();
  outbox.stop();
  if (sequence === 'stop then flush') late = outbox.flush();
  if (sequence === 'stop then start then stop') { outbox.start(); outbox.stop(); }
  release();
  await late;
  await vi.advanceTimersByTimeAsync(600_000);
  expect(send).toHaveBeenCalledTimes(1);
  outbox.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(2);
});

it('Register finishing F6 inserting during the last count respects the retry timer', async () => {
  await holdFinalCount();
  await collection.insert(command(2));
  release();
  await vi.advanceTimersByTimeAsync(999);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it('Register finishing F8 a session abandoned during the last count respects the retry timer', async () => {
  const { register_sessions: sessions } = await db.addCollections({ register_sessions: registerSessionCreator() });
  const session = await sessions.insert({ id: 's1', register_id: 'a', status: 'conflict',
    opened_at_gmt: new Date(epoch).toISOString(), counted_float_minor: 0 });
  outbox.stop();
  outbox = createRegisterOutbox({ collection, sessions, transport: { send }, deviceId: 'till', random: () => 0.5 });
  await holdFinalCount();
  await session.incrementalPatch({ status: 'abandoned' });
  release();
  await vi.advanceTimersByTimeAsync(999);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it('Register finishing C1 an unauthorized answer after stop leaves the count at two', async () => {
  await twoFailures();
  send.mockImplementationOnce(async () => { outbox.stop(); return unauthorized; });
  await outbox.flush();
  expect(send).toHaveBeenCalledTimes(3);
  expect((await state()).authRequired).not.toBe(true);
  expect((await state()).nextAttemptAt).toBeUndefined();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(send).toHaveBeenCalledTimes(3);
  send.mockResolvedValueOnce(unauthorized);
  outbox.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(4);
  expect((await state()).authRequired).toBe(true);
});

it('Register finishing T1 retries immediately when the timer fired during the last count', async () => {
  await holdFinalCount();
  await vi.advanceTimersByTimeAsync(1000);
  expect(send).toHaveBeenCalledTimes(1);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(2);
});
