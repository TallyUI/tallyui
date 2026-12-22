import { describe, expect, it } from 'vitest';
import type { OrderRefundEnvelope, OrderRefundPayload } from '@tallyui/core';
import { createWooRefundTransport, wooRefundToStore } from '../index';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const page = (n: number) => `GET ${baseUrl}/refunds?parent=11&per_page=100&dp=6&page=${n}`;
const getOrder = `GET ${baseUrl}/orders?include=11&per_page=1&dp=6`;
const createdAt = '2026-12-22T10:00:00Z', created = Date.parse(createdAt);
const minute = 60_000, hour = 60 * minute;
const iso = (offset: number) => new Date(created + offset).toISOString();
const early = { time: hour, sent: 50 * minute }, late = { time: 25 * hour + 1, sent: 0 };
const absent = { kind: 'absent' };
const unknown = { kind: 'unknown', reason: expect.stringMatching(/^[a-z]+(_[a-z]+)*$/) };
const released = { kind: 'released', error: { code: 'refund_released',
  message: 'The store has no record of this refund. Check the order in WooCommerce, then start a new refund.' } };

const payment = { id: 'p1', method_id: 'pos_card', amount: '12.00', status: 'captured' };
const ledger = (payments: unknown) => [{ key: '_wcpos_payments', value: { schema: 1, payments } }];
const withRefunds = (refunds: unknown) => ({ meta_data: ledger([{ ...payment, refunds }]) });
const entry = { id: '90', amount: '3.00', status: 'succeeded', provider_ref: 'ref' };
const refund = { id: 90, parent_id: 11, amount: '3.000000', date_created_gmt: '2026-12-22T10:05:00' };
const same = { ...refund, amount: '12.000000' };
const hundred = Array.from({ length: 100 }, (_, i) => ({ ...refund, id: 100 + i }));
const order = { id: 11, currency: 'USD', date_created_gmt: '2026-12-20T10:00:00', total: '12', total_tax: '0',
  discount_total: '0', discount_tax: '0', refunds: [], payment_method: 'pos_card', meta_data: ledger([payment]),
  line_items: [{ id: 41, quantity: 1, subtotal: '12', subtotal_tax: '0', total: '12', total_tax: '0', taxes: [] }] };

async function stored(destination: OrderRefundPayload['destination'] = 'original_method', noPayments = false) {
  const id = '019965af-0000-7000-8000-000000000003';
  const payload: OrderRefundPayload = {
    orderId: '11', clientRefundId: id, createdAt, registerId: 'r', sessionId: 's',
    lines: [{ orderLineId: '41', quantity: 1, restock: false }], shippingMinor: 0, adjustmentMinor: 0,
    totalMinor: 1200, destination, reason: 'Damaged',
  };
  const initial = noPayments ? { ...order, meta_data: [] } : order;
  const fetch: typeof globalThis.fetch = async url => Response.json(String(url).includes('orders?') ? [initial] : []);
  const wire = await wooRefundToStore({ baseUrl, connectorId: 'woocommerce', headers: {}, fetch }, payload, { currency: 'USD' });
  const envelope: OrderRefundEnvelope = { id, type: 'order.refund', version: 1, createdAt, deviceId: 'd', attempt: 1, payload };
  return { ...envelope, wire };
}

type Options = {
  rows?: Record<string, unknown>[];
  order?: Record<string, unknown> | null;
  pages?: string;
  destination?: OrderRefundPayload['destination'];
  noPayments?: boolean;
  failure?: [number, number | 'network' | 'timeout' | 'text'];
  envelope?: Record<string, unknown>;
  lastSentAt?: string;
  now?: () => number;
};

async function read(at: typeof early, options: Options = {}) {
  const { rows = [], pages, failure } = options;
  const envelope = { ...await stored(options.destination, options.noPayments), ...options.envelope };
  const current = { ...order, refunds: rows.map(row => ({ id: String(row.id) })), ...options.order };
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const n = calls.push(`${init?.method} ${url}`) - 1;
    const fault = failure?.[0] === n ? failure[1] : undefined;
    if (fault === 'network') throw new Error('Offline');
    if (fault === 'timeout') return new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')));
    });
    if (fault === 'text') return new Response('not json');
    if (calls[n] === getOrder) return Response.json(options.order === null ? [] : [current], { status: fault });
    if (calls[n] !== page(n + 1) || n >= 10) throw new Error('Unexpected request');
    return Response.json(rows.slice(100 * n, 100 * (n + 1)), { status: fault, headers: pages ? { 'X-WP-TotalPages': pages } : {} });
  };
  let clockAfter = -1;
  const now = () => {
    clockAfter = calls.length;
    return options.now ? options.now() : created + at.time;
  };
  const transport = createWooRefundTransport({ baseUrl, getHeaders: () => ({}), fetch, now, timeoutMs: 20 });
  const result = await transport.readRefund({ envelope, lastSentAt: options.lastSentAt ?? iso(at.sent) });
  return { result, calls, clockAfter };
}

it('W1 reads the refunds then the order before checking the clock', async () => {
  expect(await read(early)).toEqual({ result: absent, calls: [page(1), getOrder], clockAfter: 2 });
});

it.each([
  ['W2 under five minutes', hour, 55 * minute + 1, unknown],
  ['W2 exactly five minutes', hour, 55 * minute, absent],
  ['W3 just before 23 hours', 23 * hour - 1, early.sent, absent],
  ['W3 exactly 23 hours', 23 * hour, early.sent, unknown],
  ['W4 exactly 25 hours', 25 * hour, 0, unknown],
  ['W4 just after 25 hours', late.time, 0, released],
  ['W5 ten hours after the last send', 30 * hour, 20 * hour, unknown],
  ['W5 just over 25 hours after the last send', 45 * hour + 1, 20 * hour, released],
] as const)('%s', async (_title, time, sent, expected) => {
  expect((await read({ time, sent })).result).toEqual(expected);
});

it('W8 a matching amount from 25 hours earlier does not block a resend', async () => {
  expect((await read(early, { rows: [{ ...same, date_created_gmt: iso(-25 * hour) }] })).result).toEqual(absent);
});

it.each(['succeeded', 'failed'])('W9 a different amount with a %s ledger entry', async status => {
  const result = await read(early, { rows: [refund], order: withRefunds([{ ...entry, status }]) });
  expect(result.result).toEqual(absent);
});

describe.each([early, late])('at C + $time ms', at => {
  it.each([
    ['W6 later', same],
    ['W6 later with a negative amount', { ...same, amount: '-12.000000' }],
    ['W7 one hour earlier', { ...same, date_created_gmt: iso(-hour) }],
    ['W7 exactly 24 hours earlier', { ...same, date_created_gmt: iso(-24 * hour) }],
  ] as const)('%s', async (_title, row) => {
    expect((await read(at, { rows: [row] })).result).toEqual(unknown);
  });

  it('W10 a pending entry blocks even with its refund in the list', async () => {
    const order = withRefunds([{ ...entry, status: 'pending' }]);
    expect((await read(at, { rows: [refund], order })).result).toEqual(unknown);
  });

  it.each(['succeeded', 'failed'])('W11 missing refund for a %s entry', async status => {
    const order = withRefunds([{ ...entry, status, id: '91' }]);
    expect((await read(at, { rows: [refund], order })).result).toEqual(unknown);
  });

  it('W12 a matching refund on page two', async () => {
    const { result, calls } = await read(at, { rows: [...hundred, same], pages: '2' });
    expect(calls).toEqual([page(1), page(2), getOrder]);
    expect(result).toEqual(unknown);
  });

  it.each([
    ['order only', [], [{ id: 90 }]],
    ['list only', [refund], []],
    ['different ids', [refund], [{ id: 91 }]],
    ['duplicate list id', [refund, refund], [{ id: 90 }]],
    ['duplicate order id', [refund, { ...refund, id: 91 }], [{ id: 90 }, { id: 90 }]],
  ] as const)('W13 %s', async (_title, rows, refunds) => {
    expect((await read(at, { rows: [...rows], order: { refunds } })).result).toEqual(unknown);
  });

  it.each([['missing', []], ['empty', ledger([])]] as const)('W14 original method with %s ledger', async (_title, meta_data) => {
    expect((await read(at, { order: { meta_data } })).result).toEqual(unknown);
  });

  it.each([['missing', []], ['empty', ledger([])]] as const)('W15 cash with %s ledger', async (_title, meta_data) => {
    const result = await read(at, { destination: 'cash', noPayments: true, order: { meta_data } });
    expect(result.result).toEqual(at.time === early.time ? absent : released);
  });

  it('W16 the stored wire had no payments even though the order now has one', async () => {
    expect((await read(at, { noPayments: true })).result).toEqual(unknown);
  });

  it.each([
    ['schema', { meta_data: [{ key: '_wcpos_payments', value: { schema: 2, payments: [payment] } }] }],
    ['payments', { meta_data: ledger({}) }],
    ['duplicate record', { meta_data: [...ledger([payment]), ...ledger([payment])] }],
    ['payment', { meta_data: ledger([null]) }],
    ['payment id', { meta_data: ledger([{ ...payment, id: '' }]) }],
    ['duplicate payment', { meta_data: ledger([payment, payment]) }],
    ['method', { meta_data: ledger([{ ...payment, method_id: null }]) }],
    ['refunds', withRefunds({})], ['null refunds', withRefunds(null)],
    ['entry', withRefunds([null])], ['entry status', withRefunds([{ ...entry, status: 'other' }])],
    ['entry id', withRefunds([{ ...entry, id: [90] }])], ['entry amount', withRefunds([{ ...entry, amount: 'bad' }])],
    ['provider reference', withRefunds([{ ...entry, provider_ref: {} }])],
  ] as const)('W17 malformed %s', async (_title, order) => {
    expect((await read(at, { rows: [refund], order })).result).toEqual(unknown);
  });

  it.each([
    { parent_id: 12 }, { id: 0 }, { id: 1.5 }, { id: 'bad' }, { amount: 'bad' }, { amount: 3 },
    { date_created_gmt: 'bad' }, { date_created_gmt: null }, { date_created_gmt: '2026-02-30T12:00:00' },
  ])('W18 invalid refund %j', async invalid => {
    expect((await read(at, { rows: [{ ...refund, ...invalid }] })).result).toEqual(unknown);
  });

  it.each(['network', 'timeout', 401, 403, 500, 'text'] as const)('W19 %s on either read', async fault => {
    for (const n of [0, 1]) {
      const { result, calls } = await read(at, { failure: [n, fault] });
      expect(calls[n]).toBe(n ? getOrder : page(1));
      expect(result).toEqual(unknown);
    }
  });

  it('W20 full page without a page count', async () => {
    expect((await read(at, { rows: hundred })).result).toEqual(unknown);
  });

  it('W20 more than ten pages', async () => {
    const { result, calls } = await read(at, { rows: hundred, pages: '11' });
    expect(calls.length).toBeLessThanOrEqual(10);
    expect(result).toEqual(unknown);
  });

  it.each([null, { id: 12 }, { currency: 'EUR' }])('W21 missing or mismatched order %j', async order => {
    expect((await read(at, { order })).result).toEqual(unknown);
  });

  it.each([
    { envelope: { wire: undefined } }, { envelope: { wire: { format: 'woo-refund-1' } } },
    { envelope: { createdAt: 'bad' } }, { lastSentAt: 'bad' }, { lastSentAt: iso(-1) },
  ])('W22 invalid attempt %j never calls the store', async options => {
    const { result, calls } = await read(at, options);
    expect(calls).toEqual([]);
    expect(result).toEqual(unknown);
  });

  it.each([NaN, Infinity, 9e15, created - 1])('W22 invalid or earlier clock %s', async time => {
    const { result, calls, clockAfter } = await read(at, { now: () => time });
    expect(calls).toEqual([page(1), getOrder]);
    expect(clockAfter).toBe(2);
    expect(result).toEqual(unknown);
  });

  it('W22 a clock error never rejects', async () => {
    expect((await read(at, { now: () => { throw new Error('Clock'); } })).result).toEqual(unknown);
  });
});

it('W22 now after creation but before the last send', async () => {
  expect((await read(early, { now: () => created + minute })).result).toEqual(unknown);
});
