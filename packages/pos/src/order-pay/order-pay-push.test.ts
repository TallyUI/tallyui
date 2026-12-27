// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { ConnectorUnauthorizedError, type OrderPay, type OrderPushResult, type RefusedOrderSettlement } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { toOrderCreateEnvelope, UnsupportedOrderVersionError } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { uuidv7 } from '../pos-order/uuidv7';
import {
  addOrderPayJournalCollection, createOrderPayStore, createOrderPayPush, orderPayCartLocked, orderPayTenderRefusal,
  ORDER_PAY_PUSH_SETTLE_MS, type OrderPayJournalEntry, type OrderPayLink, type OrderPayPush, type OrderPayPushDeps,
} from './index';

function cart(quantity = 1) {
  const builder = createOrderBuilder({ currency: 'EUR', allowDecimalQuantity: true,
    taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', name: 'Shirt', quantity, unitPrice: { amount: 1200, currency: 'EUR' } });
  return builder;
}

const sale = cart().getSnapshot();
const saleId = sale.id;
const input = { sale, online: true };
const back = { saleId, online: true };
const start = '2026-12-21T10:00:00.000Z';
const later = '2026-12-21T10:02:00.000Z';
const figures = { storeOrderId: '203', displayId: '#203', totalMinor: 1200, currency: 'EUR' };
const pushed = { kind: 'pushed', ...figures, status: 'pending', adopted: false } as const;
const changed = { kind: 'changed', status: 'processing', capturedMinor: 1200 } as const;
const done = { kind: 'done', status: 'cancelled' } as const;
const retry = { kind: 'retry', reason: 'payment_in_motion' } as const;
const entry: OrderPayJournalEntry = {
  saleId, attemptId: uuidv7(), storeOrderId: '203', currency: 'EUR', readTotalMinor: 1200, drawerMethodIds: [],
  state: 'not_paid', openedAt: start, updatedAt: start,
};
const pushedLink: OrderPayLink = { recordId: uuidv7(), pushId: uuidv7(), state: 'pushed', at: start, ...figures };
const port = vi.fn<NonNullable<OrderPay['push']>>();
const cancel = vi.fn<NonNullable<RefusedOrderSettlement['cancel']>>();
let db: RxDatabase;
let time: string;
let deps: OrderPayPushDeps;
let till: OrderPayPush;
const read = () => deps.links.get(saleId);

beforeEach(async () => {
  db = await createRxDatabase({ name: `push${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  time = start;
  deps = {
    ...createOrderPayStore(await addOrderPayJournalCollection(db)),
    outboxRoute: { attached: () => true },
    context: { connectorId: 'shop', baseUrl: 'https://shop.test', headers: {} },
    orderPay: { push: port.mockReset().mockResolvedValue(pushed) },
    settle: { cancel: cancel.mockReset().mockResolvedValue(done) },
    deviceId: 'till-1', now: () => time,
  };
  till = createOrderPayPush(deps);
});
afterEach(async () => { await db.close(); });

it('no push until an outbox carries the route', async () => {
  const newId = vi.fn(() => uuidv7());
  const unwired = createOrderPayPush({ ...deps, newId, outboxRoute: { attached: () => false } });
  expect(await unwired.push(input)).toEqual({ kind: 'refused', reason: 'outbox_not_wired' });
  expect(await read()).toBeUndefined();
  expect(newId).not.toHaveBeenCalled();
  expect(port).not.toHaveBeenCalled();
  expect((await till.push(input)).kind).toBe('pushed');
  expect(await unwired.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(await read()).toBeUndefined();
});

it('the push needs the outbox route', () => {
  const { outboxRoute: _route, ...missing } = deps;
  // @ts-expect-error A host must supply the route its outbox carries.
  createOrderPayPush(missing);
});

it('stores the link before the push leaves', async () => {
  let stored: OrderPayLink | undefined;
  port.mockImplementationOnce(async () => {
    stored = await read();
    return pushed;
  });
  expect((await till.push(input)).kind).toBe('pushed');
  const [context, { recordId, pushId, envelope, local }] = port.mock.calls[0];
  expect(context).toBe(deps.context);
  expect(stored).toStrictEqual({ state: 'pushing', recordId, pushId, currency: 'EUR', at: start });
  expect(pushId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  expect(pushId).not.toBe(recordId);
  expect(pushId).not.toBe(envelope!.id);
  expect(envelope).toMatchObject({ deviceId: 'till-1', attempt: 1, payload: { clientOrderId: recordId, payments: [] } });
  expect(local).toMatchObject({ id: recordId, payments: [] });
});

it('sends nothing when the link cannot be stored', async () => {
  vi.spyOn(deps.linkWriter, 'put').mockRejectedValueOnce(new Error('disk'));
  expect(await till.push(input)).toEqual({ kind: 'refused', reason: 'journal_failed' });
  expect(port).not.toHaveBeenCalled();
  expect(await read()).toBeUndefined();
});

it('a restarted till resends the same push ids', async () => {
  port.mockRejectedValueOnce({ code: 'network' });
  expect(await till.push(input)).toEqual({ kind: 'refused', reason: 'offline' });
  const { recordId, pushId } = port.mock.calls[0][1];
  expect(await read()).toMatchObject({ state: 'pushing', recordId, pushId });
  const restarted = createOrderPayPush(deps);
  expect((await restarted.push(input)).kind).toBe('pushed');
  expect(port.mock.calls[1][1]).toMatchObject({ recordId, pushId });
});

it('a retried push keeps its ids', async () => {
  const newId = vi.fn(() => uuidv7());
  const register = createOrderPayPush({ ...deps, newId });
  port.mockResolvedValueOnce({ kind: 'retry', reason: 'busy' });
  expect(await register.push(input)).toEqual({ kind: 'refused', reason: 'retry' });
  const { recordId, pushId } = port.mock.calls[0][1];
  expect(newId.mock.results.map(result => result.value)).toEqual([recordId, pushId]);
  expect(await read()).toMatchObject({ state: 'pushing', recordId, pushId });
  expect((await register.push(input)).kind).toBe('pushed');
  expect(port.mock.calls[1][1]).toMatchObject({ recordId, pushId });
  expect(newId).toHaveBeenCalledTimes(2);
});

it('every push stamps its time before it leaves', async () => {
  const stamps: Array<string | undefined> = [];
  port.mockImplementation(async () => {
    stamps.push((await read())?.at);
    return retry;
  });
  await till.push(input);
  time = later;
  await till.push(input);
  expect(stamps).toEqual([start, later]);
  time = '2026-12-21T10:03:00.000Z';
  vi.spyOn(deps.linkWriter, 'put').mockRejectedValueOnce(new Error('disk'));
  expect(await till.push(input)).toEqual({ kind: 'refused', reason: 'journal_failed' });
  expect(port).toHaveBeenCalledTimes(2);
  expect((await read())?.at).toBe(later);
});

it("stores the store's answer and never pushes twice", async () => {
  const first = await till.push(input);
  const { recordId, pushId } = port.mock.calls[0][1];
  const link = { recordId, pushId, state: 'pushed', ...figures, at: start };
  expect(await read()).toStrictEqual(link);
  expect(first).toStrictEqual({ kind: 'pushed', link });
  expect(await till.push(input)).toStrictEqual(first);
  expect(port).toHaveBeenCalledTimes(1);
});

it('one push per sale at a time', async () => {
  const [first, second] = await Promise.all([till.push(input), till.push(input)]);
  expect(port).toHaveBeenCalledTimes(1);
  expect(first.kind).toBe('pushed');
  expect(second).toEqual(first);
});

it.each([{ totalMinor: 1201 }, { currency: 'USD' }])('a store total that differs is kept and refused', async difference => {
  port.mockResolvedValueOnce({ ...pushed, ...difference });
  const refusal = { kind: 'refused', reason: 'store_total_differs' };
  expect(await till.push(input)).toEqual(refusal);
  expect(await read()).toMatchObject({ state: 'pushed', ...figures, ...difference });
  expect(await till.push(input)).toEqual(refusal);
  expect(port).toHaveBeenCalledTimes(1);
});

it.each([
  ['out_of_stock', 'store_refused'],
  ['store_order_changed', 'store_order_changed'],
])('a refused push keeps its link', async (code, reason) => {
  port.mockResolvedValueOnce({ kind: 'refused', code, message: 'No longer available' });
  expect(await till.push(input)).toEqual({ kind: 'refused', reason, message: 'No longer available' });
  const { recordId, pushId } = port.mock.calls[0][1];
  expect(await read()).toMatchObject({ state: 'pushing', recordId, pushId });
});

it('a sale that cannot be pushed leaves no link', async () => {
  const paid = cart();
  paid.addPayment({ method: 'cash', amountMinor: 1200 });
  await expect(till.push({ ...input, sale: paid.getSnapshot() })).rejects.toThrow('the push form takes no payments');
  expect(await deps.links.all()).toEqual([]);
  const reopened = { ...sale, storeOrder: { id: '42', revision: '1' } };
  expect(await till.push({ ...input, sale: reopened })).toEqual({ kind: 'refused', reason: 'reopened' });
  expect(await deps.links.all()).toEqual([]);
  const half = cart(0.5).getSnapshot();
  await expect(till.push({ ...input, sale: half, finalize: { capabilities: { orderCreate: 1 } } }))
    .rejects.toThrow(UnsupportedOrderVersionError);
  expect(await deps.links.all()).toEqual([]);
  expect(port).not.toHaveBeenCalled();
  port.mockResolvedValueOnce({ ...pushed, totalMinor: half.totalMinor });
  const result = await till.push({ ...input, sale: half, finalize: { capabilities: { orderCreate: 16, decimalQuantity: 1 } } });
  expect(result.kind).toBe('pushed');
  expect(port.mock.calls[0][1].envelope!.payload.lines[0].quantity).toBe(0.5);
});

it('offline, nothing is pushed', async () => {
  expect(await till.push({ sale, online: false })).toEqual({ kind: 'refused', reason: 'offline' });
  expect(await read()).toBeUndefined();
  expect(port).not.toHaveBeenCalled();
});

it('no push port, no push', async () => {
  const unsupported = createOrderPayPush({ ...deps, orderPay: {} });
  expect(await unsupported.push(input)).toEqual({ kind: 'refused', reason: 'unsupported' });
  expect(await read()).toBeUndefined();
});

it('back to cart cancels the store order and the next push gets a new uuid', async () => {
  await till.push(input);
  const original = (await read())!;
  time = later;
  let stored: OrderPayLink | undefined;
  cancel.mockImplementationOnce(async () => {
    stored = await read();
    return done;
  });
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  const [context, request] = cancel.mock.calls[0];
  expect(context).toBe(deps.context);
  expect(request).toStrictEqual({ storeOrderId: '203', clientOrderId: original.recordId, attemptId: expect.any(String) });
  expect(request.attemptId).not.toBe(original.pushId);
  expect(stored).toStrictEqual({ ...original, state: 'cancelling', cancelAttemptId: request.attemptId });
  expect(await read()).toBeUndefined();
  expect((await till.push(input)).kind).toBe('pushed');
  const next = port.mock.calls[1][1];
  expect(next.recordId).not.toBe(original.recordId);
  expect(next.pushId).not.toBe(original.pushId);
});

it.each([
  { error: { code: 'network' }, reason: 'offline' },
  { error: new Error('boom'), reason: 'retry' },
  { error: undefined, reason: 'retry' },
])('a lost cancel answer keeps the link and its attempt id', async ({ error, reason }) => {
  await till.push(input);
  const original = await read();
  if (error) cancel.mockRejectedValueOnce(error);
  else cancel.mockResolvedValueOnce(retry);
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason });
  const { attemptId } = cancel.mock.calls[0][1];
  expect(await read()).toStrictEqual({ ...original, state: 'cancelling', cancelAttemptId: attemptId });
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(cancel.mock.calls[1][1].attemptId).toBe(attemptId);
});

it('an order gone from the store clears the link', async () => {
  await till.push(input);
  cancel.mockResolvedValueOnce({ kind: 'gone' });
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(await read()).toBeUndefined();
});

it.each([
  { answer: changed, reason: 'store_order_changed', message: changed.status },
  { answer: { kind: 'refused', code: 'denied', message: 'No' } as const, reason: 'store_refused', message: 'No' },
])('a store order that changed keeps its link', async ({ answer, reason, message }) => {
  await till.push(input);
  const original = await read();
  time = later;
  cancel.mockResolvedValueOnce(answer);
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason, message });
  expect(await read()).toStrictEqual(original);
  expect(await read()).not.toHaveProperty('cancelAttemptId');
});

it.each(['absent', 'pushed'])('back to cart finds a lost push before cancelling', async kind => {
  port.mockRejectedValueOnce({ code: 'network' });
  await till.push(input);
  const { recordId, pushId } = (await read())!;
  time = later;
  port.mockResolvedValueOnce(kind === 'absent' ? { kind } : { ...pushed, adopted: true });
  let beforeCancel: OrderPayLink | undefined;
  cancel.mockImplementationOnce(async () => {
    beforeCancel = await read();
    return done;
  });
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(port.mock.calls[1]).toStrictEqual([deps.context, { pushId, recordId, adoptOnly: true }]);
  if (kind === 'absent') expect(cancel).not.toHaveBeenCalled();
  else {
    expect(beforeCancel).toMatchObject({ ...figures, state: 'cancelling', recordId, pushId, at: start });
    expect(cancel.mock.calls[0][1]).toStrictEqual({ storeOrderId: '203', clientOrderId: recordId, attemptId: beforeCancel!.cancelAttemptId });
  }
  expect(await read()).toBeUndefined();
});

it('a lost push found in another currency never opens the page', async () => {
  port.mockRejectedValueOnce({ code: 'network' });
  await till.push(input);
  time = later;
  port.mockResolvedValueOnce({ ...pushed, currency: 'USD', adopted: true });
  cancel.mockResolvedValueOnce(changed);
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason: 'store_order_changed', message: changed.status });
  const link = await read();
  expect(link).toMatchObject({ state: 'pushed', currency: 'USD' });
  expect(await till.push(input)).toEqual({ kind: 'refused', reason: 'store_total_differs' });
  expect(port).toHaveBeenCalledTimes(2);
  expect(orderPayTenderRefusal({ link, entry: undefined, online: true, sale })).toBe(totalSentence);
});

const stockRefusal = { kind: 'refused', code: 'insufficient_stock', message: 'No longer available' } as const;

it('back to cart clears at once after the store refused the push', async () => {
  port.mockResolvedValueOnce(stockRefusal).mockResolvedValueOnce({ kind: 'absent' });
  expect(await till.push(input)).toEqual({ kind: 'refused', reason: 'store_refused', message: stockRefusal.message });
  const { recordId, pushId } = (await read())!;
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(await read()).toBeUndefined();
  expect(cancel).not.toHaveBeenCalled();
  expect(port.mock.calls[1]).toStrictEqual([deps.context, { pushId, recordId, adoptOnly: true }]);
});

it('a lost push before a refusal still waits', async () => {
  port.mockRejectedValueOnce({ code: 'network' }).mockResolvedValueOnce(stockRefusal).mockResolvedValueOnce({ kind: 'absent' });
  await till.push(input);
  await till.push(input);
  const original = await read();
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason: 'push_unanswered' });
  expect(await read()).toStrictEqual(original);
});

it('a lost push after a refusal still waits', async () => {
  port.mockResolvedValueOnce(stockRefusal).mockRejectedValueOnce({ code: 'network' }).mockResolvedValueOnce({ kind: 'absent' });
  await till.push(input);
  await till.push(input);
  const original = await read();
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason: 'push_unanswered' });
  expect(await read()).toStrictEqual(original);
});

it('a push that may still be landing is not taken as absent', async () => {
  expect(ORDER_PAY_PUSH_SETTLE_MS).toBe(60_000);
  port.mockRejectedValueOnce({ code: 'network' }).mockResolvedValue({ kind: 'absent' });
  await till.push(input);
  const original = (await read())!;
  time = new Date(Date.parse(start) + ORDER_PAY_PUSH_SETTLE_MS - 1).toISOString();
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason: 'push_unanswered' });
  expect(port.mock.calls[1][1]).toStrictEqual({ recordId: original.recordId, pushId: original.pushId, adoptOnly: true });
  expect(await read()).toStrictEqual(original);
  time = new Date(Date.parse(start) + ORDER_PAY_PUSH_SETTLE_MS).toISOString();
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(port.mock.calls[2][1]).toStrictEqual(port.mock.calls[1][1]);
  expect(await read()).toBeUndefined();
  expect(cancel).not.toHaveBeenCalled();
});

it('back to cart refuses while the push is unanswered, then works', async () => {
  let started!: () => void;
  let answer!: (result: OrderPushResult) => void;
  const called = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<OrderPushResult>(resolve => { answer = resolve; });
  port.mockImplementationOnce(() => { started(); return pending; });
  const sending = till.push(input);
  await called;
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason: 'push_unanswered' });
  expect(cancel).not.toHaveBeenCalled();
  expect(port).toHaveBeenCalledTimes(1);
  answer(pushed);
  expect((await sending).kind).toBe('pushed');
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(cancel).toHaveBeenCalledTimes(1);
});

it.each([
  ['open', 'attempt_open'], ['check_order', 'attempt_open'], ['paid', 'paid'],
] as const)('back to cart waits for an open page attempt', async (state, reason) => {
  await till.push(input);
  const original = await read();
  await deps.journal.put({ ...entry, state });
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason });
  expect(await read()).toStrictEqual(original);
  expect(port).toHaveBeenCalledTimes(1);
  expect(cancel).not.toHaveBeenCalled();
});

it('back to cart frees a not-paid attempt', async () => {
  await till.push(input);
  await deps.journal.put(entry);
  time = later;
  cancel.mockResolvedValueOnce(retry);
  expect(await till.backToCart(back)).toEqual({ kind: 'refused', reason: 'retry' });
  expect(await deps.journal.get(saleId)).toStrictEqual(entry);
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(await deps.journal.get(saleId)).toStrictEqual({ ...entry, state: 'released', updatedAt: later });
  expect(await read()).toBeUndefined();
});

it('offline, back to cart refuses', async () => {
  await till.push(input);
  const original = await read();
  expect(await till.backToCart({ saleId, online: false })).toEqual({ kind: 'refused', reason: 'offline' });
  expect(await read()).toStrictEqual(original);
  expect(port).toHaveBeenCalledTimes(1);
  expect(cancel).not.toHaveBeenCalled();
});

it.each(['pushed', 'cancelling', 'back to pushed', 'voiding'])('a link cleared elsewhere is never written back', async step => {
  if (step !== 'pushed') await till.push(input);
  const links = {
    ...deps.links,
    async get(id: string) {
      const link = await deps.links.get(id);
      if (link?.state === (step === 'back to pushed' ? 'cancelling' : step === 'pushed' ? 'pushing' : 'pushed')) {
        await deps.linkWriter.clear(id, link.recordId);
      }
      return link;
    },
  };
  const racing = createOrderPayPush({ ...deps, links });
  const failed = { kind: 'refused', reason: 'journal_failed' };
  if (step === 'pushed') {
    port.mockImplementationOnce(async () => { await links.get(saleId); return pushed; });
    expect(await racing.push(input)).toEqual(failed);
  } else if (step === 'voiding') {
    await expect(racing.voidSale(saleId)).resolves.toBeUndefined();
  } else {
    cancel.mockImplementationOnce(async () => { await links.get(saleId); return changed; });
    expect(await racing.backToCart(back)).toEqual(failed);
    expect(cancel).toHaveBeenCalledTimes(step === 'cancelling' ? 0 : 1);
  }
  expect(await read()).toBeUndefined();
});

it('a void works offline and the store order follows', async () => {
  for (const id of ['a', 'b', 'c']) {
    port.mockResolvedValueOnce({ ...pushed, storeOrderId: id });
    await till.push({ ...input, sale: { ...sale, id } });
  }
  const original = await deps.links.get('a');
  const untouched = await deps.links.get('c');
  time = later;
  await till.voidSale('a');
  await till.voidSale('b');
  const first = await deps.links.get('a');
  const second = await deps.links.get('b');
  expect(first).toStrictEqual({ ...original, state: 'voiding', cancelAttemptId: expect.any(String) });
  expect(second).toMatchObject({ state: 'voiding', at: start, cancelAttemptId: expect.any(String) });
  expect(await till.followVoids(false)).toEqual([]);
  expect(cancel).not.toHaveBeenCalled();
  expect(port).toHaveBeenCalledTimes(3);
  cancel.mockResolvedValueOnce(done).mockResolvedValueOnce(changed);
  expect(await till.followVoids(true)).toStrictEqual([
    { saleId: 'a', outcome: { kind: 'cleared' } },
    { saleId: 'b', outcome: { kind: 'refused', reason: 'store_order_changed', message: 'processing' } },
  ]);
  expect(cancel.mock.calls.map(([, request]) => request)).toStrictEqual([
    { storeOrderId: 'a', clientOrderId: first!.recordId, attemptId: first!.cancelAttemptId },
    { storeOrderId: 'b', clientOrderId: second!.recordId, attemptId: second!.cancelAttemptId },
  ]);
  expect(await deps.links.get('a')).toBeUndefined();
  expect(await deps.links.get('b')).toStrictEqual(second);
  expect(await deps.links.get('c')).toStrictEqual(untouched);
  expect(port).toHaveBeenCalledTimes(3);
});

it('a void does not take a landing push as absent', async () => {
  port.mockRejectedValueOnce({ code: 'network' }).mockResolvedValueOnce({ kind: 'absent' });
  await till.push(input);
  time = '2026-12-21T10:00:20.000Z';
  await till.voidSale(saleId);
  const link = (await read())!;
  expect(link).toMatchObject({ state: 'voiding', at: start });
  expect(await till.followVoids(true)).toEqual([{ saleId, outcome: { kind: 'refused', reason: 'push_unanswered' } }]);
  expect(port.mock.calls[1][1]).toStrictEqual({ recordId: link.recordId, pushId: link.pushId, adoptOnly: true });
  expect(cancel).not.toHaveBeenCalled();
  expect(await read()).toStrictEqual(link);
});

it('a sale being taken off the store is not pushed again', async () => {
  await till.push(input);
  cancel.mockResolvedValueOnce(retry);
  await till.backToCart(back);
  const closing = { kind: 'refused', reason: 'closing' };
  expect((await read())?.state).toBe('cancelling');
  expect(await till.push(input)).toEqual(closing);
  await till.voidSale(saleId);
  const voiding = await read();
  expect(voiding?.state).toBe('voiding');
  expect(await till.push(input)).toEqual(closing);
  expect(await till.backToCart(back)).toEqual(closing);
  expect(await read()).toStrictEqual(voiding);
  expect(port).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('a signed-out till is told so and keeps its link', async () => {
  const signedOut = { kind: 'refused', reason: 'unauthorized' };
  port.mockRejectedValueOnce(new ConnectorUnauthorizedError('HTTP 401', 401));
  expect(await till.push(input)).toEqual(signedOut);
  expect((await read())?.state).toBe('pushing');
  await till.push(input);
  cancel.mockRejectedValueOnce(new ConnectorUnauthorizedError('HTTP 401', 401));
  expect(await till.backToCart(back)).toEqual(signedOut);
  expect((await read())?.state).toBe('cancelling');
});

it('the cart is locked while the sale is on the store', () => {
  for (const state of ['pushing', 'pushed', 'cancelling', 'voiding'] as const) {
    expect(orderPayCartLocked({ ...pushedLink, state })).toBe(true);
  }
  expect(orderPayCartLocked(undefined)).toBe(false);
});

const pageSentence = "The store's payment page was opened for this sale. Go back to the cart to take payment at the till.";
const closingSentence = 'This sale is being taken off the store. Try again in a moment.';
const totalSentence = "The store order's total is not this sale's total. Go back to the cart to change the sale.";
const changedSentence = 'The store order for this sale was paid or changed at the store. No payment was taken here.';
const unreadSentence = 'The store order for this sale could not be checked. No payment was taken here. Try again.';

it.each(['pending', 'pos-open'])('a tender on a pushed, never-opened sale leaves one order on the store', async status => {
  const builder = cart();
  const order = builder.getSnapshot();
  const orders = new Map<string, number>();
  port.mockImplementation(async (_, { recordId, envelope, adoptOnly }) => {
    if (adoptOnly) return orders.has(recordId) ? { ...pushed, status, adopted: true } : { kind: 'absent' } as const;
    orders.set(envelope!.payload.clientOrderId, envelope!.payload.payments.length);
    return pushed;
  });
  expect((await till.push({ sale: order, online: true })).kind).toBe('pushed');
  const link = (await deps.links.get(order.id))!;
  const { pushId, recordId } = link;
  expect(orders).toEqual(new Map([[recordId, 0]]));
  port.mockClear();
  expect(await till.checkTender({ sale: order, online: true })).toEqual({ kind: 'clear' });
  expect(port.mock.calls).toStrictEqual([[deps.context, { pushId, recordId, adoptOnly: true }]]);
  expect(await deps.links.get(order.id)).toStrictEqual(link);
  builder.addPayment({ method: 'cash', amountMinor: order.totalMinor });
  const finalized = finalizeOrder(builder.getSnapshot(), { recordId });
  const { payload } = toOrderCreateEnvelope(finalized, deps.deviceId);
  orders.set(payload.clientOrderId, payload.payments.length);
  expect(orders).toEqual(new Map([[recordId, 1]]));
});

it('a tender is refused when the store order was paid meanwhile', async () => {
  await till.push(input);
  const link = await read();
  port.mockResolvedValueOnce({ kind: 'refused', code: 'store_order_changed', message: 'Already paid' });
  const takeTender = vi.fn();
  const check = await till.checkTender(input);
  if (check.kind === 'clear') takeTender();
  expect(check).toEqual({ kind: 'refused', message: changedSentence });
  expect(takeTender).not.toHaveBeenCalled();
  expect(await read()).toStrictEqual(link);
});

it.each([
  { ...pushed, status: 'cancelled' },
  { ...pushed, status: 'failed' },
  { ...pushed, storeOrderId: '204' },
  { kind: 'absent' } as const,
])('a tender needs the store order still waiting', async answer => {
  await till.push(input);
  port.mockResolvedValueOnce(answer);
  expect(await till.checkTender(input)).toEqual({ kind: 'refused', message: changedSentence });
});

it.each([{ totalMinor: 1201 }, { currency: 'USD' }])("a tender needs the store's own total to match", async difference => {
  await till.push(input);
  port.mockResolvedValueOnce({ ...pushed, ...difference });
  expect(await till.checkTender(input)).toEqual({ kind: 'refused', message: totalSentence });
});

it.each([
  { answer: retry },
  { answer: stockRefusal },
  { error: { code: 'network' } },
  { error: new ConnectorUnauthorizedError('HTTP 401', 401) },
])('a tender waits when the store cannot be read', async ({ answer, error }) => {
  await till.push(input);
  if (answer) port.mockResolvedValueOnce(answer);
  else port.mockRejectedValueOnce(error);
  expect(await till.checkTender(input)).toEqual({ kind: 'refused', message: unreadSentence });
});

it.each<[OrderPayLink, boolean, OrderPayJournalEntry | undefined, string]>([
  [pushedLink, false, undefined, 'This sale is on the store as an order. Take payment when the till is back online, or park or void the sale.'],
  [{ ...pushedLink, state: 'pushing' }, true, undefined, 'The store has not answered for this sale yet. Try again.'],
  [{ ...pushedLink, state: 'cancelling' }, true, undefined, closingSentence],
  [{ ...pushedLink, state: 'voiding' }, true, undefined, closingSentence],
  [{ ...pushedLink, totalMinor: 1201 }, true, undefined, totalSentence],
  [pushedLink, true, entry, pageSentence],
])("a tender keeps the till's own refusals", async (link, online, attempt, message) => {
  await deps.linkWriter.put(saleId, { ...link, state: 'pushing' });
  await deps.linkWriter.put(saleId, link);
  if (attempt) await deps.journal.put(attempt);
  expect(await till.checkTender({ sale, online })).toEqual({ kind: 'refused', message });
  expect(port).not.toHaveBeenCalled();
});

it('a tender waits when no outbox carries the route', async () => {
  const register = createOrderPayPush({ ...deps, outboxRoute: { attached: () => false } });
  await deps.linkWriter.put(saleId, { ...pushedLink, state: 'pushing' });
  await deps.linkWriter.put(saleId, pushedLink);
  expect(await register.checkTender(input)).toEqual({ kind: 'refused', message: unreadSentence });
  await deps.linkWriter.clear(saleId, pushedLink.recordId);
  expect(await register.checkTender(input)).toEqual({ kind: 'clear' });
  expect(port).not.toHaveBeenCalled();
});

it('a sale never pushed needs no store read', async () => {
  expect(await till.checkTender({ sale, online: false })).toEqual({ kind: 'clear' });
  expect(port).not.toHaveBeenCalled();
});

it.each(['links', 'journal', 'push'])('a tender waits when the till cannot read its own record', async failure => {
  await till.push(input);
  port.mockClear();
  if (failure === 'links') vi.spyOn(deps.links, 'get').mockRejectedValueOnce(new Error('disk'));
  if (failure === 'journal') vi.spyOn(deps.journal, 'get').mockRejectedValueOnce(new Error('disk'));
  const register = failure === 'push' ? createOrderPayPush({ ...deps, orderPay: {} }) : till;
  expect(await register.checkTender(input)).toEqual({ kind: 'refused', message: unreadSentence });
  expect(port).not.toHaveBeenCalled();
});

it('a tender check waits for Back to cart', async () => {
  await till.push(input);
  port.mockClear();
  let checking!: ReturnType<OrderPayPush['checkTender']>;
  cancel.mockImplementationOnce(async () => {
    checking = till.checkTender(input);
    return done;
  });
  expect(await till.backToCart(back)).toEqual({ kind: 'cleared' });
  expect(await checking).toEqual({ kind: 'clear' });
  expect(await read()).toBeUndefined();
  expect(port).not.toHaveBeenCalled();
});

it.each<[string, OrderPayLink | undefined, OrderPayJournalEntry | undefined, boolean, string | undefined]>([
  ['no link', undefined, entry, false, undefined],
  ['offline', { ...pushedLink, state: 'pushing' }, entry, false,
    'This sale is on the store as an order. Take payment when the till is back online, or park or void the sale.'],
  ['pushing', { ...pushedLink, state: 'pushing', totalMinor: undefined }, entry, true,
    'The store has not answered for this sale yet. Try again.'],
  ['cancelling', { ...pushedLink, state: 'cancelling' }, entry, true, closingSentence],
  ['voiding', { ...pushedLink, state: 'voiding' }, entry, true, closingSentence],
  ['total differs', { ...pushedLink, totalMinor: 1201 }, entry, true, totalSentence],
  ['currency differs', { ...pushedLink, currency: 'USD' }, entry, true, totalSentence],
  ['open', pushedLink, { ...entry, state: 'open' }, true, pageSentence],
  ['check order', pushedLink, { ...entry, state: 'check_order' }, true, pageSentence],
  ['paid', pushedLink, { ...entry, state: 'paid' }, true, pageSentence],
  ['not paid', pushedLink, entry, true, pageSentence],
  ['released', pushedLink, { ...entry, state: 'released' }, true, pageSentence],
  ['another order', pushedLink, { ...entry, storeOrderId: '204' }, true, undefined],
  ['no attempt', pushedLink, undefined, true, undefined],
])('till tender refuses with a plain sentence: %s', (_case, link, attempt, online, answer) => {
  expect(orderPayTenderRefusal({ link, entry: attempt, online, sale })).toBe(answer);
});

it.each([false, true])('a late page payment cannot land on top of a till tender', async inFlight => {
  const store = {
    status: '',
    async push() {
      this.status = 'pending';
      return pushed;
    },
    pay() {
      if (this.status !== 'pending') return false;
      this.status = 'paid';
      return true;
    },
    async cancel() {
      if (inFlight) return retry;
      this.status = 'cancelled';
      return done;
    },
  };
  const register = createOrderPayPush({ ...deps, orderPay: store, settle: store });
  const tender = async () => orderPayTenderRefusal({ ...input, link: await read(), entry: await deps.journal.get(saleId) });
  expect((await register.push(input)).kind).toBe('pushed');
  expect(store.status).toBe('pending');
  await deps.journal.put({ ...entry, state: 'released' });
  expect(await tender()).toBe(pageSentence);
  const outcome = await register.backToCart(back);
  if (inFlight) {
    expect(outcome).toEqual({ kind: 'refused', reason: 'retry' });
    expect(await tender()).toBe(closingSentence);
    expect(store.pay()).toBe(true);
  } else {
    expect(outcome).toEqual({ kind: 'cleared' });
    expect(store.pay()).toBe(false);
    expect(await tender()).toBeUndefined();
  }
});

it('only the push module builds the push form', () => {
  const root = fileURLToPath(new URL('../../../../', import.meta.url));
  const matches: string[] = [];
  for (const pkg of readdirSync(join(root, 'packages'))) {
    const src = join('packages', pkg, 'src');
    if (!existsSync(join(root, src))) continue;
    for (const file of readdirSync(join(root, src), { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file) || file.includes('.test.') || file.includes('test-helper')) continue;
      if (readFileSync(join(root, src, file), 'utf8').includes('forPush')) matches.push(join(src, file));
    }
  }
  expect(matches.sort()).toEqual(['packages/pos/src/order-pay/order-pay-push.ts', 'packages/pos/src/pos-order/finalize.ts']);
});

it.each(['pushed', 'refused', 'lost'])('the push form never leaves the module', async answer => {
  if (answer === 'lost') port.mockRejectedValueOnce({ code: 'network' });
  if (answer === 'refused') port.mockResolvedValueOnce({ kind: 'refused', code: 'denied', message: 'No' });
  const outcome = await till.push(input);
  const link = await read();
  expect(outcome.kind).toBe(answer === 'pushed' ? 'pushed' : 'refused');
  expect(link?.state).toBe(answer === 'pushed' ? 'pushed' : 'pushing');
  expect(JSON.stringify({ outcome, link })).not.toMatch(/"(lines|payments)":/);
});

it.each<[string, 'customer' | 'sale', boolean, number, unknown]>([
  ["the customer's own ids (C1)", 'customer', true, 11, undefined],
  ['ids removed on the sale (C3)', 'sale', false, 12, []],
  ["the sale's own list (C4)", 'sale', true, 12, [{ type: 'eu_vat', value: 'DE123' }]],
])('C7 pushes %s as the outbox would', async (_name, taxIdSource, withIds, version, taxIds) => {
  const builder = cart();
  builder.setCustomer({ id: '42', name: 'Ann', ...(withIds ? { taxIds: [{ type: 'eu_vat', value: 'DE123' }] } : {}), taxIdSource });
  await till.push({ sale: builder.getSnapshot(), online: true, finalize: { capabilities: { orderCreate: 12, customerTaxIdsCopied: true } } });
  const { envelope } = port.mock.calls[0][1];
  const { taxIds: sent } = envelope!.payload.customer!;
  expect(sent).toStrictEqual(taxIds);
  expect(envelope!.version >= 12).toBe(version >= 12);
});
