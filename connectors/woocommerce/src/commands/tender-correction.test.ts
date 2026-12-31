import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type SyncContext, type TenderCorrectionRequest } from '@tallyui/core';
import { wooTenderCorrection } from './tender-correction';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const commandId = '019abcde-0000-7000-8000-000000000001';
const readId = '019abcde-0000-8000-8000-000000000001';
const clientOrderId = '2d836506-85ef-40f6-a5cb-252cef011079';
const oldId = '91078e8d-57c2-4d7f-91d9-84f2dd94c920';
const backId = '5d1f3c1e-2f0b-4a55-9b8e-0b7c6f3f1a11';
const newId = '93f94c8f-3a1c-4c0e-8a55-6d1f8f3f2b22';
const againId = 'b7a0c2d4-6e1f-4b3a-9c5d-7e8f9a0b1c33';
const rev = (n: number) => `sha256:${String(n).repeat(64)}`;
type Row = Record<string, unknown>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const request: TenderCorrectionRequest = { storeOrderId: '16', clientOrderId, paymentId: oldId, commandId, methodId: 'pos_card', amountMinor: 1200, currency: 'USD' };

// The rows as measured on a real store (WCPOS 2.0.12), trimmed to the fields that matter here.
const cash = (over: Row = {}): Row => ({ id: oldId, method_id: 'pos_cash', kind: 'cash', amount: '12.00', tendered: '20.00', change: '8.00',
  currency: 'USD', status: 'captured', ...over });
const changed = (method_id = 'pos_card', over: Row = {}): Row => ({ id: newId, method_id, kind: 'card', amount: '12.00', tendered: '12.00', change: '0.00',
  currency: 'USD', status: 'captured', entry: 'tender_correction', corrects: oldId, ...over });
const back = (over: Row = {}): Row => ({ id: backId, method_id: 'pos_cash', kind: 'cash', amount: '-12.00', tendered: '-12.00', change: '0.00',
  currency: 'USD', status: 'captured', entry: 'tender_correction', reverses: oldId, ...over });

/** The answer to a read: the order as the store has it. */
const read = (rows: Row[] = [cash()], over: Row = {}) => json(409, { code: 'woo_rxdb_sync_conflict', message: 'baseRevision is stale.', currentRevision: rev(1),
  current: { id: 16, status: 'completed', currency: 'USD', total: '12.000000', number: '16',
    meta_data: [{ id: 45, key: '_wcpos_payments', value: { schema: 1, payments: rows } }], ...over } });
const yes = (payment: unknown = changed()) => json(200, { payment, order: { id: 16 }, revision: rev(3) });
const stale = (currentRevision: unknown = rev(2)) => json(409, { code: 'wcpos_revision_stale',
  message: 'The order changed since this command was built; read it again.', data: { status: 409, currentRevision } });
const no = (status: number, code: string, message: string, data: Row = {}) => json(status, { code, message, data: { status, ...data } });

function store(replies: Array<Response | Error>) {
  const calls: Array<{ url: string; method?: string; body: ReturnType<typeof JSON.parse> }> = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = replies.shift();
    if (!reply || reply instanceof Error) throw reply ?? new Error('no reply queued');
    return reply;
  });
  const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: { Authorization: 'Bearer t' }, fetch };
  return { calls, correct: (over: Partial<TenderCorrectionRequest> = {}) => wooTenderCorrection(context, { ...request, ...over }) };
}
const readCall = { url: `${baseUrl}/push/orders`, method: 'POST',
  body: { mutationId: readId, operation: 'update', collection: 'orders', recordId: clientOrderId, baseRevision: 'none', payload: {} } };
const sendCall = (revision: string, method_id = 'pos_card') => ({ url: `${baseUrl}/orders/16/payments/${oldId}/correct`, method: 'POST',
  body: { command_id: commandId, method_id, revision } });
const done = { kind: 'done', paymentId: newId, methodId: 'pos_card' };

describe('wooTenderCorrection', () => {
  it('TCC1 reads the order, sends the change with the revision it read, and names the new payment', async () => {
    const shop = store([read(), yes()]);
    expect(await shop.correct()).toStrictEqual(done);
    expect(shop.calls).toEqual([readCall, sendCall(rev(1))]);
  });

  it.each([
    ['as written', oldId, newId], ['in capitals', oldId.toUpperCase(), newId.toUpperCase()],
  ])('TCC2 a change the store already shows is done, nothing is sent: ids %s', async (_name, corrects, corrected_by) => {
    const shop = store([read([cash({ corrected_by }), back(), changed('pos_card', { corrects })])]);
    expect(await shop.correct()).toStrictEqual(done);
    expect(shop.calls).toEqual([readCall]);
  });

  it.each<[string, Row[]]>([
    ['another method', [cash({ corrected_by: newId }), back(), changed('pos_cheque')]],
    ['a new payment that is missing', [cash({ corrected_by: newId }), back()]],
    ['a new payment that names another one', [cash({ corrected_by: newId }), back(), changed('pos_card', { corrects: againId })]],
    ['a new payment of another amount', [cash({ corrected_by: newId }), back(), changed('pos_card', { amount: '11.00' })]],
    ['a new payment that is voided', [cash({ corrected_by: newId }), back(), changed('pos_card', { status: 'voided' })]],
  ])('TCC3 a payment changed in the store to something else is refused, nothing is sent: %s', async (_name, rows) => {
    for (const only of [undefined, 'read'] as const) {
      const shop = store([read(rows)]);
      expect(await shop.correct(only ? { only } : {})).toStrictEqual({ kind: 'refused', code: 'already_corrected', reason: 'already_corrected', message: expect.any(String) });
      expect(shop.calls).toEqual([readCall]);
    }
  });

  it('TCC4 a change that was itself changed again is refused, nothing is sent', async () => {
    const shop = store([read([cash({ corrected_by: newId }), back(), changed('pos_card', { corrected_by: againId }),
      back({ id: '0d3a7f52-8c1b-4e69-a2f4-5b6c7d8e9f44', method_id: 'pos_card', reverses: newId }), changed('pos_cash', { id: againId, corrects: newId })])]);
    expect(await shop.correct()).toMatchObject({ kind: 'refused', reason: 'already_corrected' });
    expect(shop.calls).toEqual([readCall]);
  });

  it.each<[string, Response | Error, string]>([
    ['no network', new TypeError('Failed to fetch'), 'network'],
    ['500', no(500, 'internal', 'Oops'), 'internal'], ['502 without a body', new Response('', { status: 502 }), 'status_502'],
    ['408', new Response('', { status: 408 }), 'status_408'], ['425', new Response('', { status: 425 }), 'status_425'],
    ['429', new Response('', { status: 429 }), 'status_429'],
    ['a locked order', no(409, 'woo_rxdb_sync_record_locked', 'Locked'), 'woo_rxdb_sync_record_locked'],
    ['a body that is no order', json(409, { code: 'woo_rxdb_sync_conflict', current: null }), 'bad_body'],
  ])('TCC5 a read without an answer changes nothing: %s', async (_name, reply, reason) => {
    const shop = store([reply]);
    expect(await shop.correct()).toStrictEqual({ kind: 'retry', reason, sent: false });
    expect(shop.calls).toEqual([readCall]);
  });

  it('TCC5b an order the store no longer has is gone', async () => {
    expect(await store([no(404, 'woo_rxdb_sync_record_not_found', 'No record for recordId.')]).correct()).toStrictEqual({ kind: 'gone' });
  });

  it('TCC6 a login the store refuses at the read rejects, nothing is sent', async () => {
    const shop = store([no(401, 'jwt_expired', 'Expired')]);
    await expect(shop.correct()).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    expect(shop.calls).toEqual([readCall]);
  });

  it.each<[string, Row[], Row, string]>([
    ['not in the record', [cash({ id: againId })], {}, 'payment_missing'], ['no payments', [], {}, 'payment_missing'],
    ['another currency', [cash({ currency: 'EUR' })], { currency: 'EUR' }, 'currency_mismatch'],
    ['voided', [cash({ status: 'voided' })], {}, 'payment_not_captured'],
    ['authorized', [cash({ status: 'authorized' })], {}, 'payment_not_captured'],
    ['another amount', [cash({ amount: '12.01' })], {}, 'amount_mismatch'],
  ])('TCC7 a payment that is not the one the till holds is never changed: %s', async (_name, rows, over, code) => {
    const shop = store([read(rows, over)]);
    expect(await shop.correct()).toStrictEqual({ kind: 'refused', code, message: expect.any(String) });
    expect(shop.calls).toEqual([readCall]);
  });

  it('TCC8 a stale revision is sent once more as the same command', async () => {
    const shop = store([read(), stale(), yes()]);
    expect(await shop.correct()).toStrictEqual(done);
    expect(shop.calls).toEqual([readCall, sendCall(rev(1)), sendCall(rev(2))]);
  });

  it('TCC9 a second stale answer stops: nothing was changed', async () => {
    const twice = store([read(), stale(), stale(rev(5)), yes()]);
    expect(await twice.correct()).toStrictEqual({ kind: 'retry', reason: 'conflict', sent: false });
    expect(twice.calls).toEqual([readCall, sendCall(rev(1)), sendCall(rev(2))]);
    const unnamed = store([read(), stale(null), yes()]);
    expect(await unnamed.correct()).toStrictEqual({ kind: 'retry', reason: 'conflict', sent: false });
    expect(unnamed.calls).toEqual([readCall, sendCall(rev(1))]);
  });

  it.each<[string, Response | Error, string]>([
    ['no network', new TypeError('Failed to fetch'), 'network'],
    ['500', no(500, 'internal', 'Oops'), 'internal'], ['504 without a body', new Response('', { status: 504 }), 'status_504'],
    ['408', new Response('', { status: 408 }), 'status_408'], ['425', new Response('', { status: 425 }), 'status_425'],
    ['429', new Response('', { status: 429 }), 'status_429'], ['the command is still running', no(409, 'wcpos_in_progress', 'Busy'), 'wcpos_in_progress'],
  ])('TCC10 a change without an answer may have been made: %s', async (_name, reply, reason) => {
    const shop = store([read(), reply]);
    expect(await shop.correct()).toStrictEqual({ kind: 'retry', reason, sent: true });
    expect(shop.calls).toEqual([readCall, sendCall(rev(1))]);
  });

  it('TCC10b no answer to the second send may have made the change', async () => {
    expect(await store([read(), stale(), new TypeError('Failed to fetch')]).correct()).toStrictEqual({ kind: 'retry', reason: 'network', sent: true });
  });

  it.each<[string, Response]>([
    ['no payment', json(200, { order: { id: 16 } })], ['not JSON', new Response('<html>', { status: 200 })],
    ['another method', yes(changed('pos_cheque'))], ['another payment changed', yes(changed('pos_card', { corrects: againId }))],
    ['no corrects', yes(changed('pos_card', { corrects: undefined }))], ['no id', yes(changed('pos_card', { id: '' }))],
    ['another amount', yes(changed('pos_card', { amount: '1.20' }))], ['already changed again', yes(changed('pos_card', { corrected_by: againId }))],
    ['not captured', yes(changed('pos_card', { status: 'pending' }))],
  ])('TCC11 a yes that does not show the change is not taken as one: %s', async (_name, reply) => {
    expect(await store([read(), reply]).correct()).toStrictEqual({ kind: 'retry', reason: 'bad_result', sent: true });
  });

  it.each(['refunded', 'same_method', 'method_invalid', 'provider_row', 'off_rounding_increment', 'voidable'])(
    'TCC12 the store says why it did not change the payment: %s', async (reason) => {
      const shop = store([read(), no(422, 'wcpos_payment_not_correctable', 'This payment cannot be corrected.', { reason })]);
      expect(await shop.correct()).toStrictEqual({ kind: 'refused', code: 'wcpos_payment_not_correctable', message: 'This payment cannot be corrected.', reason });
      expect(shop.calls).toHaveLength(2);
    });

  it('TCC13 a login the store refuses at the send rejects', async () => {
    await expect(store([read(), no(401, 'jwt_expired', 'Expired')]).correct()).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });

  it.each<[string, Response, Row]>([
    ['403', no(403, 'wcpos_tender_correction_unavailable', 'Not here.'), { code: 'wcpos_tender_correction_unavailable', message: 'Not here.' }],
    ['404', no(404, 'wcpos_payment_not_found', 'No such payment.'), { code: 'wcpos_payment_not_found', message: 'No such payment.' }],
    ['422 without a reason', no(422, 'wcpos_command_conflict', 'Used.'), { code: 'wcpos_command_conflict', message: 'Used.' }],
    ['400 without a body', new Response('', { status: 400 }), { code: 'status_400', message: 'status_400' }],
    ['a long message', no(400, 'bad', 'x'.repeat(300)), { code: 'bad', message: 'x'.repeat(200) }],
  ])('TCC14 any other refusal is passed on: %s', async (_name, reply, refusal) => {
    expect(await store([read(), reply]).correct()).toStrictEqual({ kind: 'refused', ...refusal });
  });

  it('TCC15 looking only never sends', async () => {
    const absent = store([read(), yes()]);
    expect(await absent.correct({ only: 'read' })).toStrictEqual({ kind: 'absent' });
    expect(absent.calls).toEqual([readCall]);
    const there = store([read([cash({ corrected_by: newId }), back(), changed()])]);
    expect(await there.correct({ only: 'read' })).toStrictEqual(done);
    const offline = store([new TypeError('Failed to fetch')]);
    expect(await offline.correct({ only: 'read' })).toStrictEqual({ kind: 'retry', reason: 'network', sent: false });
  });

  it.each([['JPY', '12', 12], ['KWD', '1.500', 1500]])('TCC16 amounts in %s are compared in its own smallest unit', async (currency, amount, amountMinor) => {
    const shop = store([read([cash({ currency, amount })], { currency }), yes(changed('pos_card', { currency, amount }))]);
    expect(await shop.correct({ currency, amountMinor })).toStrictEqual(done);
    expect((await store([read([cash({ currency, amount })], { currency })]).correct({ currency, amountMinor: amountMinor + 1 })).kind).toBe('refused');
  });

  it.each<[string, unknown, Row]>([
    ['shows the change', { payment: changed() }, done],
    ['does not show it', { payment: null }, { kind: 'retry', reason: 'timeout', sent: true }],
  ])('TCC18 a yes that comes after the till stopped waiting counts only when it %s', async (_name, body, outcome) => {
    vi.useFakeTimers();
    try {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const result = store([read(), new Response(readable, { status: 200 })]).correct();
      await vi.runAllTimersAsync();
      const writer = writable.getWriter();
      await writer.write(new TextEncoder().encode(JSON.stringify(body)));
      await writer.close();
      expect(await result).toStrictEqual(outcome);
    } finally { vi.useRealTimers(); }
  });

  // The till keeps a change it asked for earlier: such an answer says nothing about it.
  it.each<[string, () => Response]>([
    ['the login may not read the order', () => no(403, 'rest_forbidden', 'Sorry, you are not allowed to do that.')],
    ['the order holds two lists of payments', () => read([cash()], { meta_data: [{ id: 45, key: '_wcpos_payments', value: { schema: 1, payments: [cash()] } }, { ...{ id: 45, key: '_wcpos_payments', value: { schema: 1, payments: [cash()] } }, id: 46 }] })],
    ['the store took the read as a write', () => json(200, {})],
    ['the store answered with another order', () => read([cash()], { id: 17 })],
  ])('TCC19 refused before the payments could be read, and marked so: %s', async (_name, reply) => {
    for (const over of [{}, { only: 'read' as const }]) {
      const bench = store([reply()]);
      expect(await bench.correct(over)).toStrictEqual({ kind: 'refused', code: expect.any(String), message: expect.any(String), unread: true });
      expect(bench.calls).toEqual([readCall]);
    }
  });

  it('TCC20 a refusal of the change itself carries no mark', async () => {
    const bench = store([read(), no(403, 'wcpos_tender_correction_unavailable', 'Not here.')]);
    expect(await bench.correct()).toStrictEqual({ kind: 'refused', code: 'wcpos_tender_correction_unavailable', message: 'Not here.' });
  });
});
