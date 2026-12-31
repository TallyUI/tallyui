// @vitest-environment node
import { ConnectorUnauthorizedError, type TenderCorrectionOutcome, type TenderCorrectionRequest } from '@tallyui/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { posOrderCollection, uuidv7, type PosOrder, type PosOrderPayment, type PosOrderTenderCorrection } from '../pos-order';
import { posRefundCreator, type PosRefund } from '../refund/pos-refund';
import { deriveDrawerTerms, paymentLedgerRows, takingsByMethod } from '../register/expected';
import { outboxLogger } from './logger';
import { checkTenderCorrection, correctTender, type TenderCorrectionDeps } from './tender-correction';
import { createTenderCorrectionAsker } from './tender-correction-asker';

const at = '2026-12-31T09:00:00.000Z', second = 1000, minute = 60 * second, day = 24 * 60 * minute;
const toCard = { method: 'external' as const, methodId: 'pos_card' }, toCash = { method: 'cash' as const, methodId: 'pos_cash' };
const cash: PosOrderPayment = { id: 'pay-1', ...toCash, amountMinor: 1200, tenderedMinor: 2000, changeMinor: 800, sessionId: 's1', takenAt: at };
const card: PosOrderPayment = { id: 'pay-1', ...toCard, amountMinor: 1200, sessionId: 's1', takenAt: at };

let db: RxDatabase, orders: RxCollection<PosOrder>, refunds: RxCollection<PosRefund>, now: number;
let warn: ReturnType<typeof vi.spyOn>;
const stops: Array<() => void> = [];
beforeEach(async () => {
  db = await createRxDatabase({ name: `tcasker${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), pos_refunds: posRefundCreator() });
  orders = db.pos_orders as RxCollection<PosOrder>;
  refunds = db.pos_refunds as unknown as RxCollection<PosRefund>;
  now = Date.parse(at);
  warn = vi.spyOn(outboxLogger, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  // RxDB queues its idle waits for all databases in one chain: a wait left on the replaced timers would hold every later one.
  if (vi.isFakeTimers()) for (let i = 0; i < 5; i++) { await vi.advanceTimersByTimeAsync(second); await settle(); }
  // `clock()` spies on the replaced `setTimeout`: restored after `useRealTimers()`, the spy would put the replaced one back.
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.remove();
});

/** A change on record with no answer yet, asked for `age` ago. */
const waiting = (to: Pick<PosOrderTenderCorrection, 'method' | 'methodId'> = toCard, age = 0): PosOrderTenderCorrection =>
  ({ commandId: uuidv7(), ...to, by: '7', byName: 'Pat', at: new Date(now - age).toISOString() });
async function sale(payments: PosOrderPayment[] = [{ ...cash, correction: waiting() }], over: Partial<PosOrder> = {}): Promise<string> {
  const id = uuidv7(), totalMinor = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  await orders.insert({ id, sessionId: 's1', registerId: 'register-1', commandId: uuidv7(), createdAt: at, updatedAt: at, currency: 'USD', pricesIncludeTax: false,
    lines: [{ id: 'line', productId: 'shirt', name: 'Shirt', sku: 'BLUE', quantity: 1, unitPriceMinor: totalMinor, discountMinor: 0, netMinor: totalMinor, taxLines: [] }],
    payments, customer: null, totalMinor, subtotalMinor: totalMinor, discountMinor: 0, taxMinor: 0, syncStatus: 'applied',
    serverRefs: { orderId: '115', displayId: '1001', totalMinor }, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...over });
  return id;
}
const stored = async (id: string) => (await orders.findOne(id).exec())!.toMutableJSON() as PosOrder;
const recorded = async (id: string) => (await stored(id)).payments[0].correctedFrom?.length ?? 0;
/** Expected cash and takings under card for the session the sale was made in; float 100.00. */
async function figures(id: string) {
  const order = await stored(id);
  const terms = deriveDrawerTerms({ session: { id: 's1', countedFloatMinor: 10000 }, movements: [], ledgerRowsBySession: paymentLedgerRows([order]), refunds: [] });
  return { cash: terms.expected.cash, card: takingsByMethod([order], 's1')['external:pos_card']?.amountMinor ?? 0, sales: terms.sessionSalesMinor };
}

type Answer = (request: TenderCorrectionRequest) => Promise<TenderCorrectionOutcome>;
const yes: Answer = async (request) => ({ kind: 'done', paymentId: `store-${request.commandId}`, methodId: request.methodId });
const says = (outcome: TenderCorrectionOutcome): Answer => async () => outcome;
const noAnswer: TenderCorrectionOutcome = { kind: 'retry', reason: 'network', sent: true };
const absent: TenderCorrectionOutcome = { kind: 'absent' };

/** The register has no session yet, as at start: the look does not need one. */
const depsWith = (correct: Answer): TenderCorrectionDeps => ({ orders, refunds, correct, till: () => undefined, now: () => new Date(now) });
function asker(answer: Answer = yes) {
  const correct = vi.fn(answer), state = { offered: true };
  const made = createTenderCorrectionAsker({ orders, deps: () => (state.offered ? depsWith(correct) : undefined), now: () => now });
  stops.push(made.stop);
  return { ...made, correct, state };
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((resolve) => { setImmediate(resolve); }); };
/** Real timers are replaced; `pass` moves the clock and lets the work it starts end. `live` counts the looks planned. */
function clock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const set = vi.spyOn(globalThis, 'setTimeout'), cleared = vi.spyOn(globalThis, 'clearTimeout');
  let fired = 0;
  const looks = new Set([10 * second, minute, 5 * minute]);
  return {
    pass: async (ms: number) => { now += ms; await vi.advanceTimersByTimeAsync(ms); await settle(); },
    live: () => set.mock.calls.filter(([, ms], i) => looks.has(ms as number) && i >= fired && !cleared.mock.calls.some(([timer]) => timer === set.mock.results[i].value)).length,
    forget: () => { fired = set.mock.calls.length; },
  };
}
/** An answer the test gives when it wants to. */
function held() {
  const answers: Array<(outcome: TenderCorrectionOutcome) => void> = [];
  return { answers, answer: (() => new Promise((resolve) => { answers.push(resolve); })) as Answer };
}

describe('at start', () => {
  it.each([
    ['TCW1 cash to card', { ...cash }, toCard, { cash: 11200, card: 0, sales: 1200 }, { cash: 10000, card: 1200, sales: 1200 }],
    ['TCW1 card to cash', { ...card }, toCash, { cash: 10000, card: 1200, sales: 1200 }, { cash: 11200, card: 0, sales: 1200 }],
  ] as const)('%s: a change the store made and the till died on is recorded', async (_name, payment, to, before, after) => {
    const correction = waiting(to), id = await sale([{ ...payment, correction }]), { start, correct } = asker();
    expect(await figures(id)).toEqual(before);
    start();
    await vi.waitFor(async () => expect(await recorded(id)).toBe(1));
    expect(await figures(id)).toEqual(after);
    expect((await stored(id)).payments[0]).toMatchObject({ ...to, correctedFrom: [{ method: payment.method, by: '7', byName: 'Pat', storePaymentId: `store-${correction.commandId}` }] });
    expect((await stored(id)).payments[0]).not.toHaveProperty('correction');
    expect(correct.mock.calls).toEqual([[{ storeOrderId: '115', clientOrderId: id, paymentId: 'pay-1', commandId: correction.commandId,
      methodId: to.methodId, amountMinor: 1200, currency: 'USD', only: 'read' }]]);
  });

  it.each<[string, Answer]>([
    ['not there', says(absent)],
    ['refused', says({ kind: 'refused', code: 'read_accepted', message: 'No.' })],
    ['refused before the payments were read', says({ kind: 'refused', code: 'forbidden', message: 'No.', unread: true })],
    ['gone', says({ kind: 'gone' })],
    ['no answer', says(noAnswer)],
    ['a rejected call', async () => { throw new Error('down'); }],
    ['a rejected sign-in', async () => { throw new ConnectorUnauthorizedError('sign in', 401); }],
  ])('TCW2 %s: the stored sale stays exactly as it was', async (_name, answer) => {
    const id = await sale(), before = await stored(id), { start, correct } = asker(answer);
    start();
    await vi.waitFor(() => expect(correct).toHaveBeenCalled());
    await settle();
    expect(await stored(id)).toEqual(before);
    expect(correct.mock.calls.every(([request]) => request.only === 'read')).toBe(true);
    expect(correct).toHaveBeenCalledTimes(1);
  });

  it.each(['rejects', 'hangs'])('TCW3 one read %s: the other waiting change is still recorded', async (mode) => {
    const ids = [await sale(), await sale()], { pass } = clock();
    let first = true;
    const { start, correct } = asker(async (request) => {
      if (!first) return yes(request);
      first = false;
      if (mode === 'rejects') throw new Error('down');
      return new Promise(() => {});
    });
    start();
    await settle();
    if (mode === 'hangs') {
      expect(correct).toHaveBeenCalledTimes(1);
      await pass(minute);
    }
    expect(correct).toHaveBeenCalledTimes(2);
    expect((await recorded(ids[0])) + (await recorded(ids[1]))).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it('TCW3 a rejected sign-in ends the look: the next change would get the same', async () => {
    await sale();
    await sale();
    const { start, correct } = asker(async () => { throw new ConnectorUnauthorizedError('sign in', 401); });
    start();
    await vi.waitFor(() => expect(correct).toHaveBeenCalled());
    await settle();
    expect(correct).toHaveBeenCalledTimes(1);
  });

  it('TCW4 nothing waiting, or a sale the store does not have yet: nothing is asked and no look is planned', async () => {
    await sale([cash]);
    await sale(undefined, { syncStatus: 'pending', serverRefs: undefined });
    await sale(undefined, { serverRefs: undefined });
    await sale(undefined, { syncStatus: 'rejected' });
    const { live, pass } = clock(), { start, correct } = asker();
    start();
    await settle();
    expect(live()).toBe(0);
    await pass(10 * minute);
    expect(correct).not.toHaveBeenCalled();
  });
});

describe('after a change', () => {
  it('TCW5 no answer to the request: looked for after 10 s, 60 s and then every 5 minutes, until the store has it', async () => {
    const id = await sale([cash]), { pass, live, forget } = clock();
    let landed = false;
    const { start, wake, correct } = asker(async (request) => (landed ? yes(request) : absent));
    start();
    await settle();
    await correctTender({ ...depsWith(says(noAnswer)), till: () => ({ registerId: 'register-1', session: { id: 's1', status: 'open' } }) },
      { orderId: id, paymentId: 'pay-1', to: toCard, by: '7', byName: 'Pat' });
    expect((await stored(id)).payments[0].correction).toBeDefined();
    wake();
    await settle();
    let asked = 0;
    for (const wait of [10 * second, minute, 5 * minute, 5 * minute]) {
      await pass(wait - 1);
      expect(correct).toHaveBeenCalledTimes(asked);
      if (asked === 3) { landed = true; forget(); }
      await pass(1);
      expect(correct).toHaveBeenCalledTimes(++asked);
    }
    expect(await figures(id)).toEqual({ cash: 10000, card: 1200, sales: 1200 });
    expect(live()).toBe(0);
    await pass(10 * minute);
    expect(correct).toHaveBeenCalledTimes(asked);
  });

  it('TCW6 another change while a look is planned: the times begin again at 10 s, never sooner', async () => {
    await sale();
    const { pass } = clock(), { start, wake, correct } = asker(says(absent));
    start();
    await settle();
    await pass(10 * second);
    expect(correct).toHaveBeenCalledTimes(2);
    await pass(5 * second);
    wake();
    await pass(10 * second - 1);
    expect(correct).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(correct).toHaveBeenCalledTimes(3);
    await pass(minute);
    expect(correct).toHaveBeenCalledTimes(4);
  });
  it('TCW6 another change while a look runs: never two at once, and the next one comes 10 s later', async () => {
    await sale();
    const { pass } = clock(), { answers, answer } = held(), { start, wake, correct } = asker(answer);
    start();
    await settle();
    wake();
    await pass(10 * second);
    expect(correct).toHaveBeenCalledTimes(1);
    answers[0](absent);
    await settle();
    await pass(10 * second);
    expect(correct).toHaveBeenCalledTimes(2);
  });

  it('TCW23 a change on another sale while a look runs is asked about 10 s later, also when the look had its yes', async () => {
    const first = await sale();
    const { pass } = clock(), { answers, answer } = held(), { start, wake, correct } = asker(answer);
    start();
    await settle();
    const other = await sale();
    wake();
    answers[0]({ kind: 'done', paymentId: 'store-one', methodId: 'pos_card' });
    await settle();
    expect(await recorded(first)).toBe(1);
    expect(correct).toHaveBeenCalledTimes(1);
    await pass(10 * second);
    expect(correct).toHaveBeenCalledTimes(2);
    answers[1]({ kind: 'done', paymentId: 'store-two', methodId: 'pos_card' });
    await settle();
    expect(await recorded(other)).toBe(1);
  });

  it('TCW7 a change older than a day is asked about until it had an answer, and then only at the next start', async () => {
    const old = await sale([{ ...cash, correction: waiting(toCard, 2 * day) }]), { pass, live, forget } = clock();
    let outcome: TenderCorrectionOutcome = noAnswer;
    const { start, correct } = asker(async () => outcome);
    start();
    await settle();
    expect(correct).toHaveBeenCalledTimes(1);
    outcome = absent;
    forget();
    await pass(10 * second);
    expect(correct).toHaveBeenCalledTimes(2);
    expect(live()).toBe(0);
    const young = await sale();
    const next = asker(async () => absent);
    next.start();
    await settle();
    expect(next.correct.mock.calls.map(([request]) => request.clientOrderId).sort()).toEqual([old, young].sort());
    await pass(10 * second);
    expect(next.correct.mock.calls.slice(2).map(([request]) => request.clientOrderId)).toEqual([young]);
    // The young one grows old too.
    await pass(day);
    const asked = next.correct.mock.calls.length;
    await pass(day);
    expect(next.correct).toHaveBeenCalledTimes(asked);
  });
});

describe('together with the cashier', () => {
  it('TCW8 the check by hand and the look both hear yes: recorded once', async () => {
    const id = await sale(), { answers, answer } = held(), { start, correct } = asker(answer);
    const done: TenderCorrectionOutcome = { kind: 'done', paymentId: 'store-one', methodId: 'pos_card' };
    start();
    await vi.waitFor(() => expect(correct).toHaveBeenCalled());
    await checkTenderCorrection(depsWith(says(done)), { orderId: id, paymentId: 'pay-1' });
    const after = await stored(id);
    expect(after.payments[0].correctedFrom).toHaveLength(1);
    answers[0](done);
    await settle();
    expect(await stored(id)).toEqual(after);
  });
  it('TCW9 a yes to an earlier change says nothing about the one on record now', async () => {
    const id = await sale(), { answers, answer } = held(), { start, correct } = asker(answer);
    start();
    await vi.waitFor(() => expect(correct).toHaveBeenCalled());
    await (await orders.findOne(id).exec())!.incrementalModify((data) => { data.payments[0].correction = waiting({ method: 'external', methodId: 'pos_cheque' }); return data; });
    const before = await stored(id);
    answers[0]({ kind: 'done', paymentId: 'store-one', methodId: 'pos_card' });
    await settle();
    expect(await stored(id)).toEqual(before);
  });
});

it('TCW24 stopped while a look is planned: no timer is left', async () => {
  await sale();
  const { live } = clock(), { start, stop } = asker(says(absent));
  start();
  await settle();
  expect(live()).toBe(1);
  stop();
  expect(live()).toBe(0);
});

it('TCW10 stopped: an answer that comes later is not written, nothing more is asked, and no warning', async () => {
  const ids = [await sale(), await sale()], before = [await stored(ids[0]), await stored(ids[1])];
  const { pass, live } = clock(), { answers, answer } = held(), { start, wake, stop, correct } = asker(answer);
  start();
  await settle();
  stop();
  answers[0]({ kind: 'done', paymentId: 'store-one', methodId: 'pos_card' });
  await settle();
  wake();
  await pass(10 * minute);
  expect(correct).toHaveBeenCalledTimes(1);
  expect([await stored(ids[0]), await stored(ids[1])]).toEqual(before);
  expect(live()).toBe(0);
  expect(warn).not.toHaveBeenCalled();
});

it('TCW11 the store is not known to offer it yet: nothing is asked, and it is once it does, an old change too', async () => {
  const id = await sale([{ ...cash, correction: waiting(toCard, 2 * day) }]), { pass } = clock(), { start, state, correct } = asker();
  state.offered = false;
  start();
  await settle();
  expect(correct).not.toHaveBeenCalled();
  state.offered = true;
  await pass(10 * second);
  expect(correct).toHaveBeenCalledTimes(1);
  expect(await recorded(id)).toBe(1);
});

it('TCW16 while the store is not known to offer it the stored sales are not read; once it is, a later look finds the change', async () => {
  const id = await sale(), query = vi.spyOn(orders.storageInstance, 'query'), { pass } = clock(), { start, state, correct } = asker();
  state.offered = false;
  start();
  await settle();
  await pass(10 * second);
  expect(query).not.toHaveBeenCalled();
  state.offered = true;
  await pass(minute);
  expect(correct).toHaveBeenCalledTimes(1);
  expect(await recorded(id)).toBe(1);
});

it('TCW17 the storage is asked only for the sales with a change', async () => {
  for (let i = 0; i < 3; i++) await sale([cash]);
  const id = await sale([card, { ...cash, id: 'pay-2', correction: waiting() }]), query = vi.spyOn(orders.storageInstance, 'query'), { start, correct } = asker(says(absent));
  start();
  await vi.waitFor(() => expect(correct).toHaveBeenCalledTimes(1));
  expect(query.mock.calls[0][0].query.selector).toMatchObject({ payments: { $elemMatch: { correction: { $exists: true } } } });
  expect((await query.mock.results[0].value).documents.map((order: { id: string }) => order.id)).toEqual([id]);
});

describe('asked for again', () => {
  it('TCW18 an old change that had its answer is looked at until the store has answered once more', async () => {
    await sale([{ ...cash, correction: waiting(toCard, 2 * day) }]);
    const { pass } = clock(), { start, wake, correct } = asker(says(absent));
    start();
    await settle();
    await pass(10 * minute);
    expect(correct).toHaveBeenCalledTimes(1);
    wake();
    await pass(10 * second);
    expect(correct).toHaveBeenCalledTimes(2);
    await pass(10 * minute);
    expect(correct).toHaveBeenCalledTimes(2);
  });
  it('TCW19 an answer to a look that began before does not count as the new one', async () => {
    await sale([{ ...cash, correction: waiting(toCard, 2 * day) }]);
    const { pass } = clock(), { answers, answer } = held(), { start, wake, correct } = asker(answer);
    start();
    await settle();
    wake();
    answers[0](absent);
    await settle();
    await pass(10 * second);
    expect(correct).toHaveBeenCalledTimes(2);
    answers[1](absent);
    await settle();
    await pass(10 * minute);
    expect(correct).toHaveBeenCalledTimes(2);
  });
});
