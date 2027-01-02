import { describe, expect, it, vi } from 'vitest';
import { minorUnitDigits, type OrderCreateEnvelope } from '@tallyui/core';
import { createWooCommandTransport, toWooOrderPayload } from '../index';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
type Payment = OrderCreateEnvelope['payload']['payments'][number];
function order(payments: Payment[] = [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 300, tenderedMinor: 500, changeMinor: 200 }], totalMinor = 300): OrderCreateEnvelope {
  return { id: uuid(1), type: 'order.create', version: 1, createdAt: '2026-10-06T10:00:00.000Z', deviceId: uuid(2), attempt: 1,
    payload: { clientOrderId: uuid(3), createdAt: '2026-10-06T10:00:00.000Z', currency: 'EUR', pricesIncludeTax: false,
      subtotalMinor: totalMinor, taxMinor: 0, totalMinor, payments,
      lines: [{ clientLineId: uuid(4), variantId: '80', quantity: 1, unitPriceMinor: totalMinor }] } };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
// Answers as the v2.0.4 plugin and its tests do: push { document, currentRevision } (Write_Controller.php:767-783), a money
// call without revision 428 and a close without a uuid command_id 400 (Money_Command.php:71-77), an old revision 409
// wcpos_revision_stale with data.currentRevision (Command_Log.php:251-273), else 200 with the next top-level revision
// (Payments_Controller.php:376-405; Test_Payments_Controller.php:85-101,865-902). `queue` overrides answers per path (an
// `undefined` entry lets that call through). A recorded payment.id with a changed payment conflicts, else it replays: 200 with
// the revision stored for that id, whatever revision it carries, and the revision does not advance (Ledger.php:585-595,
// Command_Log.php:93-124). `lose` counts answers per path that the store acts on and the client never receives. `stores` is
// what `/stores` answers; `kept` is the `payment.amount` a record answers, the sent one rounded half up to those decimals.
function store({ version = '2.0.4' as unknown, ledgerPayments = undefined as boolean | undefined, total = '3.000000', number = '115',
  queue = {} as Record<string, Array<Response | undefined>>, lose = {} as Record<string, number>, acceptsPaymentsList = undefined as boolean | undefined,
  currency = 'EUR', stores = [{ price_num_decimals: minorUnitDigits(currency) }] as unknown, kept = undefined as ((amount: string) => unknown) | undefined } = {}) {
  const decimals = (stores as Array<{ price_num_decimals?: unknown }>)[0]?.price_num_decimals;
  const places = Number.isInteger(decimals) && (decimals as number) >= 0 ? decimals as number : minorUnitDigits(currency);
  const amountKept = kept ?? ((amount: string) => (Math.round(Number(amount) * 10 ** places + 1e-6) / 10 ** places).toFixed(places));
  let revision = 1;
  const calls: Array<{ path: string; body?: ReturnType<typeof JSON.parse> }> = [];
  const recorded: Array<{ id: string; revision: string }> = [];
  const payments = new Map<string, string>();
  const answer = (path: string, body: ReturnType<typeof JSON.parse>): Response => {
    const queued = queue[path]?.shift();
    if (queued) return queued;
    if (path === 'status') return json(200, { capabilities: ['products_id_fast_path', 'order_cashier_reassignment', 'order_sale_day_correction', 'tender_correction'] });
    if (path === 'site') return json(200, { wcpos_version: version });
    if (path === 'stores') return json(200, stores);
    if (path === 'push/orders') return json(201, { document: { id: 115, number, total }, currentRevision: `r${revision}` });
    if (typeof body?.revision !== 'string' || !body.revision) return json(428, { code: 'wcpos_revision_required' });
    if (path.endsWith('/close') && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.command_id)) return json(400, { code: 'rest_invalid_param' });
    const replayed = path.endsWith('/payments') ? recorded.find(({ id }) => id === body.payment?.id) : undefined;
    if (replayed && payments.get(replayed.id) !== JSON.stringify(body.payment)) return json(422, { code: 'wcpos_command_conflict' });
    if (replayed) return json(200, { payment: { id: replayed.id, status: 'captured', amount: amountKept(body.payment.amount) }, revision: replayed.revision });
    if (body.revision !== `r${revision}`) return json(409, { code: 'wcpos_revision_stale', data: { status: 409, currentRevision: `r${revision}` } });
    revision += 1;
    if (path.endsWith('/payments')) {
      payments.set(body.payment.id, JSON.stringify(body.payment));
      recorded.push({ id: body.payment.id, revision: `r${revision}` });
    }
    return json(200, { payment: { id: body.payment?.id, status: 'captured', amount: body.payment && amountKept(body.payment.amount) }, revision: `r${revision}` });
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = String(url).slice(baseUrl.length + 1), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    const response = answer(path, body);
    if ((lose[path] ?? 0) > 0) {
      lose[path] -= 1;
      throw new TypeError('Failed to fetch');
    }
    return response;
  });
  const transport = createWooCommandTransport({ baseUrl, fetch, getHeaders: () => ({ 'X-WCPOS': '1' }), acceptsPaymentsList,
    ...(ledgerPayments === undefined ? {} : { ledgerPayments }) });
  return { calls, fetch, transport, recorded, revision: () => `r${revision}` };
}
const applied = { kind: 'results', results: [{ id: uuid(1), status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: 300 } }] };
const line = { product_id: 80, quantity: 1, subtotal: '3.00', total: '3.00' };
const split: Payment[] = [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 100, tenderedMinor: 200, changeMinor: 100 },
  { clientPaymentId: uuid(6), method: 'external', amountMinor: 200 }];

describe('WCPOS 2.0 payment ledger', () => {
  it('ledger push sends status pending and no set_paid, payment_method, payment_method_title or _woocommerce_pos_payments', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    await transport.send([order(split)]);
    expect(calls[1].body.payload).toEqual({ status: 'pending', currency: 'EUR', line_items: [line], meta_data: [{ key: '_woocommerce_pos_uuid', value: uuid(3) }] });
  });
  it('legacy (1.10.x) cash and split bodies are unchanged', async () => {
    const { calls, transport } = store({ ledgerPayments: false });
    expect(await transport.send([order()])).toEqual(applied);
    expect(calls[0].body.payload).toEqual({ status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_cash',
      payment_method_title: 'Cash', line_items: [line], meta_data: [{ key: '_woocommerce_pos_uuid', value: uuid(3) }] });
    expect(toWooOrderPayload(order(split), undefined, { paymentsList: true })).toEqual({ payload: { status: 'completed', set_paid: true,
      currency: 'EUR', payment_method: 'pos_card', payment_method_title: 'Card', line_items: [line], meta_data: [
        { key: '_woocommerce_pos_uuid', value: uuid(3) }, { key: '_woocommerce_pos_payments', value:
          '[{"method":"pos_cash","title":"Cash","amount":"1.00","tendered":"2.00","change":"1.00"},{"method":"pos_card","title":"Card","amount":"2.00"}]' }] } });
    expect(calls).toHaveLength(1);
  });
  it('ledger cash sale records one row with method_id pos_cash, amount and tendered, revision from currentRevision; applied after the record', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([order()])).toEqual(applied);
    expect(calls.slice(1)).toEqual([{ path: 'orders/115/payments', body: {
      payment: { id: uuid(5), method_id: 'pos_cash', amount: '3.00', currency: 'EUR', tendered: '5.00' }, revision: 'r1' } }]);
  });
  it('card sale records method_id pos_card', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([order([{ clientPaymentId: uuid(5), method: 'external', amountMinor: 300 }])])).toEqual(applied);
    expect(calls[1].body).toEqual({ payment: { id: uuid(5), method_id: 'pos_card', amount: '3.00', currency: 'EUR' }, revision: 'r1' });
  });
  it('split sale records two rows; the second carries the revision from the first answer', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([order(split)])).toEqual(applied);
    expect(calls.map(({ path, body }) => [path, body?.payment?.id, body?.payment?.method_id, body?.revision])).toEqual([
      ['stores', undefined, undefined, undefined], ['push/orders', undefined, undefined, undefined], ['orders/115/payments', uuid(5), 'pos_cash', 'r1'], ['orders/115/payments', uuid(6), 'pos_card', 'r2']]);
  });
  it('zero-total sale calls close with a UUIDv8 command_id derived from the envelope id and the push revision; no record', async () => {
    const { calls, transport } = store({ ledgerPayments: true, total: '0.00' });
    const result = await transport.send([order([{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 0 }], 0)]);
    expect(result).toMatchObject({ results: [{ status: 'applied', serverRefs: { totalMinor: 0 } }] });
    expect(calls.slice(1)).toEqual([{ path: 'orders/115/close', body: { command_id: '019965af-0000-8000-8000-000000000001', revision: 'r1' } }]);
  });
  it('record 409 wcpos_revision_stale resends the identical body with data.currentRevision once; a second stale is retry', async () => {
    const stale = () => json(409, { code: 'wcpos_revision_stale', data: { status: 409, currentRevision: 'r1' } });
    const first = store({ ledgerPayments: true, queue: { 'orders/115/payments': [stale()] } });
    expect(await first.transport.send([order()])).toEqual(applied);
    expect(first.calls[2].body).toEqual({ ...first.calls[1].body, revision: 'r1' });
    const twice = store({ ledgerPayments: true, queue: { 'orders/115/payments': [stale(), stale()] } });
    expect(await twice.transport.send([order()])).toEqual({ kind: 'retry', reason: 'wcpos_revision_stale' });
    expect(twice.calls).toHaveLength(3);
  });
  it('record 5xx after an applied push is retry; the resend replays push with the same mutationId and record with the same payment.id and body', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'orders/115/payments': [json(503, {}, { 'Retry-After': '2' })] } });
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'status_503', retryAfterMs: 2000 });
    expect(await transport.send([order()])).toEqual(applied);
    expect(calls.map(({ path }) => path)).toEqual(['push/orders', 'orders/115/payments', 'push/orders', 'orders/115/payments']);
    expect([calls[2].body, calls[3].body]).toEqual([calls[0].body, calls[1].body]);
    expect(calls[0].body.mutationId).toBe(uuid(1));
  });
  it('non-UUID clientPaymentId is rejected before any request', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([order([{ clientPaymentId: 'cash-1', method: 'cash', amountMinor: 300 }])])).toMatchObject({
      results: [{ status: 'rejected', error: { code: 'invalid_payload' } }] });
    expect(calls).toEqual([]);
    expect(await transport.send([order([...split, { clientPaymentId: uuid(7), method: 'external', amountMinor: 0 }])])).toMatchObject({
      results: [{ status: 'rejected', error: { code: 'invalid_payload' } }] });
    expect(calls.map(({ path }) => path)).toEqual(['stores']);
  });
  it('record 422 wcpos_command_conflict is rejected invalid_payload naming the store order; 400 wcpos_insufficient_stock is insufficient_stock', async () => {
    const { transport } = store({ ledgerPayments: true, queue: { 'orders/115/payments': [
      json(422, { code: 'wcpos_command_conflict', message: 'Conflict.' }), json(400, { code: 'wcpos_insufficient_stock', message: 'Out.' })] } });
    expect(await transport.send([order()])).toEqual({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload',
      message: 'WooCommerce order #115 was created but not paid: Conflict.', data: { orderId: '115', displayId: '115', storeCode: 'wcpos_command_conflict' } } }] });
    expect(await transport.send([order()])).toMatchObject({ results: [{ status: 'rejected', error: { code: 'insufficient_stock' } }] });
  });
  it('push 426 wcpos_update_required is refused, another 426 is retried', async () => {
    const { transport } = store({ ledgerPayments: true, queue: { 'push/orders': [
      json(426, { code: 'wcpos_update_required', message: 'This store requires a newer version of WCPOS.' }), json(426, {})] } });
    expect(await transport.send([order()])).toEqual({ kind: 'refused', status: 426, reason: 'This store requires a newer version of WCPOS.' });
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'status_426' });
  });
  it('ledgerPayments absent: /site 2.0.4 selects ledger, 1.10.20 legacy, unreadable /site is retry with no push; /site read once per transport', async () => {
    const ledger = store({ queue: { site: [json(500, {})] } });
    expect(await ledger.transport.send([order()])).toEqual({ kind: 'retry', reason: 'status_500' });
    expect(await ledger.transport.send([order()])).toEqual(applied);
    expect(await ledger.transport.send([order()])).toEqual(applied);
    expect(ledger.calls.map(({ path }) => path)).toEqual(['site', 'site', 'push/orders', 'orders/115/payments', 'push/orders', 'orders/115/payments']);
    const legacy = store({ version: '1.10.20' });
    expect(await legacy.transport.send([order()])).toEqual(applied);
    expect(legacy.calls.map(({ path, body }) => [path, body?.payload?.status])).toEqual([['site', undefined], ['push/orders', 'completed']]);
    const missing = store({ version: null });
    expect(await missing.transport.send([order()])).toEqual({ kind: 'retry', reason: 'store_version_unknown' });
    expect(missing.calls.map(({ path }) => path)).toEqual(['site']);
  });
  it('push 422 wcpos_status_not_pushable surfaces as rejected with the server message', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'push/orders': [json(422, { code: 'wcpos_status_not_pushable', message: 'Not pushable.' })] } });
    expect(await transport.send([order()])).toEqual({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload', message: 'Not pushable.' } }] });
    expect(calls).toHaveLength(1);
  });
});

describe('WCPOS 2.0 payment ledger: amendment 2', () => {
  const mismatch = (serverMinor: number, total: string) => ({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: {
    code: 'invalid_payload', message: `WooCommerce order #115 totals ${total} but the till charged 3.00; no payment was recorded on it.`,
    data: { orderId: '115', displayId: '115', storeCode: 'total_mismatch', tillMinor: 300, serverMinor } } }] });
  it('A2-1: a ledger push whose store total is higher is rejected before any money', async () => {
    const { calls, transport } = store({ ledgerPayments: true, total: '3.010000' });
    expect(await transport.send([order()])).toEqual(mismatch(301, '3.01'));
    expect(calls.map(({ path }) => path)).toEqual(['push/orders']);
  });
  it('A2-2: a ledger push whose store total is lower is rejected the same way', async () => {
    const { calls, transport } = store({ ledgerPayments: true, total: '2.990000' });
    expect(await transport.send([order()])).toEqual(mismatch(299, '2.99'));
    expect(calls.map(({ path }) => path)).toEqual(['push/orders']);
  });
  it('A2-3: a legacy push with a store total mismatch stays applied with the total_mismatch warning', async () => {
    const { transport } = store({ ledgerPayments: false, total: '3.010000' });
    expect(await transport.send([order()])).toEqual({ kind: 'results', results: [{ id: uuid(1), status: 'applied',
      serverRefs: { orderId: '115', displayId: '115', totalMinor: 301 },
      warnings: [{ code: 'total_mismatch', expectedMinor: 300, serverMinor: 301 }] }] });
  });
  it('A2-4: a first record answered 403 rest_forbidden is rejected as created but not paid', async () => {
    const { transport } = store({ ledgerPayments: true, queue: { 'orders/115/payments': [json(403, { code: 'rest_forbidden', message: 'Forbidden.' })] } });
    expect(await transport.send([order()])).toEqual({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload',
      message: 'WooCommerce order #115 was created but not paid: Forbidden.', data: { orderId: '115', displayId: '115', storeCode: 'rest_forbidden' } } }] });
  });
  it('A2-5: a record answered with an unknown 4xx is retried by its code', async () => {
    const { transport } = store({ ledgerPayments: true, queue: { 'orders/115/payments': [json(404, { code: 'woocommerce_rest_cannot_view' })] } });
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'woocommerce_rest_cannot_view' });
  });
  it('A2-6: a split whose second record is refused names what landed', async () => {
    const { transport } = store({ ledgerPayments: true, queue: { 'orders/115/payments': [undefined,
      json(409, { code: 'wcpos_amount_exceeds_balance', message: 'Too much.' })] } });
    expect(await transport.send([order(split)])).toEqual({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload',
      message: 'WooCommerce order #115 was created and part paid (1 of 2 payments recorded): Too much.',
      data: { orderId: '115', displayId: '115', storeCode: 'wcpos_amount_exceeds_balance', recorded: 1 } } }] });
  });
  it('A2-7: a record answered 404 rest_no_route clears the /site decision and retries', async () => {
    const { calls, transport } = store({ queue: { 'orders/115/payments': [json(404, { code: 'rest_no_route' })] } });
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'ledger_route_missing' });
    expect(await transport.send([order()])).toEqual(applied);
    expect(calls.filter(({ path }) => path === 'site')).toHaveLength(2);
  });
  it('A2-8: a legacy push answered 422 wcpos_status_not_pushable re-reads /site; an explicit legacy option still rejects', async () => {
    const notPushable = () => json(422, { code: 'wcpos_status_not_pushable', message: 'Not pushable.' });
    const detected = store({ version: '1.10.20', queue: { 'push/orders': [notPushable()] } });
    expect(await detected.transport.send([order()])).toEqual({ kind: 'retry', reason: 'ledger_store_detected' });
    expect(await detected.transport.send([order()])).toEqual(applied);
    expect(detected.calls.filter(({ path }) => path === 'site')).toHaveLength(2);
    const explicit = store({ ledgerPayments: false, queue: { 'push/orders': [notPushable()] } });
    expect(await explicit.transport.send([order()])).toEqual({ kind: 'results', results: [{ id: uuid(1), status: 'rejected',
      error: { code: 'invalid_payload', message: 'Not pushable.' } }] });
  });
  it('A2-9: a free sale whose envelope id is not a UUID is refused in preflight, with no request', async () => {
    const free = { ...order([{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 0 }], 0), id: 'second' };
    const error = { code: 'invalid_payload', message: "WooCommerce POS 2.0 closes a free sale by a UUID command id; this sale's id is not one." };
    expect(toWooOrderPayload(free, undefined, { ledger: true })).toEqual({ error });
    const { fetch, transport } = store({ ledgerPayments: true, total: '0.00' });
    expect(await transport.send([free])).toEqual({ kind: 'results', results: [{ id: 'second', status: 'rejected', error }] });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('A2-10: a record whose answer was lost is replayed on the resend: one payment, one revision step', async () => {
    const { calls, recorded, revision, transport } = store({ ledgerPayments: true, lose: { 'orders/115/payments': 1 } });
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'network' });
    expect(await transport.send([order()])).toEqual(applied);
    expect(calls.map(({ path }) => path)).toEqual(['push/orders', 'orders/115/payments', 'push/orders', 'orders/115/payments']);
    expect(recorded).toEqual([{ id: uuid(5), revision: 'r2' }]);
    expect(revision()).toBe('r2');
  });
  it("A2-11: both refusals made after the order exists carry the store's order number, not its id (#1101)", async () => {
    const forbidden = { 'orders/115/payments': [json(403, { code: 'rest_forbidden', message: 'Forbidden.' })] };
    for (const options of [{ total: '3.010000' }, { queue: forbidden }]) {
      const { transport } = store({ ledgerPayments: true, number: '1001', ...options });
      const { error } = (await transport.send([order()]) as { results: Array<{ error: { message: string; data: object } }> }).results[0];
      expect(error.data).toMatchObject({ orderId: '115', displayId: '1001' });
      expect(error.message).toContain('#1001');
    }
  });
});

describe('a sale without a payment (#3431)', () => {
  const cashOfZero: Payment[] = [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 0 }];
  const appliedFree = { kind: 'results', results: [{ id: uuid(1), status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: 0 } }] };
  const push = { path: 'push/orders', body: { mutationId: uuid(1), operation: 'create', collection: 'orders', recordId: uuid(3), baseRevision: null,
    payload: { status: 'pending', currency: 'EUR', line_items: [{ ...line, subtotal: '0.00', total: '0.00' }], meta_data: [{ key: '_woocommerce_pos_uuid', value: uuid(3) }] } } };
  const close = { path: 'orders/115/close', body: { command_id: '019965af-0000-8000-8000-000000000001', revision: 'r1' } };

  it('Z1: a ledger sale of 0 with no payment is pushed pending, then closed once; no payment record', async () => {
    const { calls, transport } = store({ ledgerPayments: true, total: '0.00' });
    expect(await transport.send([order([], 0)])).toEqual(appliedFree);
    expect(calls).toStrictEqual([push, close]);
  });
  it('Z2: a ledger sale of 0 with one cash payment of 0 sends the same bytes as one with no payment', async () => {
    const [none, one] = [store({ ledgerPayments: true, total: '0.00' }), store({ ledgerPayments: true, total: '0.00' })];
    expect(await none.transport.send([order([], 0)])).toEqual(appliedFree);
    expect(await one.transport.send([order(cashOfZero, 0)])).toEqual(appliedFree);
    const requests = ({ fetch }: typeof one) => fetch.mock.calls.map(([url, init]) => [url, init?.method, init?.body]);
    expect(requests(one)).toHaveLength(2);
    expect(requests(one)).toStrictEqual(requests(none));
  });
  it.each([['Z5', 1], ['Z6', 300], ['Z7', -300]])('%s: a total of %i with no payment is refused on both wires, with no request', async (_row, totalMinor) => {
    const error = { code: 'invalid_payload', message: 'WooCommerce orders take one payment.' };
    for (const ledgerPayments of [true, false]) {
      const { fetch, transport } = store({ ledgerPayments });
      expect(await transport.send([order([], totalMinor)])).toEqual({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error }] });
      expect(fetch).not.toHaveBeenCalled();
    }
  });
  it('Z8: a ledger sale of 0 with no payment whose envelope id is not a UUID is refused, with no request', async () => {
    const { fetch, transport } = store({ ledgerPayments: true, total: '0.00' });
    expect(await transport.send([{ ...order([], 0), id: 'second' }])).toEqual({ kind: 'results', results: [{ id: 'second', status: 'rejected',
      error: { code: 'invalid_payload', message: "WooCommerce POS 2.0 closes a free sale by a UUID command id; this sale's id is not one." } }] });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('Z10: a close whose answer was lost is sent again with the same push and the same close body', async () => {
    // The store replays both by id: the push with the order's current revision, the close with its stored answer.
    const { calls, transport } = store({ ledgerPayments: true, total: '0.00', lose: { 'orders/115/close': 1 }, queue: {
      'push/orders': [undefined, json(200, { document: { id: 115, number: '115', total: '0.00' }, currentRevision: 'r1' })],
      'orders/115/close': [undefined, json(200, { revision: 'r2' })] } });
    expect(await transport.send([order([], 0)])).toEqual({ kind: 'retry', reason: 'network' });
    expect(await transport.send([order([], 0)])).toEqual(appliedFree);
    expect(calls).toStrictEqual([push, close, push, close]);
  });
  it('Z12: a ledger sale of 0 with no payment that the store totals at 0.01 is refused before the close', async () => {
    const { calls, transport } = store({ ledgerPayments: true, total: '0.01' });
    expect(await transport.send([order([], 0)])).toMatchObject({ kind: 'results', results: [{ status: 'rejected',
      error: { code: 'invalid_payload', data: { storeCode: 'total_mismatch', tillMinor: 0, serverMinor: 1 } } }] });
    expect(calls).toStrictEqual([push]);
  });
});

describe('the register session on WooCommerce payments', () => {
  const sessionId = uuid(8);
  const single = order(), pair = order(split);
  const cashSale = { ...single, payload: { ...single.payload, sessionId } };
  const splitSale = { ...pair, payload: { ...pair.payload, sessionId } };
  const path = 'orders/115/payments';
  const oldCash = { id: uuid(5), method_id: 'pos_cash', amount: '3.00', currency: 'EUR', tendered: '5.00' };
  const cash = { ...oldCash, session_id: sessionId };
  const oldPart = { ...oldCash, amount: '1.00', tendered: '2.00' };
  const part = { ...oldPart, session_id: sessionId };
  const card = { id: uuid(6), method_id: 'pos_card', amount: '2.00', currency: 'EUR', session_id: sessionId };
  const first = { path, body: { payment: cash, revision: 'r1' } };
  const original = { path, body: { payment: oldCash, revision: 'r1' } };
  const conflict = () => json(422, { code: 'wcpos_command_conflict', message: 'Conflict.' });
  const stale = () => json(409, { code: 'wcpos_revision_stale', data: { currentRevision: 'r7' } });
  const rejected = { kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload',
    message: 'WooCommerce order #115 was created but not paid: Conflict.', data: { orderId: '115', displayId: '115', storeCode: 'wcpos_command_conflict' } } }] };

  // ADR-107: `noSession` is what the till sends for a payment taken while it knew no open session.
  const taken = { ...split[0]!, noSession: true as const };
  const mixed = { ...splitSale, payload: { ...splitSale.payload, payments: [taken, split[1]!] } };
  const named = { key: '_wcpos_session', value: sessionId };
  // Printed by the code before ADR-107.
  it.each([
    ['without a session', pair, true, String.raw`{"money":[{"path":"payments","body":{"payment":{"id":"019965af-0000-7000-8000-000000000005","method_id":"pos_cash","amount":"1.00","currency":"EUR","tendered":"2.00"}}},{"path":"payments","body":{"payment":{"id":"019965af-0000-7000-8000-000000000006","method_id":"pos_card","amount":"2.00","currency":"EUR"}}}],"payload":{"status":"pending","currency":"EUR","line_items":[{"product_id":80,"quantity":1,"subtotal":"3.00","total":"3.00"}],"meta_data":[{"key":"_woocommerce_pos_uuid","value":"019965af-0000-7000-8000-000000000003"}]}}`],
    ['with a session', splitSale, true, String.raw`{"money":[{"path":"payments","body":{"payment":{"id":"019965af-0000-7000-8000-000000000005","method_id":"pos_cash","amount":"1.00","currency":"EUR","tendered":"2.00","session_id":"019965af-0000-7000-8000-000000000008"}}},{"path":"payments","body":{"payment":{"id":"019965af-0000-7000-8000-000000000006","method_id":"pos_card","amount":"2.00","currency":"EUR","session_id":"019965af-0000-7000-8000-000000000008"}}}],"payload":{"status":"pending","currency":"EUR","line_items":[{"product_id":80,"quantity":1,"subtotal":"3.00","total":"3.00"}],"meta_data":[{"key":"_woocommerce_pos_uuid","value":"019965af-0000-7000-8000-000000000003"}]}}`],
    ['with such a payment, to a store without the ledger', mixed, false, String.raw`{"payload":{"status":"completed","set_paid":true,"currency":"EUR","payment_method":"pos_card","payment_method_title":"Card","line_items":[{"product_id":80,"quantity":1,"subtotal":"3.00","total":"3.00"}],"meta_data":[{"key":"_woocommerce_pos_uuid","value":"019965af-0000-7000-8000-000000000003"},{"key":"_woocommerce_pos_payments","value":"[{\"method\":\"pos_cash\",\"title\":\"Cash\",\"amount\":\"1.00\",\"tendered\":\"2.00\",\"change\":\"1.00\"},{\"method\":\"pos_card\",\"title\":\"Card\",\"amount\":\"2.00\"}]"}]}}`],
  ])('PW26: the bodies of a sale %s are today\'s, byte for byte', (_, sale, ledger, bodies) => {
    expect(JSON.stringify(toWooOrderPayload(sale, undefined, { ledger, paymentsList: true }))).toBe(bodies);
  });
  it.each([
    ['one of two payments (rows 2 and 9)', mixed, [oldPart, card]],
    ['both payments (row 2b)', { ...mixed, payload: { ...mixed.payload, payments: [taken, { ...split[1]!, noSession: true as const }] } }, [oldPart, { ...card, session_id: undefined }]],
  ])('PW27: with %s taken without a session, the order names the session and those records do not', async (_, sale, records) => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([sale])).toEqual(applied);
    expect(calls[1]!.body.payload.meta_data).toEqual([{ key: '_woocommerce_pos_uuid', value: uuid(3) }, named]);
    expect(calls.slice(2).map((call) => JSON.stringify(call.body))).toEqual(records.map((payment, index) => JSON.stringify({ payment, revision: `r${index + 1}` })));
  });
  it('PW55: a resend builds the same bodies', () => {
    const build = () => JSON.stringify(toWooOrderPayload(structuredClone(mixed), undefined, { ledger: true, paymentsList: true }));
    expect(build()).toBe(build());
  });
  it('W1: cash names the session', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([cashSale])).toEqual(applied);
    expect(calls.slice(1)).toStrictEqual([first]);
    expect(JSON.stringify(calls[1].body)).toBe(JSON.stringify(first.body));
  });
  it('W2: both payments name the session', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([splitSale])).toEqual(applied);
    expect(calls.slice(2)).toStrictEqual([{ path, body: { payment: part, revision: 'r1' } }, { path, body: { payment: card, revision: 'r2' } }]);
  });
  it('W3: without a session, or with an empty one, the record bytes stay the same', async () => {
    for (const sale of [single, { ...single, payload: { ...single.payload, sessionId: '' } }]) {
      const { calls, transport } = store({ ledgerPayments: true });
      expect(await transport.send([sale])).toEqual(applied);
      expect(calls.slice(1)).toStrictEqual([original]);
      expect(JSON.stringify(calls[1].body)).toBe(JSON.stringify(original.body));
    }
  });
  it('W4: replays an older till’s payment without the session and uses its stored revision next', async () => {
    const { calls, recorded, transport } = store({ ledgerPayments: true, lose: { [path]: 1 }, queue: {
      'push/orders': [undefined, json(200, { document: { id: 115, total: '3.00' }, currentRevision: 'r1' })] } });
    expect(await transport.send([pair])).toEqual({ kind: 'retry', reason: 'network' });
    expect(await transport.send([splitSale])).toEqual(applied);
    expect(calls.filter(call => call.path === path)).toStrictEqual([
      { path, body: { payment: oldPart, revision: 'r1' } },
      { path, body: { payment: part, revision: 'r1' } }, { path, body: { payment: oldPart, revision: 'r1' } },
      { path, body: { payment: card, revision: 'r2' } },
    ]);
    expect(recorded).toEqual([{ id: uuid(5), revision: 'r2' }, { id: uuid(6), revision: 'r3' }]);
  });
  it('W5: a second conflict rejects the sale', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [conflict(), conflict()] } });
    expect(await transport.send([cashSale])).toEqual(rejected);
    expect(calls.slice(1)).toStrictEqual([first, original]);
  });
  it('W6: a conflict without a session rejects the sale immediately', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [conflict()] } });
    expect(await transport.send([single])).toEqual(rejected);
    expect(calls.slice(1)).toStrictEqual([original]);
  });
  it('W7: another 422 rejects the sale immediately', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [json(422, { code: 'wcpos_invalid_amount', message: 'Invalid.' })] } });
    expect(await transport.send([cashSale])).toEqual({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload',
      message: 'WooCommerce order #115 was created but not paid: Invalid.', data: { orderId: '115', displayId: '115', storeCode: 'wcpos_invalid_amount' } } }] });
    expect(calls.slice(1)).toStrictEqual([first]);
  });
  it('W8: a stale revision keeps the session on resend', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [stale(), json(200, { revision: 'r8' })] } });
    expect(await transport.send([cashSale])).toEqual(applied);
    expect(calls.slice(1)).toStrictEqual([first, { path, body: { payment: cash, revision: 'r7' } }]);
  });
  it('W9: the payment after a conflict still names the session', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [conflict(), json(200, { revision: 'r4' }), json(200, { revision: 'r5' })] } });
    expect(await transport.send([splitSale])).toEqual(applied);
    expect(calls.slice(2)).toStrictEqual([{ path, body: { payment: part, revision: 'r1' } },
      { path, body: { payment: oldPart, revision: 'r1' } }, { path, body: { payment: card, revision: 'r4' } }]);
  });
  it('W10: a lost answer replays the same record once for the whole envelope', async () => {
    const { calls, recorded, transport } = store({ ledgerPayments: true, lose: { [path]: 1 }, queue: {
      'push/orders': [undefined, json(200, { document: { id: 115, total: '3.00' }, currentRevision: 'r1' })] } });
    expect(await transport.send([cashSale])).toEqual({ kind: 'retry', reason: 'network' });
    expect(await transport.send([cashSale])).toEqual(applied);
    expect(calls).toStrictEqual([calls[0], first, calls[0], first]);
    expect(recorded).toEqual([{ id: uuid(5), revision: 'r2' }]);
  });
  it('W11: a server error or lost answer on the older body retries the sale', async () => {
    for (const [response, reason] of [[json(503, {}), 'status_503'], [Response.error(), 'network']] as const) {
      const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [conflict(), response] } });
      expect(await transport.send([cashSale])).toEqual({ kind: 'retry', reason });
      expect(calls.slice(1)).toStrictEqual([first, original]);
    }
  });
  it('W12: a free sale closes without the session', async () => {
    const free = order([{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 0 }], 0);
    const { calls, transport } = store({ ledgerPayments: true, total: '0.00' });
    expect(await transport.send([{ ...free, payload: { ...free.payload, sessionId } }])).toMatchObject({ results: [{ status: 'applied' }] });
    expect(calls.slice(1)).toStrictEqual([{ path: 'orders/115/close', body: { command_id: '019965af-0000-8000-8000-000000000001', revision: 'r1' } }]);
  });
  it('W13: a stale revision on the older body retries the sale', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [conflict(), stale()] } });
    expect(await transport.send([cashSale])).toEqual({ kind: 'retry', reason: 'wcpos_revision_stale' });
    expect(calls.slice(1)).toStrictEqual([first, original]);
  });
  it('W14: a conflict after a stale revision resends the older body with the fresh revision', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [stale(), conflict(), json(200, { revision: 'r8' })] } });
    expect(await transport.send([cashSale])).toEqual(applied);
    expect(calls.slice(1)).toStrictEqual([first, { path, body: { payment: cash, revision: 'r7' } }, { path, body: { payment: oldCash, revision: 'r7' } }]);
  });
  it('W15: each payment an older till recorded gets its own resend', async () => {
    const { calls, recorded, transport } = store({ ledgerPayments: true, queue: {
      'push/orders': [undefined, json(200, { document: { id: 115, total: '3.00' }, currentRevision: 'r1' })] } });
    // The older app recorded both payments and stopped before it kept the answers.
    expect(await transport.send([pair])).toEqual(applied);
    const { session_id: _session, ...oldCard } = card;
    expect(await transport.send([splitSale])).toEqual(applied);
    expect(calls.filter(call => call.path === path).slice(2)).toStrictEqual([
      { path, body: { payment: part, revision: 'r1' } }, { path, body: { payment: oldPart, revision: 'r1' } },
      { path, body: { payment: card, revision: 'r2' } }, { path, body: { payment: oldCard, revision: 'r2' } },
    ]);
    expect(recorded).toEqual([{ id: uuid(5), revision: 'r2' }, { id: uuid(6), revision: 'r3' }]);
  });
  // #3664: the sale is finished in S2 (`sessionId`), its first payment was taken in S1. Rows 1, 5 and 12 are PW26 with W2, PW27 and W6; row 11 is W5 and W9.
  const s1 = uuid(7);
  const paidWith = (sale: OrderCreateEnvelope, ...payments: Payment[]) => ({ ...sale, payload: { ...sale.payload, payments } });
  const [cashPayment] = single.payload.payments;
  const visiting = paidWith(cashSale, { ...cashPayment!, sessionId: s1 });
  const cashInS1 = { ...oldCash, session_id: s1 };
  const uuidMeta = { key: '_woocommerce_pos_uuid', value: uuid(3) };
  /** The plugin's 422 with the payment it holds under this id. */
  const held = (payment: Record<string, unknown>) => json(422, { code: 'wcpos_command_conflict', message: 'Conflict.', data: { status: 422, payment } });
  it.each([
    ['row 2: a payment of S1 on a sale of S2 names S1, and the order names S2', visiting, [uuidMeta, named], [cashInS1]],
    ['row 3: a payment of S1 on a sale without a session names S1, and the order names none', paidWith(single, { ...cashPayment!, sessionId: s1 }), [uuidMeta], [cashInS1]],
    ['row 4: of two payments the first names S1 and the second S2, and the order names S2', paidWith(splitSale, { ...split[0]!, sessionId: s1 }, split[1]!),
      [uuidMeta, named], [{ ...oldPart, session_id: s1 }, card]],
  ])('%s', async (_, sale, metaData, records) => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([sale])).toEqual(applied);
    expect(calls.find((call) => call.path === 'push/orders')!.body.payload.meta_data).toStrictEqual(metaData);
    expect(calls.filter((call) => call.path === path)).toStrictEqual(records.map((payment, index) => ({ path, body: { payment, revision: `r${index + 1}` } })));
  });
  it('row 6: a free sale whose payment names S1 is closed as before, and the order names no session', async () => {
    const free = order([{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 0, sessionId: s1 }], 0);
    const { calls, transport } = store({ ledgerPayments: true, total: '0.00' });
    expect(await transport.send([{ ...free, payload: { ...free.payload, sessionId } }])).toMatchObject({ results: [{ status: 'applied' }] });
    expect(calls[0]!.body.payload.meta_data).toStrictEqual([uuidMeta]);
    expect(calls.slice(1)).toStrictEqual([{ path: 'orders/115/close', body: { command_id: '019965af-0000-8000-8000-000000000001', revision: 'r1' } }]);
  });
  it('row 6: the push form of a sale with a session names none and carries no money', () => {
    expect(toWooOrderPayload(paidWith(cashSale), undefined, { ledger: true, forPush: true })).toStrictEqual({ payload: {
      status: 'pending', currency: 'EUR', line_items: [line], meta_data: [uuidMeta] } });
  });
  it.each([
    ['row 7: sent under S2, held under S1', cashSale, cash, { ...cashInS1, amount: '3.000000' }, cashInS1],
    ['row 7: sent under none, held under S1', single, oldCash, cashInS1, cashInS1],
    ['row 8: sent under S1, held under none', visiting, cashInS1, oldCash, oldCash],
  ])('%s: sent once more as the store holds it', async (_, sale, sent, stored, replay) => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [held(stored), json(200, { revision: 'r2' })] } });
    expect(await transport.send([sale])).toEqual(applied);
    expect(calls.slice(1)).toStrictEqual([{ path, body: { payment: sent, revision: 'r1' } }, { path, body: { payment: replay, revision: 'r1' } }]);
  });
  // In row 9 the store holds the other payment under S2, so that the session alone would ask for a replay.
  const untracked = paidWith(cashSale, { ...cashPayment!, noSession: true });
  it.each([
    ['row 9: another amount', visiting, cashInS1, { ...cash, amount: '3.01' }],
    ['row 9: another method', visiting, cashInS1, { ...cash, method_id: 'pos_card' }],
    ['row 9: another currency', visiting, cashInS1, { ...cash, currency: 'USD' }],
    ['row 9: another id', visiting, cashInS1, { ...cash, id: uuid(6) }],
    ['row 10: counted in no session, held under S1', untracked, oldCash, cashInS1],
    ['row 10: counted in no session, held under S2', untracked, oldCash, cash],
    ['row 14: held under S1 too, with another tendered amount', visiting, cashInS1, { ...cashInS1, tendered: '4.00' }],
  ])('%s: refused without a second request', async (_, sale, sent, stored) => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [held(stored)] } });
    expect(await transport.send([sale])).toEqual(rejected);
    expect(calls.slice(1)).toStrictEqual([{ path, body: { payment: sent, revision: 'r1' } }]);
  });
  it('row 13: a second conflict on the session the store named rejects the sale, with no third request', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { [path]: [held(cashInS1), held(oldCash)] } });
    expect(await transport.send([cashSale])).toEqual(rejected);
    expect(calls.slice(1)).toStrictEqual([first, { path, body: { payment: cashInS1, revision: 'r1' } }]);
  });
  // #3664: the store ties the sale's mutationId to the first push it got, with or without `_wcpos_session`. 12.00 is paid 5.00 in S1 and
  // 7.00 in S2, the sale's own session. `plainSale` is that sale once the till has stopped naming S1.
  const [five, seven]: Payment[] = [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 500 }, { clientPaymentId: uuid(6), method: 'external', amountMinor: 700 }];
  const twelve = order([five!, seven!], 1200);
  const plainSale = { ...twelve, payload: { ...twelve.payload, sessionId } };
  const namedSale = paidWith(plainSale, { ...five!, sessionId: s1 }, seven!);
  const fiveIn = (session_id: string) => ({ id: uuid(5), method_id: 'pos_cash', amount: '5.00', currency: 'EUR', session_id });
  const sevenInS2 = { id: uuid(6), method_id: 'pos_card', amount: '7.00', currency: 'EUR', session_id: sessionId };
  const otherEnvelope = (status = 422) => json(status, { code: 'woo_rxdb_sync_bad_mutation_id', message: 'mutationId was already used for a different envelope.' });
  const appliedTwelve = { kind: 'results', results: [{ id: uuid(1), status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: 1200 } }] };
  const refusedPush = (message = 'mutationId was already used for a different envelope.') => (
    { kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload', message } }] });
  /** Sends one sale and gives the result, the bytes of every order push, and the body of every payment or close. */
  const sent = async (sale: OrderCreateEnvelope, queue: Record<string, Array<Response | undefined>> = {}, ledgerPayments = true) => {
    const { calls, transport } = store({ ledgerPayments, total: (sale.payload.totalMinor / 100).toFixed(2), queue });
    const result = await transport.send([sale]);
    return { result, pushes: calls.filter((call) => call.path === 'push/orders').map(({ body }) => JSON.stringify(body)),
      money: calls.filter((call) => call.path.startsWith('orders/')).map(({ body }) => body) };
  };
  /** The one push of a sale the store takes at once. */
  const pushOf = async (sale: OrderCreateEnvelope, ledgerPayments = true) => {
    const { result, pushes } = await sent(sale, {}, ledgerPayments);
    expect(result).toMatchObject({ results: [{ status: 'applied' }] });
    expect(pushes).toHaveLength(1);
    return pushes[0]!;
  };
  it('row 15: a sale the store holds with its session named, sent without, is pushed once more with it and paid', async () => {
    const { result, pushes, money } = await sent(plainSale, { 'push/orders': [otherEnvelope()] });
    expect(result).toEqual(appliedTwelve);
    expect(pushes).toEqual([await pushOf(plainSale), await pushOf(namedSale)]);
    expect(JSON.parse(pushes[0]!).payload.meta_data).toStrictEqual([uuidMeta]);
    expect(JSON.parse(pushes[1]!).payload.meta_data).toStrictEqual([uuidMeta, named]);
    expect(money).toStrictEqual([{ payment: fiveIn(sessionId), revision: 'r1' }, { payment: sevenInS2, revision: 'r2' }]);
  });
  it('row 15b: the payment the store then holds under S1 is replayed under S1, and the sale is applied', async () => {
    const { result, pushes, money } = await sent(plainSale, { 'push/orders': [otherEnvelope()],
      [path]: [held(fiveIn(s1)), json(200, { payment: { amount: '5.00' }, revision: 'r2' }), json(200, { payment: { amount: '7.00' }, revision: 'r3' })] });
    expect(result).toEqual(appliedTwelve);
    expect(pushes).toEqual([await pushOf(plainSale), await pushOf(namedSale)]);
    expect(money).toStrictEqual([{ payment: fiveIn(sessionId), revision: 'r1' }, { payment: fiveIn(s1), revision: 'r1' }, { payment: sevenInS2, revision: 'r2' }]);
  });
  it('row 16: a sale the store holds without its session named, sent with it, is pushed once more without and paid', async () => {
    const { result, pushes, money } = await sent(namedSale, { 'push/orders': [otherEnvelope()] });
    expect(result).toEqual(appliedTwelve);
    expect(pushes).toEqual([await pushOf(namedSale), await pushOf(plainSale)]);
    expect(money).toStrictEqual([{ payment: fiveIn(s1), revision: 'r1' }, { payment: sevenInS2, revision: 'r2' }]);
  });
  it.each([['without', plainSale, namedSale], ['with', namedSale, plainSale]])(
    'row 17: a sale sent %s its session named and refused in both forms is rejected, with no third push and no payment', async (_, sale, other) => {
      const { result, pushes, money } = await sent(sale, { 'push/orders': [otherEnvelope(), otherEnvelope()] });
      expect(result).toEqual(refusedPush());
      expect(pushes).toEqual([await pushOf(sale), await pushOf(other)]);
      expect(money).toEqual([]);
    });
  const free = order([], 0);
  it.each([
    ['row 18: a sale with a payment counted in no session', paidWith(plainSale, { ...five!, noSession: true }, seven!), true],
    ['row 19: a sale without a session', paidWith(twelve, { ...five!, sessionId: s1 }, seven!), true],
    ['row 19: a free sale', { ...free, payload: { ...free.payload, sessionId } }, true],
    ['row 19: a sale to a store without the ledger', visiting, false],
  ])('%s is rejected after one push', async (_, sale, ledgerPayments) => {
    const { result, pushes, money } = await sent(sale, { 'push/orders': [otherEnvelope()] }, ledgerPayments);
    expect(result).toEqual(refusedPush());
    expect(pushes).toEqual([await pushOf(sale, ledgerPayments)]);
    expect(money).toEqual([]);
  });
  it('row 20: no answer to the second push retries the sale', async () => {
    const { result, pushes, money } = await sent(plainSale, { 'push/orders': [otherEnvelope(), Response.error()] });
    expect(result).toEqual({ kind: 'retry', reason: 'network' });
    expect(pushes).toEqual([await pushOf(plainSale), await pushOf(namedSale)]);
    expect(money).toEqual([]);
  });
  it.each([
    ['another code', () => json(422, { code: 'wcpos_status_not_pushable', message: 'Not pushable.' }), refusedPush('Not pushable.')],
    ['this code under another status', () => otherEnvelope(400), refusedPush()],
  ])('row 21: a push refused with %s is not sent again', async (_, answer, expected) => {
    const { result, pushes, money } = await sent(plainSale, { 'push/orders': [answer()] });
    expect(result).toEqual(expected);
    expect(pushes).toEqual([await pushOf(plainSale)]);
    expect(money).toEqual([]);
  });
  it('L1: a legacy store receives the unchanged push', async () => {
    const { calls, transport } = store({ version: '1.10.20' });
    expect(await transport.send([cashSale])).toEqual(applied);
    expect(calls).toStrictEqual([{ path: 'site', body: undefined }, { path: 'push/orders', body: {
      mutationId: uuid(1), operation: 'create', collection: 'orders', recordId: uuid(3), baseRevision: null,
      payload: { status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_cash', payment_method_title: 'Cash',
        line_items: [line], meta_data: [{ key: '_woocommerce_pos_uuid', value: uuid(3) }] },
    } }]);
  });
});

// `/status` answers what the released plugin 2.0.11 sends: no `order_payments_list`.
describe('several payments on one order (#3500)', () => {
  const path = 'orders/115/payments';
  const cashPart: Payment = { clientPaymentId: uuid(5), method: 'cash', amountMinor: 100 };
  const cardPart: Payment = { clientPaymentId: uuid(6), method: 'external', amountMinor: 200 };
  const sale = () => order([cashPart, cardPart]);
  const cashRecord = { path, body: { payment: { id: uuid(5), method_id: 'pos_cash', amount: '1.00', currency: 'EUR' }, revision: 'r1' } };
  const cardRecord = { path, body: { payment: { id: uuid(6), method_id: 'pos_card', amount: '2.00', currency: 'EUR' }, revision: 'r2' } };
  const refused = { kind: 'results', results: [{ id: uuid(1), status: 'rejected',
    error: { code: 'invalid_payload', message: 'WooCommerce orders take one payment.' } }] };
  const paths = (calls: Array<{ path: string }>) => calls.map((call) => call.path);

  it('S1 a 2.0.11 store by /site takes cash and card: one push, one record per payment in order, no status read', async () => {
    const { calls, transport } = store({ version: '2.0.11' });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(paths(calls)).toEqual(['site', 'stores', 'push/orders', path, path]);
    expect(calls.slice(3)).toStrictEqual([cashRecord, cardRecord]);
  });
  it('S2 two cash payments each carry their own tendered amount', async () => {
    const { calls, transport } = store({ version: '2.0.11' });
    expect(await transport.send([order([{ ...cashPart, tenderedMinor: 100, changeMinor: 0 },
      { ...cardPart, method: 'cash', tenderedMinor: 500, changeMinor: 300 }])])).toEqual(applied);
    expect(paths(calls)).toEqual(['site', 'stores', 'push/orders', path, path]);
    expect(calls.slice(3).map(({ body }) => body.payment)).toStrictEqual([
      { id: uuid(5), method_id: 'pos_cash', amount: '1.00', currency: 'EUR', tendered: '1.00' },
      { id: uuid(6), method_id: 'pos_cash', amount: '2.00', currency: 'EUR', tendered: '5.00' }]);
  });
  it('S3 ledgerPayments true takes cash and card with no status and no site read', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(paths(calls)).toEqual(['stores', 'push/orders', path, path]);
    expect(calls.slice(2)).toStrictEqual([cashRecord, cardRecord]);
  });
  it.each([[403, 'rest_forbidden'], [500, 'internal_server_error']])('S4 a 2.0.11 store whose status answers %i takes cash and card', async (status, code) => {
    const { calls, transport } = store({ version: '2.0.11', queue: { status: [json(status, { code })] } });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(paths(calls)).toEqual(['site', 'stores', 'push/orders', path, path]);
  });
  it('S5 acceptsPaymentsList false refuses on a 2.0.11 store with no status read and no push', async () => {
    const { calls, transport } = store({ version: '2.0.11', acceptsPaymentsList: false });
    expect(await transport.send([sale()])).toEqual(refused);
    expect(paths(calls)).toEqual(['site']);
  });
  it('S6 a 1.10.20 store without the list word refuses after one status read, with no push', async () => {
    const { calls, transport } = store({ version: '1.10.20', queue: { status: [json(200, {})] } });
    expect(await transport.send([sale()])).toEqual(refused);
    expect(paths(calls)).toEqual(['site', 'status']);
  });
  it('S7 a 1.10.20 store with the list word takes one push with the list in order meta and no record', async () => {
    const { calls, transport } = store({ version: '1.10.20', queue: { status: [json(200, { capabilities: ['order_payments_list'] })] } });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(paths(calls)).toEqual(['site', 'status', 'push/orders']);
    expect(calls[2].body.payload).toMatchObject({ status: 'completed', set_paid: true, payment_method: 'pos_card' });
    expect(calls[2].body.payload.meta_data).toEqual([{ key: '_woocommerce_pos_uuid', value: uuid(3) }, { key: '_woocommerce_pos_payments',
      value: '[{"method":"pos_cash","title":"Cash","amount":"1.00"},{"method":"pos_card","title":"Card","amount":"2.00"}]' }]);
  });
  it('S8 ledgerPayments false refuses even when /site would say 2.0.11: the option decides the lane', async () => {
    const { calls, transport } = store({ version: '2.0.11', ledgerPayments: false });
    expect(await transport.send([sale()])).toEqual(refused);
    expect(paths(calls)).toEqual(['status']);
  });
  it('S9 one payment on a 2.0.11 store sends the same requests as before', async () => {
    const { calls, transport } = store({ version: '2.0.11' });
    expect(await transport.send([order()])).toEqual(applied);
    expect(calls).toStrictEqual([{ path: 'site', body: undefined }, { path: 'push/orders', body: {
      mutationId: uuid(1), operation: 'create', collection: 'orders', recordId: uuid(3), baseRevision: null,
      payload: { status: 'pending', currency: 'EUR', line_items: [line], meta_data: [{ key: '_woocommerce_pos_uuid', value: uuid(3) }] },
    } }, { path, body: { payment: { id: uuid(5), method_id: 'pos_cash', amount: '3.00', currency: 'EUR', tendered: '5.00' }, revision: 'r1' } }]);
  });
  it('S10 a lost answer to the second record: the sale sent again leaves two payments recorded, never three', async () => {
    const { calls, fetch, recorded, transport } = store({ version: '2.0.11' });
    const answer = fetch.getMockImplementation()!;
    // `lose` drops the first answer on a path; here the store acts on the second record and only its answer is lost.
    fetch.mockImplementation(async (url, init) => {
      const response = await answer(url, init);
      if (calls.at(-1)!.path === path && calls.filter((call) => call.path === path).length === 2) throw new TypeError('Failed to fetch');
      return response;
    });
    expect(await transport.send([sale()])).toEqual({ kind: 'retry', reason: 'network' });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(paths(calls)).toEqual(['site', 'stores', 'push/orders', path, path, 'stores', 'push/orders', path, path]);
    expect(calls[6].body).toStrictEqual(calls[2].body);
    expect(calls.slice(7).map(({ body }) => body.payment)).toStrictEqual([cashRecord.body.payment, cardRecord.body.payment]);
    expect(recorded).toEqual([{ id: uuid(5), revision: 'r2' }, { id: uuid(6), revision: 'r3' }]);
  });
});

describe('a split payment and the store price decimals (#3500)', () => {
  const path = 'orders/115/payments';
  const sale = (currency: string, ...amounts: number[]): OrderCreateEnvelope => {
    const envelope = order(amounts.map((amountMinor, i) => ({ clientPaymentId: uuid(5 + i), method: i ? 'external' : 'cash', amountMinor })), amounts.reduce((sum, amount) => sum + amount, 0));
    return { ...envelope, payload: { ...envelope.payload, currency } };
  };
  const at = (price_num_decimals: unknown, options: Parameters<typeof store>[0] = {}) =>
    store({ version: '2.0.11', currency: 'USD', total: '1000.00', stores: [{ price_num_decimals }], ...options });
  const paths = (calls: Array<{ path: string }>) => calls.map((call) => call.path);
  const amounts = (calls: ReturnType<typeof store>['calls']) => calls.filter((call) => call.path === path).map(({ body }) => body.payment.amount);
  const done = (totalMinor: number, displayId = '115') => ({ kind: 'results', results: [{ id: uuid(1), status: 'applied', serverRefs: { orderId: '115', displayId, totalMinor } }] });
  const refused = (step: string, amount: string) => ({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload', data: { storeCode: 'price_decimals' },
    message: `This store keeps payments in steps of ${step}, so it cannot take one of ${amount}. This send made no order. Raise the store's number of decimals for prices, then retry the sale.` } }] });
  const thirds = [33333, 33334, 33333];

  it.each([['T1', thirds, '333.33'], ['T2', [50050, 50050], '500.50']] as const)('%s US dollars at 0 decimals: %j is refused before the push', async (_row, parts, amount) => {
    const { calls, transport } = at(0, { total: amount === '500.50' ? '1001.00' : '1000.00' });
    expect(await transport.send([sale('USD', ...parts)])).toStrictEqual(refused('1.00', amount));
    expect(paths(calls)).toEqual(['site', 'stores']);
  });
  it('T18 the same sale sent again once the store keeps 2 decimals is applied, with every payment in full', async () => {
    // The first /stores answer is 0 decimals; every later one is 2.
    const { calls, recorded, transport } = at(2, { queue: { stores: [json(200, [{ price_num_decimals: 0 }])] } });
    const envelope = sale('USD', ...thirds);
    expect(await transport.send([envelope])).toStrictEqual(refused('1.00', '333.33'));
    expect(paths(calls)).toEqual(['site', 'stores']);
    expect(recorded).toEqual([]);
    expect(await transport.send([envelope])).toStrictEqual(done(100000));
    expect(paths(calls)).toEqual(['site', 'stores', 'stores', 'push/orders', path, path, path]);
    expect(amounts(calls)).toEqual(['333.33', '333.34', '333.33']);
    expect(recorded.map(({ id }) => id)).toEqual([uuid(5), uuid(6), uuid(7)]);
  });
  it('T3 US dollars at 0 decimals: a split in whole dollars is sent', async () => {
    const { calls, transport } = at(0);
    expect(await transport.send([sale('USD', 33300, 33300, 33400)])).toStrictEqual(done(100000));
    expect(paths(calls)).toEqual(['site', 'stores', 'push/orders', path, path, path]);
    expect(amounts(calls)).toEqual(['333.00', '333.00', '334.00']);
  });
  it('T4 US dollars at 1 decimal: a split in steps of 0.10 is sent, another is refused', async () => {
    const { calls, transport } = at(1);
    expect(await transport.send([sale('USD', 33335, 66665)])).toStrictEqual(refused('0.10', '333.35'));
    expect(paths(calls)).toEqual(['site', 'stores']);
    expect(await transport.send([sale('USD', 33330, 66670)])).toStrictEqual(done(100000));
    expect(amounts(calls)).toEqual(['333.30', '666.70']);
  });
  it.each([[[{ price_num_decimals: 2 }]], [[{ price_num_decimals: 3 }]], [[{}]], [[{ price_num_decimals: null }]], [[{ price_num_decimals: '0' }]],
    [[{ price_num_decimals: 1.5 }]], [[{ price_num_decimals: -1 }]], [[]]])('T5 US dollars and /stores %j: any split is sent', async (stores) => {
    const { calls, transport } = at(2, { stores });
    expect(await transport.send([sale('USD', ...thirds)])).toStrictEqual(done(100000));
    expect(amounts(calls)).toEqual(['333.33', '333.34', '333.33']);
  });
  it('T6 yen at 0 decimals: any split is sent', async () => {
    const { calls, transport } = at(0, { currency: 'JPY', total: '1000' });
    expect(await transport.send([sale('JPY', 333, 667)])).toStrictEqual(done(1000));
    expect(amounts(calls)).toEqual(['333', '667']);
  });
  it('T7 Kuwaiti dinars at 2 decimals: a split in steps of 0.010 is sent, another is refused', async () => {
    const { calls, transport } = at(2, { currency: 'KWD', total: '3.010' });
    expect(await transport.send([sale('KWD', 1005, 2000)])).toStrictEqual(refused('0.010', '1.005'));
    expect(paths(calls)).toEqual(['site', 'stores']);
    expect(await transport.send([sale('KWD', 1000, 2010)])).toStrictEqual(done(3010));
    expect(amounts(calls)).toEqual(['1.000', '2.010']);
  });
  it('T8 one payment of any amount is sent without a /stores read, whatever the store kept', async () => {
    const { calls, transport } = at(0, { total: '333.33' });
    expect(await transport.send([sale('USD', 33333)])).toStrictEqual(done(33333));
    expect(paths(calls)).toEqual(['site', 'push/orders', path]);
  });
  it('T9 a 1.10.20 store with the list word takes one push with the list, without a /stores read', async () => {
    const { calls, transport } = at(0, { version: '1.10.20', queue: { status: [json(200, { capabilities: ['order_payments_list'] })] } });
    expect(await transport.send([sale('USD', 33333, 66667)])).toStrictEqual(done(100000));
    expect(paths(calls)).toEqual(['site', 'status', 'push/orders']);
    expect(calls[2].body.payload.meta_data[1]).toEqual({ key: '_woocommerce_pos_payments',
      value: '[{"method":"pos_cash","title":"Cash","amount":"333.33"},{"method":"pos_card","title":"Card","amount":"666.67"}]' });
  });
  it.each([
    ['HTTP 500', () => ({ queue: { stores: [json(500, {}, { 'Retry-After': '7' })] } }), { reason: 'store_decimals_unknown', retryAfterMs: 7000 }],
    ['no list', () => ({ queue: { stores: [json(200, { price_num_decimals: 0 })] } }), { reason: 'store_decimals_unknown' }],
    ['network', () => ({ lose: { stores: 1 } }), { reason: 'network' }],
  ])('T10 /stores failed (%s): retry, with nothing written; the next send reads it again', async (_name, options, expected) => {
    const { calls, transport } = at(2, options());
    expect(await transport.send([sale('USD', ...thirds)])).toStrictEqual({ kind: 'retry', ...expected });
    expect(paths(calls)).toEqual(['site', 'stores']);
    expect(await transport.send([sale('USD', ...thirds)])).toStrictEqual(done(100000));
  });
  it('T10 /stores failed after an earlier sale in the same send: that sale keeps its result', async () => {
    const { calls, transport } = at(2, { queue: { stores: [json(500, {})] } });
    expect(await transport.send([sale('USD', 100000), sale('USD', ...thirds)])).toStrictEqual(done(100000));
    expect(paths(calls)).toEqual(['site', 'push/orders', path, 'stores']);
  });
  it.each([[401, 'rest_not_logged_in'], [403, 'rest_forbidden']])('T11 /stores answers %i %s: unauthorized, with nothing written', async (status, code) => {
    const { calls, transport } = at(2, { queue: { stores: [json(status, { code })] } });
    expect(await transport.send([sale('USD', ...thirds)])).toStrictEqual({ kind: 'unauthorized' });
    expect(paths(calls)).toEqual(['site', 'stores']);
  });
  it('T12 two split sales in one send read /stores once, and the sale after a refused one is sent', async () => {
    const { calls, transport } = at(0);
    expect(await transport.send([sale('USD', ...thirds), sale('USD', 40000, 60000)])).toStrictEqual({ kind: 'results', results: [
      ...refused('1.00', '333.33').results, ...done(100000).results] });
    expect(paths(calls)).toEqual(['site', 'stores', 'push/orders', path, path]);
  });
  it('T13 the store kept less than was sent: refused, naming the order and what it kept', async () => {
    const { calls, transport } = at(2, { number: '1001', kept: () => '333' });
    expect(await transport.send([sale('USD', ...thirds)])).toStrictEqual({ kind: 'results', results: [{ id: uuid(1), status: 'rejected', error: { code: 'invalid_payload',
      message: 'WooCommerce order #1001 was created and its payments were recorded as 999.00 of 1000.00: the store rounded them.',
      data: { orderId: '115', displayId: '1001', storeCode: 'payments_short', recorded: 3, recordedMinor: 99900 } } }] });
    expect(amounts(calls)).toHaveLength(3);
  });
  // Intended: the store answered that it recorded the payment, it only did not say how much it kept. Refusing would tell the
  // cashier that a paid sale is short, and the store's decimals were already checked before the order was made.
  it.each<[string, (amount: string) => unknown]>([['absent', () => undefined], ['null', () => null], ['a number', () => 333], ['empty', () => ''], ['not a decimal', () => '333,00'],
    ['absent on one payment only', (amount) => amount === '333.34' ? undefined : '333']])('T14 payment.amount %s: applied', async (_name, kept) => {
    expect(await at(2, { kept }).transport.send([sale('USD', ...thirds)])).toStrictEqual(done(100000));
  });
  it('T15 the second record answers a lock, then a 503, then a stale revision: retry, retry, resent once', async () => {
    const { calls, transport } = at(0, { queue: { [path]: [undefined, json(409, { code: 'wcpos_payment_locked' }), undefined, json(503, {}), undefined,
      json(409, { code: 'wcpos_revision_stale', data: { currentRevision: 'r7' } }), json(200, { payment: { id: uuid(6), amount: '600' }, revision: 'r8' })] } });
    const send = () => transport.send([sale('USD', 40000, 60000)]);
    expect(await send()).toStrictEqual({ kind: 'retry', reason: 'wcpos_payment_locked' });
    expect(await send()).toStrictEqual({ kind: 'retry', reason: 'status_503' });
    expect(await send()).toStrictEqual(done(100000));
    const records = calls.filter((call) => call.path === path);
    expect(records.map(({ body }) => [body.payment.id, body.revision])).toEqual([[uuid(5), 'r1'], [uuid(6), 'r2'], [uuid(5), 'r2'], [uuid(6), 'r2'],
      [uuid(5), 'r2'], [uuid(6), 'r2'], [uuid(6), 'r7']]);
  });
  it.each([[400, 0], [400, 1], [422, 0]])('T16 a %i wcpos_order_unreadable after %i records is retried', async (status, before) => {
    const { transport } = at(0, { queue: { [path]: [...Array<undefined>(before).fill(undefined), json(status, { code: 'wcpos_order_unreadable' })] } });
    expect(await transport.send([sale('USD', 40000, 60000)])).toStrictEqual({ kind: 'retry', reason: 'wcpos_order_unreadable' });
    expect(await transport.send([sale('USD', 40000, 60000)])).toStrictEqual(done(100000));
  });
  it.each([[1, uuid(5)], [2, uuid(6)]])('T19 record %i was kept, only the answer was wcpos_order_unreadable: sent again, no payment is kept twice', async (nth, id) => {
    const { calls, fetch, recorded, transport } = at(0);
    const answer = fetch.getMockImplementation()!;
    // The store acts on the record and then cannot read the order back for its answer.
    let unread = 0;
    fetch.mockImplementation(async (url, init) => {
      const response = await answer(url, init);
      if (unread || calls.at(-1)!.path !== path || calls.filter((call) => call.path === path).length !== nth) return response;
      unread += 1;
      return json(400, { code: 'wcpos_order_unreadable' });
    });
    expect(await transport.send([sale('USD', 40000, 60000)])).toStrictEqual({ kind: 'retry', reason: 'wcpos_order_unreadable' });
    expect(recorded.at(-1)).toMatchObject({ id });
    expect(recorded).toHaveLength(nth);
    expect(await transport.send([sale('USD', 40000, 60000)])).toStrictEqual(done(100000));
    expect(recorded.map((payment) => payment.id)).toEqual([uuid(5), uuid(6)]);
    const sent = calls.filter((call) => call.path === path).map(({ body }) => body.payment);
    expect(sent.slice(nth)).toStrictEqual([sent[0], sent.at(-1)]);
    expect(sent[nth - 1]).toStrictEqual(sent[2 * nth - 1]);
  });
  it.each(['0', '400', '5000'])('T17 sent again after a lost answer and a refund (order.paid %s): applied by the payment amounts', async (paid) => {
    const replay = (id: string, amount: string) => json(200, { payment: { id, status: 'refunded', amount }, order: { paid, balance: '1000' }, revision: 'r3' });
    const { transport } = at(0, { lose: { [path]: 1 }, queue: { [path]: [undefined, replay(uuid(5), '400'), replay(uuid(6), '600')] } });
    expect(await transport.send([sale('USD', 40000, 60000)])).toStrictEqual({ kind: 'retry', reason: 'network' });
    expect(await transport.send([sale('USD', 40000, 60000)])).toStrictEqual(done(100000));
  });
});

describe('an unreadable /site', () => {
  it('W1: a 404 /site is retry status_404 each time, with no push; a readable /site then pushes', async () => {
    const { calls, transport } = store({ queue: { site: [json(404, { code: 'rest_no_route' }), json(404, {}), json(404, {})] } });
    for (let i = 0; i < 3; i += 1) expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'status_404' });
    expect(await transport.send([order()])).toEqual(applied);
    expect(calls.map(({ path }) => path)).toEqual(['site', 'site', 'site', 'site', 'push/orders', 'orders/115/payments']);
  });
  it('W2: no answer from /site is retry network, with no push', async () => {
    const { calls, transport } = store({ lose: { site: 1 } });
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'network' });
    expect(calls.map(({ path }) => path)).toEqual(['site']);
  });
  it('W3: a 503 /site is retry status_503 honouring Retry-After', async () => {
    const { calls, transport } = store({ queue: { site: [json(503, {}, { 'Retry-After': '30' })] } });
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'status_503', retryAfterMs: 30000 });
    expect(calls.map(({ path }) => path)).toEqual(['site']);
  });
  it('W4: a 2xx /site without a version stays store_version_unknown, with no retryAfterMs', async () => {
    const { calls, transport } = store({ queue: { site: [json(200, {}, { 'Retry-After': '30' })] } });
    expect(await transport.send([order()])).toStrictEqual({ kind: 'retry', reason: 'store_version_unknown' });
    expect(calls.map(({ path }) => path)).toEqual(['site']);
  });
  it('W5: an expired token on a new transport asks for sign-in rather than retrying', async () => {
    const { calls, transport } = store({ queue: { site: [json(401, { code: 'rest_not_logged_in' }), json(401, { code: 'rest_not_logged_in' })] } });
    for (let i = 0; i < 2; i += 1) expect(await transport.send([order()])).toStrictEqual({ kind: 'unauthorized' });
    expect(calls.map(({ path }) => path)).toEqual(['site', 'site']);
    expect(await transport.send([order()])).toEqual(applied);
    expect(calls.map(({ path }) => path)).toEqual(['site', 'site', 'site', 'push/orders', 'orders/115/payments']);
  });
  it('W6: a 403 rest_forbidden /site is unauthorized', async () => {
    const { calls, transport } = store({ queue: { site: [json(403, { code: 'rest_forbidden' })] } });
    expect(await transport.send([order()])).toStrictEqual({ kind: 'unauthorized' });
    expect(calls.map(({ path }) => path)).toEqual(['site']);
  });
  it('W7: a 403 /site with another code stays retry status_403', async () => {
    const { calls, transport } = store({ queue: { site: [json(403, { code: 'some_waf_block' })] } });
    expect(await transport.send([order()])).toStrictEqual({ kind: 'retry', reason: 'status_403' });
    expect(calls.map(({ path }) => path)).toEqual(['site']);
  });
});
