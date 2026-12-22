import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type SyncContext } from '@tallyui/core';
import { wooSettleRefusedOrder } from './settle';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const attemptId = '019abcde-0000-7000-8000-000000000001';
const readId = '019abcde-0000-8000-8000-000000000001';
const clientOrderId = '2d836506-85ef-40f6-a5cb-252cef011079';
const rev = (n: number) => `sha256:${String(n).repeat(64)}`;
type Row = Record<string, unknown>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
// The B1-03 read (pending, no payment yet), trimmed to the fields the check reads.
const order = (over: Row = {}, meta: unknown[] = []): Row => ({
  id: 16, status: 'pending', currency: 'USD', total: '10.000000', date_paid: null, date_paid_gmt: null, number: '16',
  meta_data: [{ id: 34, key: '_pos_user', value: '2' }, { id: 33, key: '_woocommerce_pos_uuid', value: clientOrderId }, ...meta], ...over,
});
const ledger = (payments: unknown, schema: unknown = 1) => ({ id: 45, key: '_wcpos_payments', value: { schema, payments } });
const payment = (status: string, over: Row = {}): Row => ({ id: '91078e8d-57c2-4d7f-91d9-84f2dd94c920', method_id: 'pos_cash', amount: '5.00', currency: 'USD', status, ...over });
const conflict = (current: unknown, currentRevision: unknown = rev(1)) =>
  json(409, { code: 'woo_rxdb_sync_conflict', message: 'baseRevision is stale.', current, currentRevision });
// The A1-03 answer: 200 { document, currentRevision }.
const cancelled = () => json(200, { document: order({ status: 'cancelled' }), currentRevision: rev(9) });
// The F1-04 answer for a trashed, deleted or unknown uuid.
const notFound = () => json(404, { code: 'woo_rxdb_sync_record_not_found', message: 'No record for recordId.', data: { status: 404 } });

function store(replies: Array<Response | Error>, storeOrderId = '16') {
  const calls: Array<{ url: string; method?: string; body: ReturnType<typeof JSON.parse> }> = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = replies.shift();
    if (!reply || reply instanceof Error) throw reply ?? new Error('no reply queued');
    return reply;
  });
  const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: { Authorization: 'Bearer t' }, fetch };
  return { calls, cancel: () => wooSettleRefusedOrder.cancel!(context, { storeOrderId, clientOrderId, attemptId }),
    reverse: (legs: { paymentId: string; commandId: string; amountMinor: number }[]) => wooSettleRefusedOrder.reverse!(context, { storeOrderId, clientOrderId, attemptId, legs }) };
}
const push = (mutationId: string, baseRevision: string, payload: Row) => ({ url: `${baseUrl}/push/orders`, method: 'POST',
  body: { mutationId, operation: 'update', collection: 'orders', recordId: clientOrderId, baseRevision, payload } });

describe('wooSettleRefusedOrder.reverse', () => {
  const cash = { paymentId: '019abcde-0000-7000-8000-0000000000aa', commandId: '019abcde-0000-7000-8000-0000000000a1', amountMinor: 1000 };
  const card = { paymentId: '019abcde-0000-7000-8000-0000000000bb', commandId: '019abcde-0000-7000-8000-0000000000b2', amountMinor: 500 };
  const cashRow = payment('captured', { id: cash.paymentId, amount: '10.00' });
  const cardRow = payment('captured', { id: card.paymentId, method_id: 'pos_card' });
  const read = (rows: Row[] = [cashRow], over: Row = {}, revision = rev(1)) => conflict(order({ status: 'pos-partial', ...over }, [ledger(rows)]), revision);
  const open = (...rows: Row[]) => read([cashRow, ...rows].map((row) => ({ ...row, status: 'voided' })), { status: 'pos-open' }, rev(4));
  const ok = (revision = rev(2)) => json(200, { revision });
  const done = { kind: 'done', status: 'cancelled' };
  const readPush = push(readId, 'none', {}), cancelPush = push(attemptId, rev(4), { status: 'cancelled' });
  const voidPost = (leg: typeof cash, revision: string) => ({ url: `${baseUrl}/orders/16/payments/${leg.paymentId}/void`, method: 'POST',
    body: { command_id: leg.commandId, revision, reason: 'given back at the till' } });

  it('row 1: void cash then cancel with the fresh read revision', async () => {
    const shop = store([read(), ok(), open(), cancelled()]);
    expect(await shop.reverse([cash])).toEqual({ outcome: done, voided: [cash.paymentId] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), readPush, cancelPush]);
  });
  it('row 2: void both legs in request order with chained revisions', async () => {
    const shop = store([read([cardRow, cashRow]), ok(), ok(rev(3)), open(cardRow), cancelled()]);
    expect(await shop.reverse([cash, card])).toEqual({ outcome: done, voided: [cash.paymentId, card.paymentId] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), voidPost(card, rev(2)), readPush, cancelPush]);
  });
  it('row 3: a refused second void reads back without cancelling', async () => {
    const shop = store([read([cashRow, cardRow]), ok(), json(409, { code: 'wcpos_invalid_transition' }), read([{ ...cashRow, status: 'voided' }, cardRow])]);
    expect(await shop.reverse([cash, card])).toMatchObject({ outcome: { kind: 'refused', code: 'wcpos_invalid_transition' }, voided: [cash.paymentId] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), voidPost(card, rev(2)), readPush]);
  });
  it('row 4: repeat a lost cancel read without another void', async () => {
    const shop = store([read(), ok(), new Error('offline'), open(), open(), cancelled()]);
    expect(await shop.reverse([cash])).toEqual({ outcome: { kind: 'retry', reason: 'network' }, voided: [] });
    expect(await shop.reverse([cash])).toEqual({ outcome: done, voided: [cash.paymentId] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), readPush, readPush, readPush, cancelPush]);
  });
  it('row 5: a completed order is not touched', async () => {
    const shop = store([read([cashRow], { status: 'completed', date_paid: '2026-11-25' })]);
    expect(await shop.reverse([cash])).toEqual({ outcome: { kind: 'changed', status: 'completed', capturedMinor: 1000 }, voided: [] });
    expect(shop.calls).toEqual([readPush]);
  });
  it('row 6: resend a stale void once with its command id', async () => {
    const stale = () => json(409, { code: 'wcpos_revision_stale', data: { currentRevision: rev(3) } });
    for (const twice of [false, true]) {
      const shop = store([read(), stale(), ...(twice ? [stale(), read()] : [ok(), open(), cancelled()])]);
      expect(await shop.reverse([cash])).toEqual(twice ? { outcome: { kind: 'retry', reason: 'conflict' }, voided: [] } : { outcome: done, voided: [cash.paymentId] });
      expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), voidPost(cash, rev(3)), readPush, ...(twice ? [] : [cancelPush])]);
    }
  });
  it('row 7: refuse to void provider money under either id', async () => {
    for (const rows of [[{ ...cashRow, method_id: 'stripe' }], [cashRow, { ...cardRow, method_id: 'stripe' }]]) {
      const shop = store([read(rows)]);
      expect(await shop.reverse([cash])).toMatchObject({ outcome: { kind: 'changed' }, voided: [] });
      expect(shop.calls).toEqual([readPush]);
    }
  });
  it('row 8: a new capture before cancel stops the run', async () => {
    const shop = store([read(), ok(), read([{ ...cashRow, status: 'voided' }, cardRow])]);
    expect(await shop.reverse([cash])).toEqual({ outcome: { kind: 'changed', status: 'pos-partial', capturedMinor: 500 }, voided: [cash.paymentId] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), readPush]);
  });
  it('row 9: a resolver 404 is gone', async () => {
    const shop = store([notFound()]);
    expect(await shop.reverse([cash])).toEqual({ outcome: { kind: 'gone' }, voided: [] });
    expect(shop.calls).toEqual([readPush]);
  });
  it('row 10: missing, failed or ambiguous rows and other authorizations stop the run', async () => {
    for (const rows of [[], [{ ...cashRow, status: 'failed' }], [cashRow, cashRow], [cashRow, { ...cardRow, status: 'authorized' }]]) {
      const shop = store([read(rows)]);
      expect(await shop.reverse([cash])).toMatchObject({ outcome: { kind: 'changed' }, voided: [] });
      expect(shop.calls).toEqual([readPush]);
    }
  });
  it('row 11: cancelled replay requires all legs voided', async () => {
    for (const status of ['captured', 'voided']) {
      const shop = store([read([{ ...cashRow, status }], { status: 'cancelled' })]);
      expect(await shop.reverse([cash])).toEqual(status === 'voided' ? { outcome: done, voided: [cash.paymentId] }
        : { outcome: { kind: 'changed', status: 'cancelled', capturedMinor: 1000 }, voided: [] });
      expect(shop.calls).toEqual([readPush]);
    }
  });
  it('row 12: unauthorized void throws', async () => {
    const shop = store([read(), json(401, {})]);
    await expect(shop.reverse([cash])).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1))]);
  });
  it('Pay sign-in W4 a 403 rest_forbidden on a void is still refused', async () => {
    const shop = store([read(), json(403, { code: 'rest_forbidden' }), read()]);
    expect(await shop.reverse([cash])).toStrictEqual({
      outcome: { kind: 'refused', code: 'rest_forbidden', message: 'rest_forbidden' }, voided: [],
    });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), readPush]);
  });
  it('row 13: retry a locked or unavailable second void without repeating the first', async () => {
    for (const unavailable of [json(503, {}), json(409, { code: 'wcpos_payment_locked' })]) {
      const partial = () => read([{ ...cashRow, status: 'voided' }, cardRow]);
      const shop = store([read([cashRow, cardRow]), ok(), unavailable, partial(), partial(), ok(), open(cardRow), cancelled()]);
      expect(await shop.reverse([cash, card])).toMatchObject({ outcome: { kind: 'retry' }, voided: [cash.paymentId] });
      expect(await shop.reverse([cash, card])).toEqual({ outcome: done, voided: [cash.paymentId, card.paymentId] });
      expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), voidPost(card, rev(2)), readPush, readPush, voidPost(card, rev(1)), readPush, cancelPush]);
    }
  });
  it.each([
    [{ ...cashRow, amount: '9.00' }, 'pos-partial', 900],
    [{ ...cashRow, status: 'voided', amount: '9.00' }, 'cancelled', 0],
    [{ ...cashRow, status: 'voided', currency: 'EUR' }, 'cancelled', 0],
  ] as const)('row 14: a store row whose amount or currency differs from the till leg is not voided', async (row, status, capturedMinor) => {
    const shop = store([read([row], { status })]);
    expect(await shop.reverse([cash])).toEqual({ outcome: { kind: 'changed', status, capturedMinor }, voided: [] });
    expect(shop.calls).toEqual([readPush]);
  });
  it('row 15: a void 2xx without a revision is retried and sends no cancel', async () => {
    const shop = store([read(), json(200, {}), read()]);
    expect(await shop.reverse([cash])).toMatchObject({ outcome: { kind: 'retry' }, voided: [] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), readPush]);
  });
  it('a 2xx void is not confirmed when the read back still shows the row captured', async () => {
    const shop = store([read(), ok(), read()]);
    expect(await shop.reverse([cash])).toEqual({ outcome: { kind: 'changed', status: 'pos-partial', capturedMinor: 1000 }, voided: [] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), readPush]);
  });
  it('a void stopped mid-way confirms only what the read back shows voided', async () => {
    const shop = store([read([cashRow, cardRow]), ok(), json(503, {}), read([{ ...cashRow, status: 'voided' }, cardRow])]);
    expect(await shop.reverse([cash, card])).toEqual({ outcome: { kind: 'retry', reason: 'status_503' }, voided: [cash.paymentId] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), voidPost(card, rev(2)), readPush]);
  });
  it('V1: a lost void answer confirms both voids on read-back without cancelling', async () => {
    const shop = store([read([cashRow, cardRow]), ok(), json(503, {}), open(cardRow)]);
    expect(await shop.reverse([cash, card])).toEqual({ outcome: { kind: 'retry', reason: 'status_503' }, voided: [cash.paymentId, card.paymentId] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), voidPost(card, rev(2)), readPush]);
  });
  it('a read back that fails confirms nothing', async () => {
    const shop = store([read(), ok(), new Error('offline')]);
    expect(await shop.reverse([cash])).toEqual({ outcome: { kind: 'retry', reason: 'network' }, voided: [] });
    expect(shop.calls).toEqual([readPush, voidPost(cash, rev(1)), readPush]);
  });
});

describe('wooSettleRefusedOrder.cancel', () => {
  it('waits for a sent gateway attempt and cancels once the attempt is cancelled', async () => {
    const sent = { key: '_wcpos_gateway_attempts', value: { attempts: { [attemptId]: { fate: 'sent' } } } };
    const stopped = { key: '_wcpos_gateway_attempts', value: { attempts: { [attemptId]: { fate: 'cancelled' } } } };
    const { calls, cancel } = store([conflict(order({}, [sent])), conflict(order({}, [stopped])), cancelled()]);
    expect(await cancel()).toStrictEqual({ kind: 'retry', reason: 'payment_in_motion' });
    expect(calls).toStrictEqual([push(readId, 'none', {})]);
    expect(await cancel()).toStrictEqual({ kind: 'done', status: 'cancelled' });
    expect(calls).toStrictEqual([push(readId, 'none', {}), push(readId, 'none', {}), push(attemptId, rev(1), { status: 'cancelled' })]);
  });

  it('refuses without cancelling when the gateway attempts cannot be read', async () => {
    const bogus = { key: '_wcpos_gateway_attempts', value: { attempts: { [attemptId]: { fate: 'bogus' } } } };
    const { calls, cancel } = store([conflict(order({}, [bogus]))]);
    expect(await cancel()).toMatchObject({ kind: 'refused', code: 'ledger_unreadable' });
    expect(calls).toStrictEqual([push(readId, 'none', {})]);
  });

  it('retries without cancelling when the timeout cuts off the 409 read body', async () => {
    vi.useFakeTimers();
    try {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const { calls, cancel } = store([new Response(readable, { status: 409 })]);
      const result = cancel();
      await vi.runAllTimersAsync();
      await writable.abort();
      expect(await result).toStrictEqual({ kind: 'retry', reason: 'timeout' });
      expect(calls).toStrictEqual([push(readId, 'none', {})]);
    } finally { vi.useRealTimers(); }
  });

  it('1: reads with an empty payload, then cancels a pending unpaid order with the revision the read returned', async () => {
    const { calls, cancel } = store([conflict(order()), cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'done', status: 'cancelled' });
    expect(calls).toStrictEqual([push(readId, 'none', {}), push(attemptId, rev(1), { status: 'cancelled' })]);
    expect(Object.keys(calls[0].body.payload)).toStrictEqual([]);
  });

  it('2: cancels a pos-open unpaid order', async () => {
    const { calls, cancel } = store([conflict(order({ status: 'pos-open' })), cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'done', status: 'cancelled' });
    expect(calls).toHaveLength(2);
  });

  it('2b: cancels a failed unpaid order (a card declined on the pay page)', async () => {
    const current = order({ status: 'failed' }, [ledger([payment('failed')])]);
    const { calls, cancel } = store([conflict(current, rev(3)), cancelled()]);
    expect(await cancel()).toStrictEqual({ kind: 'done', status: 'cancelled' });
    expect(calls).toStrictEqual([push(readId, 'none', {}), push(attemptId, rev(3), { status: 'cancelled' })]);
  });

  it.each([
    order({ status: 'failed' }, [ledger([payment('captured')])]),
    order({ status: 'failed' }, [ledger([payment('authorized')])]),
    order({ status: 'failed', date_paid: '2026-11-25T21:29:25' }),
  ])('2c: a failed order that holds money is changed', async (current) => {
    const { calls, cancel } = store([conflict(current)]);
    expect(await cancel()).toMatchObject({ kind: 'changed', status: 'failed' });
    expect(calls).toHaveLength(1);
  });

  it('2d: a failed order with a payment attempt in motion is not cancelled', async () => {
    const sent = { key: '_wcpos_gateway_attempts', value: { attempts: { [attemptId]: { fate: 'sent' } } } };
    const { calls, cancel } = store([conflict(order({ status: 'failed' }, [sent]))]);
    expect(await cancel()).toStrictEqual({ kind: 'retry', reason: 'payment_in_motion' });
    expect(calls).toStrictEqual([push(readId, 'none', {})]);
  });

  it('3: cancels when the ledger holds only failed and voided rows', async () => {
    const { calls, cancel } = store([conflict(order({}, [ledger([payment('failed'), payment('voided')])])), cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'done', status: 'cancelled' });
    expect(calls).toHaveLength(2);
  });

  it('4: a pos-partial order with 5.00 captured (C-04) is changed, nothing cancelled', async () => {
    const current = order({ id: 17, status: 'pos-partial', payment_method: 'pos_cash', number: '17' }, [ledger([payment('captured')])]);
    const { calls, cancel } = store([conflict(current)], '17');
    await expect(cancel()).resolves.toStrictEqual({ kind: 'changed', status: 'pos-partial', capturedMinor: 500 });
    expect(calls).toHaveLength(1);
  });

  it('5: a pending order with a captured row is changed', async () => {
    const { calls, cancel } = store([conflict(order({}, [ledger([payment('captured')])]))]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'changed', status: 'pending', capturedMinor: 500 });
    expect(calls).toHaveLength(1);
  });

  it.each(['authorized', 'pending', 'refunded'])('6: a pending order with a %s row holds money and is changed', async (status) => {
    const { calls, cancel } = store([conflict(order({}, [ledger([payment(status)])]))]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'changed', status: 'pending', capturedMinor: 0 });
    expect(calls).toHaveLength(1);
  });

  it.each([{ date_paid: '2026-11-25T21:29:25' }, { date_paid_gmt: '2026-11-25T21:29:25' }])('7: a pending order paid by date (%o) is changed', async (dates) => {
    const { calls, cancel } = store([conflict(order(dates))]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'changed', status: 'pending', capturedMinor: 0 });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['schema 2', ledger([], 2)],
    ['a string value', { id: 45, key: '_wcpos_payments', value: 'x' }],
    ['a row without a status', ledger([{ amount: '5.00' }])],
    ['a captured row with amount x', ledger([payment('captured', { amount: 'x' })])],
    ['a captured row in EUR on a USD order', ledger([payment('captured', { currency: 'EUR' })])],
  ])('8: a ledger with %s is refused as unreadable', async (_name, meta) => {
    const { calls, cancel } = store([conflict(order({}, [meta]))]);
    await expect(cancel()).resolves.toMatchObject({ kind: 'refused', code: 'ledger_unreadable' });
    expect(calls).toHaveLength(1);
  });

  it('9: a read whose order id differs is refused', async () => {
    const { calls, cancel } = store([conflict(order({ id: 99 }))]);
    await expect(cancel()).resolves.toMatchObject({ kind: 'refused', code: 'order_mismatch' });
    expect(calls).toHaveLength(1);
  });

  it('10: an order already cancelled with no money (A1-07) is done with no cancel sent', async () => {
    const { calls, cancel } = store([conflict(order({ status: 'cancelled' }))]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'done', status: 'cancelled' });
    expect(calls).toHaveLength(1);
  });

  it('11: an order cancelled with a captured row is changed', async () => {
    const { calls, cancel } = store([conflict(order({ status: 'cancelled' }, [ledger([payment('captured')])]))]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'changed', status: 'cancelled', capturedMinor: 500 });
    expect(calls).toHaveLength(1);
  });

  it('12: a cancel conflict still pending is sent once more with the new revision and the same mutationId', async () => {
    const { calls, cancel } = store([conflict(order()), conflict(order(), rev(2)), cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'done', status: 'cancelled' });
    expect(calls).toStrictEqual([push(readId, 'none', {}), push(attemptId, rev(1), { status: 'cancelled' }), push(attemptId, rev(2), { status: 'cancelled' })]);
  });

  it('13: a cancel conflict that shows a captured row is changed', async () => {
    const { calls, cancel } = store([conflict(order()), conflict(order({ status: 'pos-partial' }, [ledger([payment('captured')])]), rev(2))]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'changed', status: 'pos-partial', capturedMinor: 500 });
    expect(calls).toHaveLength(2);
  });

  it('14: two cancel conflicts, still pending, give retry conflict after three pushes', async () => {
    const { calls, cancel } = store([conflict(order()), conflict(order(), rev(2)), conflict(order(), rev(3)), cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'retry', reason: 'conflict' });
    expect(calls).toHaveLength(3);
  });

  it('15: record_not_found on the read or on the cancel is gone', async () => {
    const read = store([notFound()]);
    await expect(read.cancel()).resolves.toStrictEqual({ kind: 'gone' });
    expect(read.calls).toHaveLength(1);
    const cancelPush = store([conflict(order()), notFound()]);
    await expect(cancelPush.cancel()).resolves.toStrictEqual({ kind: 'gone' });
    expect(cancelPush.calls).toHaveLength(2);
  });

  it('16: any other 404 says nothing about the order and is retry', async () => {
    const { calls, cancel } = store([json(404, { code: 'rest_no_route', message: 'No route' })]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'retry', reason: 'rest_no_route' });
    expect(calls).toHaveLength(1);
  });

  const transient: Array<[string, () => Response | Error, string]> = [
    ['a network error', () => new TypeError('Failed to fetch'), 'network'],
    ['500', () => json(500, { message: 'boom' }), 'status_500'],
    ['503', () => new Response('<html>', { status: 503 }), 'status_503'],
    ['429', () => json(429, { code: 'rate_limited' }), 'rate_limited'],
    ['409 record_locked', () => json(409, { code: 'woo_rxdb_sync_record_locked' }), 'woo_rxdb_sync_record_locked'],
  ];
  it.each(transient)('17: %s on the read or on the cancel is retry', async (_name, reply, reason) => {
    const read = store([reply()]);
    await expect(read.cancel()).resolves.toStrictEqual({ kind: 'retry', reason });
    expect(read.calls).toHaveLength(1);
    const cancelPush = store([conflict(order()), reply()]);
    await expect(cancelPush.cancel()).resolves.toStrictEqual({ kind: 'retry', reason });
    expect(cancelPush.calls).toHaveLength(2);
  });

  it('18: 401 on the read or on the cancel rejects with ConnectorUnauthorizedError', async () => {
    const read = store([json(401, { code: 'wcpos_token_invalid' })]);
    const error = await read.cancel().catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
    expect(error).toMatchObject({ status: 401 });
    expect(read.calls).toHaveLength(1);
    const cancelPush = store([conflict(order()), json(401, {})]);
    await expect(cancelPush.cancel()).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    expect(cancelPush.calls).toHaveLength(2);
  });

  it('Pay sign-in W4 a 403 rest_forbidden on a cancel is still refused', async () => {
    const cancelPush = store([conflict(order()), json(403, { code: 'rest_forbidden' })]);
    await expect(cancelPush.cancel()).resolves.toStrictEqual({ kind: 'refused', code: 'rest_forbidden', message: 'rest_forbidden' });
    expect(cancelPush.calls).toHaveLength(2);
  });

  it('19: other 4xx answers are refused with the store code and message', async () => {
    const long = 'm'.repeat(300);
    const money = store([conflict(order()), json(422, { code: 'wcpos_money_in_motion', message: long })]);
    await expect(money.cancel()).resolves.toStrictEqual({ kind: 'refused', code: 'wcpos_money_in_motion', message: 'm'.repeat(200) });
    expect(money.calls).toHaveLength(2);
    const forbidden = store([json(403, { code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.' })]);
    await expect(forbidden.cancel()).resolves.toStrictEqual({ kind: 'refused', code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.' });
    expect(forbidden.calls).toHaveLength(1);
    const goneStatus = store([new Response('', { status: 410 })]);
    await expect(goneStatus.cancel()).resolves.toStrictEqual({ kind: 'refused', code: 'status_410', message: 'status_410' });
    expect(goneStatus.calls).toHaveLength(1);
  });

  it('20: a read the store accepts is refused read_accepted, and no cancel is sent', async () => {
    const { calls, cancel } = store([json(200, { document: order(), currentRevision: rev(2) }), cancelled()]);
    await expect(cancel()).resolves.toMatchObject({ kind: 'refused', code: 'read_accepted' });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['a document still pending', () => json(200, { document: order(), currentRevision: rev(2) })],
    ['no JSON', () => new Response('<html>', { status: 200 })],
  ])('21: a 200 cancel answer with %s is retry bad_body', async (_name, reply) => {
    const { calls, cancel } = store([conflict(order()), reply()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'retry', reason: 'bad_body' });
    expect(calls).toHaveLength(2);
  });

  it('22: a captured 500 on a JPY order counts 500 minor units', async () => {
    const { calls, cancel } = store([conflict(order({ currency: 'JPY' }, [ledger([payment('captured', { amount: '500', currency: 'JPY' })])]))]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'changed', status: 'pending', capturedMinor: 500 });
    expect(calls).toHaveLength(1);
  });

  it.each([undefined, ''])('23: a read with currentRevision %o is retry bad_body, no cancel', async (currentRevision) => {
    const read = json(409, { code: 'woo_rxdb_sync_conflict', message: 'baseRevision is stale.', current: order(), currentRevision });
    const { calls, cancel } = store([read, cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'retry', reason: 'bad_body' });
    expect(calls).toHaveLength(1);
  });

  // JSON drops an undefined value, so `undefined` here sends the record without that key.
  it.each([['absent', undefined], ['null', null], ['an object', {}]])('24: a read with meta_data %s is retry bad_body, no cancel', async (_name, meta_data) => {
    const { calls, cancel } = store([conflict(order({ meta_data })), cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'retry', reason: 'bad_body' });
    expect(calls).toHaveLength(1);
  });

  it('25: two _wcpos_payments entries (a failed row, then a captured row) are refused as unreadable, no cancel', async () => {
    const { calls, cancel } = store([conflict(order({}, [ledger([payment('failed')]), ledger([payment('captured')])])), cancelled()]);
    await expect(cancel()).resolves.toMatchObject({ kind: 'refused', code: 'ledger_unreadable' });
    expect(calls).toHaveLength(1);
  });

  it.each(['date_paid', 'date_paid_gmt'])('26: a pending order with no ledger and no %s key is changed, no cancel', async (key) => {
    const { calls, cancel } = store([conflict(order({ [key]: undefined })), cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'changed', status: 'pending', capturedMinor: 0 });
    expect(calls).toHaveLength(1);
  });

  it('27: a cancel conflict whose current has no meta_data is retry bad_body, no second cancel', async () => {
    const { calls, cancel } = store([conflict(order()), conflict(order({ meta_data: undefined }), rev(2)), cancelled()]);
    await expect(cancel()).resolves.toStrictEqual({ kind: 'retry', reason: 'bad_body' });
    expect(calls).toHaveLength(2);
  });
});

// #1101 slice 3: record the till's unrecorded legs on a part-paid order. The till's first leg (cash 10.00) is on the store
// under its own id; each leg sent here goes under a new id the request names.
describe('wooSettleRefusedOrder.pay', () => {
  const tillId = '019abcde-0000-7000-8000-0000000000aa';
  const newA = '019abcde-0000-7000-8000-0000000000a1', newB = '019abcde-0000-7000-8000-0000000000b2';
  const paymentsUrl = `${baseUrl}/orders/16/payments`;
  type Leg = { id: string; method: 'cash' | 'external'; amountMinor: number; tenderedMinor?: number; methodId?: string };
  const card20: Leg = { id: newA, method: 'external', amountMinor: 2000 };
  // A ledger row on the store, USD, by id.
  const row = (id: string, status: string, amount: string, method = 'pos_cash') => payment(status, { id, amount, method_id: method });
  const till10 = row(tillId, 'captured', '10.00');
  const partial = (rows: Row[], over: Row = {}) => order({ status: 'pos-partial', total: '30.00', ...over }, [ledger(rows)]);
  const paid = (rows: Row[]) => order({ status: 'completed', total: '30.00', date_paid: '2026-11-26T10:00:00' }, [ledger(rows)]);
  const recordedAnswer = (n: number) => json(201, { payment: {}, revision: rev(n) });
  const stale = (current: unknown) => json(409, { code: 'wcpos_revision_stale', message: 'Stale.', data: { status: 409, currentRevision: current } });
  function shop(replies: Array<Response | Error>, payments: Leg[] = [card20], currency = 'USD') {
    const calls: Array<{ url: string; body: ReturnType<typeof JSON.parse> }> = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const reply = replies.shift();
      if (!reply || reply instanceof Error) throw reply ?? new Error('no reply queued');
      return reply;
    });
    const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: { Authorization: 'Bearer t' }, fetch };
    return { calls, records: () => calls.filter((call) => call.url === paymentsUrl).map((call) => call.body),
      pay: (options: { waitForGateway?: true } = {}) => wooSettleRefusedOrder.pay!(context, { storeOrderId: '16', clientOrderId, attemptId, currency, payments, ...options }) };
  }
  const readCall = { url: `${baseUrl}/push/orders`, body: push(readId, 'none', {}).body };

  const date = '2026-11-26T10:00:00';
  const page = row(newB, 'captured', '30.00', 'stripe');
  const ours = row(newA, 'captured', '20.00', 'pos_card');
  it.each<[string, Row, number, string[]]>([
    ['1 completed', partial([page], { status: 'completed' }), 3000, []],
    ['2 pending', partial([page], { status: 'pending' }), 3000, []],
    ['3 refused over the balance', partial([page, { ...ours, status: 'failed' }], { status: 'completed' }), 3000, []],
    ['4 both captured', paid([page, ours]), 5000, [newA]],
    ['6d completed without refunds', partial([page], { status: 'completed', refunds: [] }), 3000, []],
  ])('C1 row %s: already paid by others', async (_name, current, capturedMinor, recorded) => {
    const { calls, pay } = shop([conflict(current)]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'changed', status: current.status, capturedMinor, paid: true }, recorded });
    expect(calls).toStrictEqual([readCall]);
  });

  it.each<[string, Row, number]>([
    ['5 completed without a ledger', order({ status: 'completed', date_paid: date }), 0],
    ['5 processing without a ledger', order({ status: 'processing', date_paid_gmt: date }), 0],
    ['5b completed with a partial payment', paid([{ ...page, amount: '15.00' }]), 1500],
    ['5c on-hold without a ledger', order({ status: 'on-hold', date_paid: date }), 0],
    ['6 refunded', partial([page], { status: 'refunded' }), 3000],
    ['6b cancelled', partial([page], { status: 'cancelled' }), 3000],
    ['6b failed', partial([page], { status: 'failed' }), 3000],
    ['6b trash', partial([page], { status: 'trash' }), 3000],
    ['6c completed with a refund', partial([page], { status: 'completed', refunds: [{ id: 1, reason: 'return', total: '-5.00' }] }), 3000],
    ['7 partial payment', partial([{ ...page, amount: '15.00' }]), 1500],
    ['8 cash on delivery', order({ status: 'processing', date_paid: '', date_paid_gmt: '' }), 0],
    ['8 absent dates', order({ status: 'processing', date_paid: undefined, date_paid_gmt: undefined }), 0],
    ['9 cancelled', order({ status: 'cancelled', date_paid: date }), 0],
    ['9 refunded', order({ status: 'refunded', date_paid: date }), 0],
    ['9 failed', order({ status: 'failed', date_paid: date }), 0],
    ['9 trash', order({ status: 'trash', date_paid: date }), 0],
    ['0.00 total', order({ total: '0.00', status: 'completed', date_paid: date }), 0],
  ])('C2 row %s: changed without proof of payment', async (_name, current, capturedMinor) => {
    const { calls, pay } = shop([conflict(current)]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'changed', status: current.status, capturedMinor }, recorded: [] });
    expect(calls).toStrictEqual([readCall]);
  });

  const key = '_wcpos_gateway_attempts';
  const sent = { key, value: { attempts: { [attemptId]: { fate: 'sent' } } } };
  it.each<[string, Row, number, string[], { waitForGateway?: true }]>([
    ['4b both captured with a refund', { ...paid([page, ours]), refunds: [{ id: 1, reason: 'return', total: '-5.00' }] }, 5000, [newA], {}],
    ['6e cancelled with our payment failed', partial([page, { ...ours, status: 'failed' }], { status: 'cancelled' }), 3000, [], {}],
    ['6f cancelled with a sent attempt', order({ status: 'cancelled', total: '30.00' }, [ledger([page]), sent]), 3000, [], { waitForGateway: true }],
  ])('C2b row %s: others cover the total', async (_name, current, capturedMinor, recorded, options) => {
    const { calls, pay } = shop([conflict(current)]);
    await expect(pay(options)).resolves.toStrictEqual({ outcome: { kind: 'changed', status: current.status, capturedMinor }, recorded });
    expect(calls).toStrictEqual([readCall]);
  });

  const bogus = { key, value: { attempts: { [attemptId]: { fate: 'bogus' } } } };
  const waiting = { kind: 'retry', reason: 'payment_in_motion' };
  const unreadable = { kind: 'refused', code: 'ledger_unreadable', message: "The store's payment record for this order could not be read." };
  it.each<[number, string, string, Row[], Row[], Row, string[]]>([
    [12, 'sent', 'pending', [], [sent], waiting, []],
    [12, 'paid', 'pending', [], [{ key, value: { attempts: { [attemptId]: { fate: 'paid' } } } }], waiting, []],
    [12, 'cancelled and awaiting', 'pending', [], [{ key, value: { attempts: { [attemptId]: { fate: 'cancelled', awaiting: {} } } } }], waiting, []],
    [13, 'bogus', 'pending', [], [bogus], unreadable, []],
    [13, 'broken JSON', 'pending', [], [{ key, value: '{' }], unreadable, []],
    [13, 'missing attempts', 'pending', [], [{ key, value: { schema: 1 } }], unreadable, []],
    [13, 'two entries', 'pending', [], [sent, sent], unreadable, []],
    [14, 'cancelled', 'pending', [], [{ key, value: { attempts: { [attemptId]: { fate: 'cancelled' } } } }], { kind: 'done', status: 'completed' }, [newA]],
    [15, 'sent', 'completed', [ours], [sent], { kind: 'done', status: 'completed' }, [newA]],
    [16, 'sent', 'pending', [page], [sent], { kind: 'changed', status: 'pending', capturedMinor: 3000, paid: true }, []],
  ])('C3 row %i: gateway attempt %s on a %s order', async (n, _name, status, rows, attempts, outcome, recorded) => {
    const current = order({ total: '20.00', status }, [ledger(rows), ...attempts]);
    const replies = [conflict(current)];
    if (n === 14) replies.push(recordedAnswer(2), conflict(order({ total: '20.00', status: 'completed' }, [ledger([ours])]), rev(2)));
    const { calls, pay, records } = shop(replies);
    await expect(pay({ waitForGateway: true })).resolves.toStrictEqual({ outcome, recorded });
    if (n === 14) expect(records()).toStrictEqual([{ payment: { id: newA, method_id: 'pos_card', amount: '20.00', currency: 'USD' }, revision: rev(1) }]);
    else expect(calls).toStrictEqual([readCall]);
  });

  it('C3 row 17: a gateway payment the ledger already holds does not hold the rest', async () => {
    const attempts = { key: '_wcpos_gateway_attempts', value: { attempts: { [attemptId]: { fate: 'paid' } } } };
    const gateway = row(attemptId, 'captured', '30.00', 'stripe');
    const { pay, records } = shop([conflict(order({ total: '50.00', status: 'pos-partial' }, [ledger([gateway]), attempts])), recordedAnswer(2),
      conflict(order({ total: '50.00', status: 'completed' }, [ledger([gateway, ours]), attempts]), rev(2))]);
    await expect(pay({ waitForGateway: true })).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [newA] });
    expect(records()).toHaveLength(1);
  });

  it('C4 row 10: completed with no payments requested', async () => {
    const { calls, pay } = shop([conflict(paid([page]))], []);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [] });
    expect(calls).toStrictEqual([readCall]);
  });

  it.each([
    ['20 sent', sent],
    ['21 unreadable', bogus],
  ] as const)('C5 row %s: records the rest without waiting for the gateway', async (_name, attempt) => {
    const { pay, records } = shop([conflict(order({ total: '30.00', status: 'pos-partial' }, [ledger([till10]), attempt])),
      recordedAnswer(2), conflict(paid([till10, ours]), rev(2))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [newA] });
    expect(records()).toStrictEqual([{ payment: { id: newA, method_id: 'pos_card', amount: '20.00', currency: 'USD' }, revision: rev(1) }]);
  });

  it('row 1: reads, records the card 20.00 under the new id with the read revision, re-reads completed: done', async () => {
    const { calls, pay } = shop([conflict(partial([till10])), recordedAnswer(2),
      conflict(paid([till10, row(newA, 'captured', '20.00', 'pos_card')]), rev(2))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [newA] });
    expect(calls).toStrictEqual([readCall, { url: paymentsUrl, body: { payment: { id: newA, method_id: 'pos_card', amount: '20.00', currency: 'USD' }, revision: rev(1) } }, readCall]);
  });

  it('row 2: a cash leg sends tendered 50.00 and no change key', async () => {
    const cash: Leg = { id: newA, method: 'cash', amountMinor: 2000, tenderedMinor: 5000 };
    const { records, pay } = shop([conflict(partial([till10])), recordedAnswer(2), conflict(paid([till10, row(newA, 'captured', '20.00')]), rev(2))], [cash]);
    await expect(pay()).resolves.toMatchObject({ outcome: { kind: 'done' }, recorded: [newA] });
    expect(records()).toStrictEqual([{ payment: { id: newA, method_id: 'pos_cash', amount: '20.00', currency: 'USD', tendered: '50.00' }, revision: rev(1) }]);
  });

  it('row 3: two legs are recorded in leg order, the second with the first answer\'s revision', async () => {
    const legs: Leg[] = [{ id: newA, method: 'cash', amountMinor: 500 }, { id: newB, method: 'external', amountMinor: 1500 }];
    const card10 = row(tillId, 'captured', '10.00', 'pos_card');
    const { records, pay } = shop([conflict(partial([card10])), recordedAnswer(2), recordedAnswer(3),
      conflict(paid([card10, row(newA, 'captured', '5.00'), row(newB, 'captured', '15.00', 'pos_card')]), rev(3))], legs);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [newA, newB] });
    expect(records().map((body) => [body.payment.id, body.payment.amount, body.revision])).toStrictEqual([[newA, '5.00', rev(1)], [newB, '15.00', rev(2)]]);
  });

  it('row 4: a stale record is resent once with currentRevision; a second stale answer is retry conflict', async () => {
    const once = shop([conflict(partial([till10])), stale(rev(5)), recordedAnswer(6), conflict(paid([till10, row(newA, 'captured', '20.00', 'pos_card')]), rev(6))]);
    await expect(once.pay()).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [newA] });
    expect(once.records().map((body) => [body.payment.id, body.revision])).toStrictEqual([[newA, rev(1)], [newA, rev(5)]]);
    const twice = shop([conflict(partial([till10])), stale(rev(5)), stale(rev(6)), recordedAnswer(7)]);
    await expect(twice.pay()).resolves.toStrictEqual({ outcome: { kind: 'retry', reason: 'conflict' }, recorded: [] });
    expect(twice.records()).toHaveLength(2);
  });

  it('row 5: an order already completed on the store with no row of this till is changed, nothing posted', async () => {
    const { calls, pay } = shop([conflict(paid([till10, row('019abcde-0000-7000-8000-0000000000cc', 'captured', '20.00')]))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'changed', status: 'completed', capturedMinor: 3000, paid: true }, recorded: [] });
    expect(calls).toHaveLength(1);
  });

  it('row 6: 15.00 captured where the till left 10.00 is changed with capturedMinor 1500, nothing posted', async () => {
    const { calls, pay } = shop([conflict(partial([till10, row('019abcde-0000-7000-8000-0000000000cc', 'captured', '5.00')]))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'changed', status: 'pos-partial', capturedMinor: 1500 }, recorded: [] });
    expect(calls).toHaveLength(1);
  });

  it('row 7: an over-cover 400 is refused with what was recorded so far, and no further leg goes', async () => {
    const exceeds = () => json(400, { code: 'wcpos_amount_exceeds_balance', message: 'm'.repeat(300) });
    const legs: Leg[] = [{ id: newA, method: 'cash', amountMinor: 500 }, { id: newB, method: 'external', amountMinor: 1500 }];
    // 10.00 + 5.00 + 15.00 is the 30.00 total; the first record is refused, so the second is never sent.
    const first = shop([conflict(partial([till10])), exceeds(), recordedAnswer(3)], legs);
    await expect(first.pay()).resolves.toStrictEqual({ outcome: { kind: 'refused', code: 'wcpos_amount_exceeds_balance', message: 'm'.repeat(200) }, recorded: [] });
    expect(first.records()).toHaveLength(1);
    const second = shop([conflict(partial([till10])), recordedAnswer(2), exceeds(), recordedAnswer(4)], legs);
    await expect(second.pay()).resolves.toMatchObject({ outcome: { kind: 'refused', code: 'wcpos_amount_exceeds_balance' }, recorded: [newA] });
    expect(second.calls).toHaveLength(3);
  });

  it('row 8: a resend of the same attempt skips the id the store holds and records only the next one: done with both', async () => {
    const legs: Leg[] = [{ id: newA, method: 'cash', amountMinor: 500 }, { id: newB, method: 'external', amountMinor: 1500 }];
    const card10 = row(tillId, 'captured', '10.00', 'pos_card'), cash5 = row(newA, 'captured', '5.00');
    const { records, pay } = shop([conflict(partial([card10, cash5]), rev(2)), recordedAnswer(3),
      conflict(paid([card10, cash5, row(newB, 'captured', '15.00', 'pos_card')]), rev(3))], legs);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [newA, newB] });
    expect(records()).toStrictEqual([{ payment: { id: newB, method_id: 'pos_card', amount: '15.00', currency: 'USD' }, revision: rev(2) }]);
  });

  it('a repeat whose first id the store holds as captured records only the second', async () => {
    const legs: Leg[] = [{ id: newA, method: 'cash', amountMinor: 500 }, { id: newB, method: 'external', amountMinor: 1500 }];
    const cash5 = row(newA, 'captured', '5.00');
    const { records, pay } = shop([conflict(partial([till10, cash5]), rev(2)), recordedAnswer(3),
      conflict(paid([till10, cash5, row(newB, 'captured', '15.00', 'pos_card')]), rev(3))], legs);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [newA, newB] });
    expect(records()).toStrictEqual([{ payment: { id: newB, method_id: 'pos_card', amount: '15.00', currency: 'USD' }, revision: rev(2) }]);
  });

  it("the store's own due decides: store total 35.00, 15.00 captured, unsent 20.00 records", async () => {
    // The till sold for 30.00; the store's order reads 35.00, so its due is 35.00 - 15.00, the card 20.00 left.
    const other5 = row('019abcde-0000-7000-8000-0000000000cc', 'captured', '5.00');
    const { records, pay } = shop([conflict(partial([till10, other5], { total: '35.00' })), recordedAnswer(2),
      conflict(order({ status: 'completed', total: '35.00', date_paid: '2026-11-26T10:00:00' }, [ledger([till10, other5, row(newA, 'captured', '20.00', 'pos_card')])]), rev(2))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'done', status: 'completed' }, recorded: [newA] });
    expect(records().map((body) => body.payment.amount)).toStrictEqual(['20.00']);
  });

  it.each<[string, () => Response | Error, string]>([
    ['status 0', () => new TypeError('Failed to fetch'), 'network'],
    ['503', () => new Response('<html>', { status: 503 }), 'status_503'],
    ['409 record_locked', () => json(409, { code: 'woo_rxdb_sync_record_locked' }), 'woo_rxdb_sync_record_locked'],
    ['409 payment_locked', () => json(409, { code: 'wcpos_payment_locked' }), 'wcpos_payment_locked'],
    ['a 2xx without a revision', () => json(201, { payment: {} }), 'bad_body'],
    ['an unknown 4xx code', () => json(404, { code: 'rest_no_route' }), 'rest_no_route'],
  ])('row 9: %s on the record is retry, nothing recorded', async (_name, reply, reason) => {
    const { records, pay } = shop([conflict(partial([till10])), reply(), recordedAnswer(9)]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'retry', reason }, recorded: [] });
    expect(records()).toHaveLength(1);
  });

  it('row 9: 401 on the record rejects with ConnectorUnauthorizedError', async () => {
    const { pay } = shop([conflict(partial([till10])), json(401, {})]);
    await expect(pay()).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });

  it('Pay sign-in W1 a 403 rest_forbidden on the read asks for sign-in before posting payments', async () => {
    const { calls, pay } = shop([json(403, { code: 'rest_forbidden' })]);
    await expect(pay()).resolves.toStrictEqual({
      outcome: { kind: 'refused', code: 'rest_forbidden', message: 'rest_forbidden', signIn: true, forbidden: true }, recorded: [],
    });
    expect(calls).toEqual([readCall]);
  });

  it('Pay sign-in W2 a 403 rest_forbidden on the record asks for sign-in after one post', async () => {
    const { calls, records, pay } = shop([conflict(partial([till10])), json(403, { code: 'rest_forbidden' })],
      [{ id: tillId, method: 'cash', amountMinor: 1000 }, card20]);
    await expect(pay()).resolves.toStrictEqual({
      outcome: { kind: 'refused', code: 'rest_forbidden', message: 'rest_forbidden', signIn: true, forbidden: true }, recorded: [tillId],
    });
    expect(records()).toHaveLength(1);
    expect(records()[0].payment.id).toBe(newA);
    expect(calls).toHaveLength(2);
  });

  it.each(['wcpos_money_in_motion', undefined])('Pay sign-in W3 a 403 with code %s keeps its read and record outcomes', async code => {
    const refusal = { kind: 'refused', code: code ?? 'status_403', message: code ?? 'status_403', forbidden: true };
    const read = shop([json(403, { code })]);
    await expect(read.pay()).resolves.toStrictEqual({ outcome: refusal, recorded: [] });
    expect(read.calls).toEqual([readCall]);
    const record = shop([conflict(partial([till10])), json(403, { code })]);
    await expect(record.pay()).resolves.toStrictEqual({
      outcome: code ? refusal : { kind: 'retry', reason: 'status_403', forbidden: true }, recorded: [],
    });
    expect(record.records()).toHaveLength(1);
  });

  it('Pay sign-in W9 a 403 jwt_auth_invalid_token on the read is forbidden and asks for no sign-in', async () => {
    const { calls, pay } = shop([json(403, { code: 'jwt_auth_invalid_token' })]);
    await expect(pay()).resolves.toStrictEqual({
      outcome: { kind: 'refused', code: 'jwt_auth_invalid_token', message: 'jwt_auth_invalid_token', forbidden: true }, recorded: [],
    });
    expect(calls).toEqual([readCall]);
  });

  it('Pay sign-in W10 a 403 with an unknown code on the record is a forbidden retry', async () => {
    const { records, pay } = shop([conflict(partial([till10])), json(403, { code: 'some_waf_block' })]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'retry', reason: 'some_waf_block', forbidden: true }, recorded: [] });
    expect(records()).toHaveLength(1);
  });

  it.each([
    ['jwt_auth_invalid_token', {}], ['rest_forbidden', { signIn: true }],
  ])('Pay sign-in W11 a 403 %s on the re-read is forbidden and keeps the recorded payment', async (code, signIn) => {
    const { calls, pay } = shop([conflict(partial([till10])), recordedAnswer(2), json(403, { code })]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'refused', code, message: code, ...signIn, forbidden: true }, recorded: [newA] });
    expect(calls).toHaveLength(3);
  });

  it.each([
    [409, 'wcpos_money_in_motion', 'refused'], [503, 'wcpos_money_in_motion', 'retry'],
  ])('Pay sign-in W12 HTTP %i with a code a 403 can carry is not forbidden', async (status, code, kind) => {
    const outcome = kind === 'refused' ? { kind, code, message: code } : { kind, reason: code };
    for (const before of [[], [conflict(partial([till10]))]]) {
      await expect(shop([...before, json(status, { code })]).pay()).resolves.toStrictEqual({ outcome, recorded: [] });
    }
  });

  it.each([
    ['W5', 401, {}], ['W6', 403, { code: 'rest_forbidden' }],
  ] as const)('Pay sign-in %s HTTP %i on payment-methods asks for sign-in', async (_row, status, body) => {
    const { calls, pay } = shop([conflict(partial([till10])), json(status, body)], [{ ...card20, methodId: 'bacs' }]);
    const result = pay();
    await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(result).rejects.toMatchObject({ status: 401, message: expect.stringContaining(`HTTP ${status}`) });
    expect(calls.map(call => call.url)).toEqual([readCall.url, `${baseUrl}/payment-methods`]);
  });

  it('Pay sign-in W7 a 503 or network failure on payment-methods leaves the methods unknown', async () => {
    for (const reply of [json(503, {}), new TypeError('network')]) {
      const { calls, pay } = shop([conflict(partial([till10])), reply], [{ ...card20, methodId: 'bacs' }]);
      await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'retry', reason: 'payment_methods_unknown' }, recorded: [] });
      expect(calls.map(call => call.url)).toEqual([readCall.url, `${baseUrl}/payment-methods`]);
    }
  });

  it('Pay sign-in W8 a 403 with another code on payment-methods leaves the methods unknown', async () => {
    const { calls, pay } = shop([conflict(partial([till10])), json(403, { code: 'wcpos_money_in_motion' })],
      [{ ...card20, methodId: 'bacs' }]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'retry', reason: 'payment_methods_unknown' }, recorded: [] });
    expect(calls.map(call => call.url)).toEqual([readCall.url, `${baseUrl}/payment-methods`]);
  });

  it('row 10: the uuid resolver\'s 404 on the read is gone, nothing posted', async () => {
    const { calls, pay } = shop([notFound()]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'gone' }, recorded: [] });
    expect(calls).toHaveLength(1);
  });

  it('row 11: a cancelled order is changed, nothing posted', async () => {
    const { calls, pay } = shop([conflict(partial([till10], { status: 'cancelled' }))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'changed', status: 'cancelled', capturedMinor: 1000 }, recorded: [] });
    expect(calls).toHaveLength(1);
  });

  it('row 13: a record 2xx whose re-read is still pos-partial is retry not_completed, never done, with the id recorded', async () => {
    const { calls, pay } = shop([conflict(partial([till10])), recordedAnswer(2), conflict(partial([till10, row(newA, 'captured', '20.00', 'pos_card')]), rev(2))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'retry', reason: 'not_completed' }, recorded: [newA] });
    expect(calls).toHaveLength(3);
  });

  it('row 13: a re-read the store answers 503 is retry, with the id recorded', async () => {
    const { pay } = shop([conflict(partial([till10])), recordedAnswer(2), new Response('', { status: 503 })]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'retry', reason: 'status_503' }, recorded: [newA] });
  });

  it('row 14: a failed row under this till\'s id (an earlier over-cover) is refused payment_refused, nothing posted', async () => {
    const { calls, pay } = shop([conflict(partial([till10, row(newA, 'failed', '20.00', 'pos_card')]))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'refused', code: 'payment_refused', message: 'The store refused a payment from this till.' }, recorded: [] });
    expect(calls).toHaveLength(1);
  });

  it('row 15: an authorized row is money in motion: changed, nothing posted', async () => {
    const { calls, pay } = shop([conflict(partial([till10, row('019abcde-0000-7000-8000-0000000000cc', 'authorized', '20.00', 'pos_card')]))]);
    await expect(pay()).resolves.toStrictEqual({ outcome: { kind: 'changed', status: 'pos-partial', capturedMinor: 1000 }, recorded: [] });
    expect(calls).toHaveLength(1);
  });

  it.each<[string, Row, unknown]>([
    ['another currency', partial([{ ...till10, currency: 'EUR' }], { currency: 'EUR' }), { kind: 'refused', code: 'currency_mismatch' }],
    ['a total that does not parse', partial([till10], { total: 'x' }), { kind: 'retry', reason: 'bad_body' }],
    ['another order id', partial([till10], { id: 99 }), { kind: 'refused', code: 'order_mismatch' }],
    ['an unreadable ledger', order({ status: 'pos-partial', total: '30.00' }, [ledger([], 2)]), { kind: 'refused', code: 'ledger_unreadable' }],
  ])('fails closed on %s, nothing posted', async (_name, current, outcome) => {
    const { calls, pay } = shop([conflict(current)]);
    await expect(pay()).resolves.toMatchObject({ outcome, recorded: [] });
    expect(calls).toHaveLength(1);
  });

  it('a read the store accepts is refused read_accepted, nothing posted', async () => {
    const { calls, pay } = shop([json(200, { document: order(), currentRevision: rev(2) })]);
    await expect(pay()).resolves.toMatchObject({ outcome: { kind: 'refused', code: 'read_accepted' }, recorded: [] });
    expect(calls).toHaveLength(1);
  });

  it('a pending order with nothing captured and the whole total due is sent', async () => {
    const legs: Leg[] = [{ id: newA, method: 'external', amountMinor: 3000 }];
    const { records, pay } = shop([conflict(order({ total: '30.00' })), recordedAnswer(2), conflict(paid([row(newA, 'captured', '30.00', 'pos_card')]), rev(2))], legs);
    await expect(pay()).resolves.toMatchObject({ outcome: { kind: 'done' }, recorded: [newA] });
    expect(records()).toHaveLength(1);
  });
});
