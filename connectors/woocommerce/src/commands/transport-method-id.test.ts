import { describe, expect, it, vi } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { createWooCommandTransport, wooRecordMethods } from '../index';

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
// `undefined` entry lets that call through). A `payments` call whose payment.id was already recorded is a replay: 200 with
// the revision stored for that id, whatever revision it carries, and the revision does not advance (Ledger.php:585-595,
// Command_Log.php:93-124). `lose` counts answers per path that the store acts on and the client never receives.
function store({ version = '2.0.4' as unknown, ledgerPayments = undefined as boolean | undefined, total = '3.000000', number = '115',
  queue = {} as Record<string, Array<Response | undefined>>, lose = {} as Record<string, number> } = {}) {
  let revision = 1;
  const calls: Array<{ path: string; body?: ReturnType<typeof JSON.parse> }> = [];
  const recorded: Array<{ id: string; revision: string }> = [];
  const answer = (path: string, body: ReturnType<typeof JSON.parse>): Response => {
    const queued = queue[path]?.shift();
    if (queued) return queued;
    if (path === 'status') return json(200, { capabilities: ['products_id_fast_path', 'order_cashier_reassignment', 'order_sale_day_correction', 'tender_correction'] });
    if (path === 'site') return json(200, { wcpos_version: version });
    if (path === 'push/orders') return json(201, { document: { id: 115, number, total }, currentRevision: `r${revision}` });
    if (typeof body?.revision !== 'string' || !body.revision) return json(428, { code: 'wcpos_revision_required' });
    if (path.endsWith('/close') && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.command_id)) return json(400, { code: 'rest_invalid_param' });
    const replayed = path.endsWith('/payments') ? recorded.find(({ id }) => id === body.payment?.id) : undefined;
    if (replayed) return json(200, { payment: { id: replayed.id, status: 'captured' }, revision: replayed.revision });
    if (body.revision !== `r${revision}`) return json(409, { code: 'wcpos_revision_stale', data: { status: 409, currentRevision: `r${revision}` } });
    revision += 1;
    if (path.endsWith('/payments')) recorded.push({ id: body.payment?.id, revision: `r${revision}` });
    return json(200, { payment: { id: body.payment?.id, status: 'captured' }, revision: `r${revision}` });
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
  const transport = createWooCommandTransport({ baseUrl, fetch, getHeaders: () => ({ 'X-WCPOS': '1' }), acceptsPaymentsList: true,
    ...(ledgerPayments === undefined ? {} : { ledgerPayments }) });
  return { calls, fetch, transport, recorded, revision: () => `r${revision}` };
}
const applied = { kind: 'results', results: [{ id: uuid(1), status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: 300 } }] };
const line = { product_id: 80, quantity: 1, subtotal: '3.00', total: '3.00' };

describe('wooRecordMethods', () => {
  it('uses capture capabilities over top-level capabilities for offline recording', () => {
    const methods = wooRecordMethods({ methods: [
      { id: 'cheque', kind: 'other', capture: { mode: 'webview', capabilities: { offline: 'record' } }, capabilities: { offline: 'none' } },
      { id: 'stripe', kind: 'card', capture: { mode: 'webview', capabilities: { offline: 'none' } }, capabilities: { offline: 'record' } },
    ] });
    expect(methods.get('cheque')).toEqual({ tendered: false });
    expect(methods.has('stripe')).toBe(false);
  });

  it('uses capture capabilities over top-level capabilities for cash change', () => {
    const methods = wooRecordMethods({ methods: [
      { id: 'till_cash', kind: 'cash', capture: { mode: 'manual', capabilities: { change: false } }, capabilities: { change: true } },
      { id: 'drawer', kind: 'cash', capture: { mode: 'manual', capabilities: { change: true } }, capabilities: { change: false } },
    ] });
    expect(methods.get('till_cash')).toEqual({ tendered: false });
    expect(methods.get('drawer')).toEqual({ tendered: true });
  });

  it('falls back to top-level capabilities when capture capabilities are absent', () => {
    const methods = wooRecordMethods({ methods: [{ id: 'cheque', kind: 'other', capture: { mode: 'webview' }, capabilities: { offline: 'queue' } }] });
    expect(methods.get('cheque')).toEqual({ tendered: false });
  });

  it('returns an empty map for malformed bodies or rows', () => {
    for (const body of [null, {}, { methods: 'x' }, { methods: [null, { id: '', capture: { mode: 'manual' } }, { id: 'x' }] }]) {
      expect(wooRecordMethods(body)).toEqual(new Map());
    }
  });
});

describe('WCPOS ledger payment method ids', () => {
  const card: Payment = { clientPaymentId: uuid(5), method: 'external', methodId: 'bacs', amountMinor: 300 };
  const sale = () => ({ ...order([card]), version: 10 as const });
  const listed = (mode: string) => json(200, { methods: [{ id: 'bacs', capture: { mode } }] });

  it('reads payment-methods once before pushing and records a manual bacs payment', async () => {
    const { calls, fetch, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [listed('manual')] } });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(calls.map(({ path }) => path)).toEqual(['payment-methods', 'push/orders', 'orders/115/payments']);
    expect(fetch.mock.calls[0][1]?.method).toBe('GET');
    expect(calls[2].body.payment.method_id).toBe('bacs');
  });

  it('records pos_card for a webview method', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [listed('webview')] } });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(calls.at(-1)?.body.payment.method_id).toBe('pos_card');
  });

  it('keeps the pos_cash body without reading methods', async () => {
    const { calls, transport } = store({ ledgerPayments: true });
    const cash = { ...order().payload.payments[0], methodId: 'pos_cash' };
    expect(await transport.send([{ ...order([cash]), version: 10 }])).toEqual(applied);
    expect(calls.map(({ path }) => path)).toEqual(['push/orders', 'orders/115/payments']);
    expect(calls[1].body.payment).toEqual({ id: uuid(5), method_id: 'pos_cash', amount: '3.00', currency: 'EUR', tendered: '5.00' });
  });

  it('retries a failed methods read before pushing the order', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [json(500, {})] } });
    expect(await transport.send([sale()])).toEqual({ kind: 'retry', reason: 'payment_methods_unknown' });
    expect(calls.map(({ path }) => path)).toEqual(['payment-methods']);
  });

  it('falls back when the methods read returns 404', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [json(404, {})] } });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(calls.at(-1)?.body.payment.method_id).toBe('pos_card');
  });

  it.each([
    ['is not JSON', new Response('not JSON')],
    ['has no methods array', json(200, {})],
  ] as const)('retries when the methods answer %s', async (_description, response) => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [response] } });
    expect(await transport.send([sale()])).toEqual({ kind: 'retry', reason: 'payment_methods_unknown' });
    expect(calls.map(({ path }) => path)).toEqual(['payment-methods']);
  });

  it('retries when the methods read aborts even if its body is valid', async () => {
    vi.useFakeTimers();
    try {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [new Response(readable)] } });
      const outcome = transport.send([sale()]);
      await vi.runAllTimersAsync();
      const writer = writable.getWriter();
      await writer.write(new TextEncoder().encode('{"methods":[]}'));
      await writer.close();
      expect(await outcome).toEqual({ kind: 'retry', reason: 'payment_methods_unknown' });
      expect(calls.map(({ path }) => path)).toEqual(['payment-methods']);
    } finally { vi.useRealTimers(); }
  });

  it('returns only the applied order when the next methods read fails', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [json(500, {})] } });
    const cash = { ...order().payload.payments[0], methodId: 'pos_cash' };
    const second = sale();
    expect(await transport.send([{ ...order([cash]), version: 10 }, { ...second, id: uuid(6), payload: { ...second.payload,
      clientOrderId: uuid(7), payments: [{ ...card, clientPaymentId: uuid(8) }] } }])).toEqual(applied);
    expect(calls.map(({ path }) => path)).toEqual(['push/orders', 'orders/115/payments', 'payment-methods']);
  });

  it('retries when the methods read returns a 403 with another code', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [json(403, { code: 'some_other' })] } });
    expect(await transport.send([sale()])).toEqual({ kind: 'retry', reason: 'payment_methods_unknown' });
    expect(calls.map(({ path }) => path)).toEqual(['payment-methods']);
  });

  it('returns unauthorized when the methods read returns a rest_forbidden 403', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [json(403, { code: 'rest_forbidden' })] } });
    expect(await transport.send([sale()])).toEqual({ kind: 'unauthorized' });
    expect(calls.map(({ path }) => path)).toEqual(['payment-methods']);
  });

  it('returns unauthorized when the methods read returns 401', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [json(401, {})] } });
    expect(await transport.send([sale()])).toEqual({ kind: 'unauthorized' });
    expect(calls.map(({ path }) => path)).toEqual(['payment-methods']);
  });

  it('reuses one methods read for two orders in a batch', async () => {
    const { calls, transport } = store({ ledgerPayments: true, queue: { 'payment-methods': [listed('manual')] } });
    const second = sale();
    expect(await transport.send([sale(), { ...second, id: uuid(6), payload: { ...second.payload, clientOrderId: uuid(7),
      payments: [{ ...card, clientPaymentId: uuid(8) }] } }])).toMatchObject({ results: [{ status: 'applied' }, { status: 'applied' }] });
    expect(calls.filter(({ path }) => path === 'payment-methods')).toHaveLength(1);
    expect(calls.filter(({ path }) => path.endsWith('/payments')).map(({ body }) => body.payment.method_id)).toEqual(['bacs', 'bacs']);
  });

  it('leaves the 1.10.x push unchanged without reading methods', async () => {
    const { calls, transport } = store({ version: '1.10.20' });
    expect(await transport.send([sale()])).toEqual(applied);
    expect(calls.map(({ path }) => path)).toEqual(['site', 'push/orders']);
    expect(calls[1].body.payload).toEqual({ status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_card',
      payment_method_title: 'Card', line_items: [line], meta_data: [{ key: '_woocommerce_pos_uuid', value: uuid(3) }] });
  });
});
