// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { uuidv7 } from '../pos-order';
import { registerCommandCollection, type RegisterCommand } from '../register/register-commands';
import { createBackendNotFound } from './backend-not-found';
import { createRegisterOutbox, type RegisterOutbox, type RegisterOutboxOptions } from './register-outbox';
import type { OutboxState } from './types';

type Send = RegisterOutboxOptions['transport']['send'];
const epoch = Date.parse('2026-12-23T10:00:00.000Z');
function command(seq: number, patch: Partial<RegisterCommand> = {}): RegisterCommand {
  return { key: `session.transition:a-${seq}`, registerId: 'a', seq, commandId: uuidv7(),
    type: 'register.session.transition', version: 1, payload: { sessionId: `a-${seq}`, registerId: 'a', countedFloatMinor: 0 },
    createdAt: new Date(epoch + seq * 1000).toISOString(), updatedAt: new Date(epoch).toISOString(), syncStatus: 'pending', ...patch };
}
const retry = { kind: 'retry', reason: 'network' } as const;
const accepted: Send = async batch => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) });
let db: RxDatabase;
let collection: RxCollection<RegisterCommand>;
let outbox: RegisterOutbox;
let releases: Array<() => void>;

function gate() {
  let release = () => {};
  const opened = new Promise<void>(resolve => { release = resolve; });
  releases.push(release);
  return { opened, release };
}
/** Lets everything that needs no timer finish. */
const idle = () => vi.advanceTimersByTimeAsync(0);
const stored = async ({ key }: RegisterCommand) => (await collection.storageInstance.findDocumentsById([key], false))[0];

function setup(overrides: Partial<RegisterOutboxOptions> = {}) {
  const send = vi.fn<Send>(accepted);
  outbox = createRegisterOutbox({ collection, transport: { send }, deviceId: 'till', random: () => 0.5, ...overrides });
  let runs = 0;
  let sending = false;
  outbox.state$.subscribe(state => {
    if (state.sending && !sending) runs++;
    sending = state.sending;
  });
  return { send, sent: () => send.mock.calls.flatMap(([batch]) => batch.map(({ id }) => id)), runs: () => runs };
}
/** Sends that wait for `release`, and the most that were open at once. */
function holdSends(send: ReturnType<typeof setup>['send']) {
  const { opened, release } = gate();
  let open = 0;
  let most = 0;
  send.mockImplementation(async (...args) => {
    most = Math.max(most, ++open);
    await opened;
    open--;
    return accepted(...args);
  });
  return { release, most: () => most };
}

beforeEach(async () => {
  db = await createRxDatabase({ name: `registerrunedges${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  ({ register_commands: collection } = await db.addCollections({ register_commands: registerCommandCollection() }));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(epoch);
  releases = [];
});

afterEach(async () => {
  outbox.stop();
  releases.forEach(release => release());
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.remove();
});

it('Register run edges E4 a command requeued after the last pass read its ledger is sent, with the one behind it', async () => {
  const head = command(1, { syncStatus: 'rejected', error: { code: 'unsupported_version', message: 'Unsupported register version' } });
  const behind = command(2);
  await collection.bulkInsert([head, behind]);
  const { send, sent } = setup();
  await idle();
  const { opened, release } = gate();
  // The ledger is the only read that names a register. Its answer is taken now and handed over after the requeue.
  let held = false;
  const query = collection.storageInstance.query.bind(collection.storageInstance);
  vi.spyOn(collection.storageInstance, 'query').mockImplementation(async prepared => {
    const answer = await query(prepared);
    if (!held && 'registerId' in prepared.query.selector) { held = true; await opened; }
    return answer;
  });
  void outbox.flush();
  await idle();
  expect(held).toBe(true);
  expect(await outbox.requeue([head.commandId])).toBe(1);
  expect(send).not.toHaveBeenCalled();
  release();
  await idle();
  expect(sent()).toEqual([head.commandId, behind.commandId]);
  for (const row of [head, behind]) expect((await stored(row)).syncStatus).toBe('applied');
});

it('Register run edges E5 a flush from the backendMissing change shares the run that a flush after stop starts', async () => {
  const input = command(1);
  await collection.insert(input);
  const backendNotFound = createBackendNotFound();
  const { send, sent, runs } = setup({ backendNotFound });
  await idle();
  const { release, most } = holdSends(send);
  outbox.stop();
  for (let i = 0; i < 3; i++) backendNotFound.record({ kind: 'retry', reason: 'status_404' }, epoch);
  let missing: OutboxState['backendMissing'];
  let nested = 0;
  outbox.state$.subscribe(({ backendMissing }) => {
    if (backendMissing === missing) return;
    missing = backendMissing;
    nested++;
    void outbox.flush();
  });
  void outbox.flush();
  expect(nested).toBe(1);
  await idle();
  release();
  await idle();
  expect(sent()).toEqual([input.commandId]);
  expect(most()).toBe(1);
  expect(runs()).toBe(1);
  expect((await stored(input)).syncStatus).toBe('applied');
});

it.each([
  { row: 'E7', carries: 'nextAttemptAt', when: (state: OutboxState) => state.nextAttemptAt !== undefined },
  { row: 'E8', carries: 'only lastRetryReason', when: (state: OutboxState) => state.lastRetryReason !== undefined && state.nextAttemptAt === undefined },
])('Register run edges $row a restart on the emission that carries $carries sends the command again', async ({ when }) => {
  const input = command(1);
  await collection.insert(input);
  const { send, sent } = setup();
  await idle();
  send.mockResolvedValueOnce(retry);
  let restarts = 0;
  outbox.state$.subscribe(state => {
    if (restarts || !when(state)) return;
    restarts++;
    outbox.stop();
    outbox.start();
  });
  void outbox.flush();
  await idle();
  expect(restarts).toBe(1);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(sent()).toEqual([input.commandId, input.commandId]);
  expect((await stored(input)).syncStatus).toBe('applied');
});

it('Register run edges E10 starting twice during a run that sends everything adds no run', async () => {
  const input = command(1);
  await collection.insert(input);
  const { send, sent, runs } = setup();
  await idle();
  const { release } = holdSends(send);
  void outbox.flush();
  await idle();
  outbox.start();
  outbox.start();
  release();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(sent()).toEqual([input.commandId]);
  expect(runs()).toBe(1);
});
