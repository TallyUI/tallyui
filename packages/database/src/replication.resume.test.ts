// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addRxPlugin, createRxDatabase, type RxError } from 'rxdb';
import { RxDBDevModePlugin } from 'rxdb/plugins/dev-mode';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { ConnectorUnauthorizedError, neutralFailureClass, type SyncContext, type SyncNotice } from '@tallyui/core';

import { createConnectivityTracker, FAILURE_CONFIRMATION_MS } from './connectivity';
import { startReplication, type StartReplicationOptions } from './replication';

addRxPlugin(RxDBDevModePlugin);

/** A wait no test can sit out: a call that comes within PROMPT did not wait for it. */
const LONG = 60_000;
const PROMPT = 500;
const context: SyncContext = { connectorId: 'test', baseUrl: 'https://example.com', headers: {} };
const schema = {
  version: 0, primaryKey: 'id', type: 'object' as const,
  properties: { id: { type: 'string', maxLength: 100 }, name: { type: 'string' } },
  required: ['id', 'name'],
};
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, ms = 1500) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await sleep(5);
  }
}
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const close of cleanup.splice(0).reverse()) await close();
});

const unauthorized = () => new ConnectorUnauthorizedError('x', 401);
const forbidden = () => new ConnectorUnauthorizedError('x', 403);
const unreachable = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
const refusal = () => Object.assign(new Error('426'), { code: 'gate', status: 426 });
const gate = { classifyFailure: (error: unknown) => ((error as { code?: string }).code === 'gate'
  ? { updateRequired: { reason: 'till_update_required', fixedBy: 'till' as const, status: 426 } } : neutralFailureClass(error)) };
const page = (id: string) => ({ documents: [{ id, name: id, _deleted: false }], checkpoint: { id } });
const tillNotice = { code: 'unauthorized', since: expect.any(Number), fixedBy: 'till' };
const storeNotice = { code: 'forbidden', since: expect.any(Number), fixedBy: 'store' };

/** A promise to hold a request open with, and the call that answers it. */
function request() {
  let answer!: (result?: unknown) => void;
  const held = new Promise<unknown>((resolve) => { answer = resolve; });
  return { held, answer };
}

type Options = Partial<Pick<StartReplicationOptions<unknown>,
  'connectivity' | 'live' | 'retryTime' | 'maxRetryTimeMs' | 'linkProbeMs' | 'pullBatchSize'>>;

/**
 * A started replication whose store answers each pull with `pull(call)`: a page, an Error (rejected), a promise of
 * either, or nothing (an empty page). With `push`, the store takes rows the same way, in pages of two; `accepted`
 * lists each row id it took. `rows` are in the collection before the start.
 */
async function setup(pull: (call: number) => unknown,
  { push, rows = [], ...options }: Options & { push?: (call: number) => unknown; rows?: string[] } = {}) {
  const db = await createRxDatabase({
    name: `resume${Date.now()}${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
    multiInstance: false,
  });
  cleanup.push(() => db.close());
  const { products } = await db.addCollections({ products: { schema } });
  await Promise.all(rows.map(id => products.insert({ id, name: id })));
  const calls: unknown[] = [];
  const accepted: string[] = [];
  let pushes = 0;
  const adapter = {
    pull: {
      handler: async (checkpoint: unknown) => {
        calls.push(checkpoint);
        const result = await pull(calls.length);
        if (result instanceof Error) throw result;
        return result ?? { documents: [], checkpoint };
      },
    },
    push: push && {
      handler: async (sent: { newDocumentState: { id: string } }[]) => {
        const result = await push(++pushes);
        if (result instanceof Error) throw result;
        accepted.push(...sent.map(row => row.newDocumentState.id));
        return [];
      },
      batchSize: 2,
    },
  };
  const state = startReplication({ collection: products, adapter: adapter as never, context, retryTime: 10, ...options });
  cleanup.push(() => state.cancel());
  const notices: (SyncNotice | undefined)[] = [];
  state.notice$.subscribe(notice => notices.push(notice));
  const errors: RxError[] = [];
  const delays: (number | undefined)[] = [];
  state.error$.subscribe((error) => {
    errors.push(error as RxError);
    delays.push(state.retryTime);
  });
  const ids = async () => (await products.find().exec()).map(doc => doc.primary).sort();
  const written = async (...expected: string[]) => {
    await state.awaitInSync();
    expect(await ids()).toEqual(expected);
  };
  return { state, calls, notices, errors, delays, accepted, ids, written, pushes: () => pushes };
}

/** A first pull held open, `resumes` resume() calls, then its late answer; the second call answers `next`. */
async function late(answer: Error, next: unknown, { resumes = 1, ...options }: Options & { resumes?: number } = {}) {
  const first = request();
  const run = await setup(call => (call === 1 ? first.held : call === 2 ? next : undefined), options);
  await until(() => run.calls.length === 1);
  for (let i = 0; i < resumes; i++) await run.state.resume();
  first.answer(answer);
  return run;
}

/** The store asked again in time: the late answer left no notice, no error, no hold, and the document is written. */
async function goesOn({ state, calls, notices, errors, written }: Awaited<ReturnType<typeof setup>>) {
  await until(() => calls.length >= 2, PROMPT);
  await written('1');
  expect(calls.length).toBeLessThanOrEqual(3);
  expect(notices.filter(Boolean)).toEqual([]);
  expect(errors).toEqual([]);
  const before = calls.length;
  state.reSync();
  await until(() => calls.length > before, PROMPT);
}

describe('resume() while a pull is on its way: its late failure belongs to the sign-in before', () => {
  it('A1 a late 401 asks the store once more, with no notice and no hold', async () => {
    await goesOn(await late(unauthorized(), page('1')));
  });

  it('A2 a late 401 whose next call is refused too holds, with one notice', async () => {
    const { state, calls, notices } = await late(unauthorized(), unauthorized());
    await until(() => notices.some(Boolean), PROMPT);
    state.reSync();
    await sleep(200);
    expect(calls).toHaveLength(2);
    expect(notices.filter(Boolean)).toEqual([tillNotice]);
    expect(notices.at(-1)).toEqual(tillNotice);
  });

  it('A3 a late store error asks at once, not after the store wait', async () => {
    await goesOn(await late(forbidden(), page('1'), { maxRetryTimeMs: LONG }));
  });

  it('A4 a late transient failure asks at once, not after the backoff', async () => {
    await goesOn(await late(unreachable(), page('1'), { retryTime: LONG }));
  });

  it('A5 a late update-required refusal latches, and the store is asked only after the reset', async () => {
    const tracker = createConnectivityTracker({ connector: gate });
    const { calls, written } = await late(refusal(), page('1'), { connectivity: tracker });
    await until(() => tracker.current().updateRequired !== null, PROMPT);
    await sleep(200);
    expect(calls).toHaveLength(1);
    tracker.resetUpdateRequired();
    await until(() => calls.length >= 2, PROMPT);
    await written('1');
  });

  it('A6 resume() twice during one pull is the same as once', async () => {
    await goesOn(await late(unauthorized(), page('1'), { resumes: 2 }));
  });

  it('A7 a 401 with no resume() in between holds: one request, one notice', async () => {
    const { state, calls, notices } = await late(unauthorized(), page('1'), { resumes: 0 });
    await until(() => notices.some(Boolean), PROMPT);
    state.reSync();
    await sleep(200);
    expect(calls).toHaveLength(1);
    expect(notices).toEqual([undefined, tillNotice]);
  });
});

describe('the wait after a failed pull', () => {
  it('B1 resume() ends a store wait, clears the notice and pulls', async () => {
    const { state, calls, notices, errors, written } = await setup(
      call => (call === 1 ? forbidden() : call === 2 ? page('1') : undefined), { maxRetryTimeMs: LONG });
    await until(() => errors.length === 1);
    expect(notices).toEqual([undefined, storeNotice]);
    await state.resume();
    await until(() => calls.length >= 2, PROMPT);
    await written('1');
    expect(notices).toEqual([undefined, storeNotice, undefined]);
    expect(errors).toHaveLength(1);
  });

  it('B2 resume() ends a transient wait', async () => {
    const { state, calls, errors, written } = await setup(
      call => (call === 1 ? unreachable() : call === 2 ? page('1') : undefined), { retryTime: LONG });
    await until(() => errors.length === 1);
    await state.resume();
    await until(() => calls.length >= 2, PROMPT);
    await written('1');
  });

  it('B3 a link that comes back ends a transient wait', async () => {
    const connectivity = createConnectivityTracker();
    connectivity.linkDown();
    const { calls, errors, written } = await setup(
      call => (call === 1 ? unreachable() : call === 2 ? page('1') : undefined),
      { connectivity, retryTime: LONG, linkProbeMs: LONG });
    await until(() => errors.length === 1);
    expect(connectivity.current().state).toBe('offline');
    connectivity.linkUp();
    await until(() => calls.length >= 2, PROMPT);
    await written('1');
  });

  it('B4 a link that goes down and comes back does not end a store wait', async () => {
    const connectivity = createConnectivityTracker();
    const { calls, errors } = await setup(() => forbidden(), { connectivity, maxRetryTimeMs: LONG });
    await until(() => errors.length === 1);
    connectivity.linkDown();
    connectivity.linkUp();
    await sleep(200);
    expect(calls).toHaveLength(1);
    expect(errors).toHaveLength(1);
  });

  it('C5 a transient wait ends when another part of the till reaches the store', async () => {
    let clock = 0;
    const connectivity = createConnectivityTracker({ now: () => clock });
    const { calls, errors, written } = await setup(
      call => (call === 1 ? unreachable() : call === 2 ? page('1') : undefined),
      { connectivity, retryTime: LONG, maxRetryTimeMs: LONG, linkProbeMs: LONG });
    await until(() => errors.length === 1);
    // One failure is not offline yet: a second one, from outside, after the confirmation window.
    clock = FAILURE_CONFIRMATION_MS;
    connectivity.recordFailure(unreachable());
    expect(connectivity.current().state).toBe('offline');
    await sleep(50);
    expect(calls).toHaveLength(1);
    connectivity.recordSuccess();
    await until(() => calls.length >= 2, PROMPT);
    await written('1');
  });

  it.each([['store', forbidden], ['transient', unreachable]])('B5 a cancel ends a %s wait, with no further call', async (_kind, failure) => {
    const { state, calls, errors } = await setup(() => failure(), { retryTime: LONG, maxRetryTimeMs: LONG });
    await until(() => errors.length === 1);
    await state.cancel();
    // RxDB's cancel() awaits the checkpoint queue, not the pull, so watch the downstream queue settle.
    const queue = state.internalReplicationState!.streamQueue.down.then(() => 'settled');
    expect(await Promise.race([queue, sleep(1000).then(() => 'still waiting')])).toBe('settled');
    expect(calls).toHaveLength(1);
  });

  it('B6 a wait that ends while paused asks nothing until start()', async () => {
    const { state, calls, errors, written } = await setup(
      call => (call === 1 ? unreachable() : call === 2 ? page('1') : undefined), { retryTime: 1000 });
    await until(() => errors.length === 1);
    await state.pause();
    await sleep(1300);
    expect(calls).toHaveLength(1);
    await state.start();
    await until(() => calls.length >= 2, PROMPT);
    await written('1');
  });

  it('B7 resume() after a pause during the wait asks at once', async () => {
    const { state, calls, errors, written } = await setup(
      call => (call === 1 ? unreachable() : call === 2 ? page('1') : undefined), { retryTime: LONG });
    await until(() => errors.length === 1);
    await state.pause();
    await state.resume();
    await until(() => calls.length >= 2, PROMPT);
    await written('1');
  });

  it('B8 a failing second page goes on from the first page\'s checkpoint', async () => {
    const { state, calls, errors, written } = await setup(
      call => [page('1'), forbidden(), page('2')][call - 1], { pullBatchSize: 1, maxRetryTimeMs: LONG });
    await until(() => errors.length === 1);
    await state.resume();
    await until(() => calls.length >= 3, PROMPT);
    await written('1', '2');
    expect(calls.slice(0, 3)).toEqual([undefined, { id: '1' }, { id: '1' }]);
  });

  it('B9 resume() lets a one-shot replication finish', async () => {
    const { state, errors, ids } = await setup(
      call => (call === 1 ? forbidden() : call === 2 ? page('1') : undefined), { live: false, maxRetryTimeMs: LONG });
    await until(() => errors.length === 1);
    // Not awaited: a one-shot start() settles only once the replication is done.
    void state.resume();
    await until(() => state.isStopped(), PROMPT);
    expect(await ids()).toEqual(['1']);
  });

  it("B10 the browser's online event ends the wait", async () => {
    const first = request();
    const { calls, errors, written } = await setup(
      call => (call === 1 ? first.held : call === 2 ? page('1') : undefined), { retryTime: LONG });
    await until(() => calls.length === 1);
    const fakeWindow = new EventTarget();
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('navigator', { onLine: false });
    first.answer(unreachable());
    await until(() => errors.length === 1);
    await sleep(20);
    expect(calls).toHaveLength(1);
    fakeWindow.dispatchEvent(new Event('online'));
    await until(() => calls.length >= 2, PROMPT);
    vi.unstubAllGlobals();
    await written('1');
  });

  it('B11 each transient failure is one RC_PULL error, with the checkpoint and a doubling delay', async () => {
    const { calls, errors, delays, written } = await setup(
      call => [page('1'), unreachable(), unreachable(), unreachable(), page('2')][call - 1], { pullBatchSize: 1 });
    await until(() => calls.length >= 5);
    await written('1', '2');
    expect(errors.map(error => [error.code, error.parameters.direction, error.parameters.checkpoint]))
      .toEqual(Array(3).fill(['RC_PULL', 'pull', { id: '1' }]));
    expect(errors[0].parameters.errors).toEqual([expect.objectContaining({ message: 'fetch failed' })]);
    expect(delays).toEqual([10, 20, 40]);
  });
});

describe('a sign-in answered inside the notice', () => {
  /** The first pull fails with `answer`, and a notice$ subscriber calls resume() synchronously on the first notice. */
  async function insideNotice(answer: Error, next: (call: number) => unknown, options: Options = {}) {
    const first = request();
    const run = await setup(call => (call === 1 ? first.held : next(call)), { maxRetryTimeMs: LONG, ...options });
    let resumed = false;
    run.state.notice$.subscribe((notice) => {
      if (!notice || resumed) return;
      resumed = true;
      void run.state.resume();
    });
    await until(() => run.calls.length === 1);
    first.answer(answer);
    return run;
  }

  it.each([
    ['C1', 401, unauthorized, tillNotice],
    ['C2', 403, forbidden, storeNotice],
  ])('%s on a %i asks again at once, with no notice and no hold left', async (_row, _status, failure, notice) => {
    let offered = false;
    const { state, calls, notices, errors, ids, written } = await insideNotice(failure(),
      call => (call === 2 ? page('1') : offered ? page('2') : undefined));
    await until(() => calls.length >= 2, PROMPT);
    await written('1');
    expect(notices).toEqual([undefined, notice, undefined]);
    expect(errors).toEqual([]);
    offered = true;
    state.reSync();
    await vi.waitFor(async () => expect(await ids()).toEqual(['1', '2']), { timeout: PROMPT });
  });

  it.each([
    ['C3', 401, unauthorized, tillNotice, 0],
    ['C4', 403, forbidden, storeNotice, 1],
  ])('%s on a %i refused again stops there, with one new notice', async (_row, _status, failure, notice, emitted) => {
    const { calls, notices, errors } = await insideNotice(failure(), () => failure());
    await until(() => calls.length >= 2, PROMPT);
    await sleep(300);
    expect(calls).toHaveLength(2);
    expect(notices).toEqual([undefined, notice, undefined, notice]);
    expect(errors).toHaveLength(emitted);
  });

  it.each([
    ['C6', 401, unauthorized],
    ['C7', 403, forbidden],
  ])('%s a one-shot replication on a %i asks again before it ends', async (_row, _status, failure) => {
    const { state, calls, ids } = await insideNotice(failure(), call => (call === 2 ? page('1') : undefined), { live: false });
    await until(() => state.isStopped(), PROMPT);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(await ids()).toEqual(['1']);
  });

  it('C8 the long wait of the refused call is gone while the next one is on its way', async () => {
    const second = request();
    const { state, calls } = await insideNotice(forbidden(), call => (call === 2 ? second.held : undefined));
    await until(() => calls.length === 2, PROMPT);
    expect(state.retryTime).toBe(10);
    second.answer(page('1') as never);
  });
});

describe('resume() and a push: each row goes once', () => {
  // Seven rows in pages of two: four pages, so RxDB queues pages behind the first (17.5 upstream.js 90-100).
  const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  async function allOnce(accepted: string[]) {
    await until(() => accepted.length >= rows.length, PROMPT);
    await sleep(100);
    expect([...accepted].sort()).toEqual(rows);
  }

  it('P1 resume() ends the wait after a failed push', async () => {
    const { state, accepted, errors } = await setup(() => undefined,
      { rows, retryTime: LONG, push: call => (call === 1 ? unreachable() : undefined) });
    await until(() => errors.length === 1);
    expect(accepted).toEqual([]);
    await state.resume();
    await allOnce(accepted);
  });

  it('P2 a link that comes back ends the wait after a failed push', async () => {
    const connectivity = createConnectivityTracker();
    connectivity.linkDown();
    let down = true;
    const answer = () => (down ? unreachable() : undefined);
    const { accepted, errors } = await setup(answer, { rows, connectivity, retryTime: LONG, push: answer });
    await until(() => errors.some(error => error.code === 'RC_PUSH') && errors.some(error => error.code === 'RC_PULL'));
    expect(connectivity.current().state).toBe('offline');
    down = false;
    connectivity.linkUp();
    await allOnce(accepted);
  });

  it('P3 a push in flight during resume() is not sent again', async () => {
    const first = request();
    const { state, accepted, pushes } = await setup(() => undefined,
      { rows, push: call => (call === 1 ? first.held : undefined) });
    await until(() => pushes() === 1);
    await state.resume();
    await sleep(50);
    expect(pushes()).toBe(1);
    first.answer();
    await allOnce(accepted);
  });
});
