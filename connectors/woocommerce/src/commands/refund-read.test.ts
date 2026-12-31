import { describe, expect, it } from 'vitest';
import type { OrderRefundEnvelope, OrderRefundPayload } from '@tallyui/core';
import { createWooRefundTransport, wooRefundToStore } from '../index';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const id = '019965af-0000-7000-8000-000000000003';
const page = (n: number) => `GET ${baseUrl}/refunds?parent=11&per_page=100&dp=6&page=${n}`;
const getOrder = `GET ${baseUrl}/orders?include=11&per_page=1&dp=6`;
const createdAt = '2026-12-22T10:00:00Z', created = Date.parse(createdAt);
const minute = 60_000, hour = 60 * minute;
const iso = (offset: number) => new Date(created + offset).toISOString();
const early = { time: hour, sent: 50 * minute }, late = { time: 25 * hour + 1, sent: 0 };
const absent = { kind: 'absent' }, refundedSince = { ...absent, refundedSince: true };
const unknown = { kind: 'unknown', reason: expect.stringMatching(/^[a-z]+(_[a-z]+)*$/) };
const released = { kind: 'released', error: { code: 'refund_released',
  message: 'The store has no record of this refund. Check the order in WooCommerce, then start a new refund.' } };

type Payment = { id: string; method_id: string; amount: string; status: string; capture_mode?: string; kind?: string; provider?: unknown };
const payment: Payment = { id: 'p1', method_id: 'pos_card', amount: '12.00', status: 'captured', capture_mode: 'manual' };
const stripe: Payment = { ...payment, method_id: 'stripe', capture_mode: 'webview' };
const ledger = (payments: unknown) => [{ key: '_wcpos_payments', value: { schema: 1, payments } }];
const withRefunds = (refunds: unknown) => ({ meta_data: ledger([{ ...payment, refunds }]) });
const entry = { id: '90', amount: '3.00', status: 'succeeded', provider_ref: 'ref' };
const refund = { id: 90, parent_id: 11, amount: '3.000000', date_created_gmt: '2026-12-22T10:05:00', meta_data: [] };
const same = { ...refund, amount: '12.000000' };
const hundred = Array.from({ length: 100 }, (_, i) => ({ ...refund, id: 100 + i }));
const order = { id: 11, currency: 'USD', date_created_gmt: '2026-12-20T10:00:00', total: '12', total_tax: '0',
  discount_total: '0', discount_tax: '0', refunds: [], payment_method: 'pos_card', meta_data: ledger([payment]),
  line_items: [{ id: 41, quantity: 1, subtotal: '12', subtotal_tax: '0', total: '12', total_tax: '0', taxes: [] }] };

async function stored(destination: OrderRefundPayload['destination'] = 'original_method', noPayments = false,
  payments: readonly Payment[] = [payment], { known = [], buildDate }: Options = {}) {
  const payload: OrderRefundPayload = {
    orderId: '11', clientRefundId: id, createdAt, registerId: 'r', sessionId: 's',
    lines: [{ orderLineId: '41', quantity: 1, restock: false }], shippingMinor: 0, adjustmentMinor: 0,
    totalMinor: 1200, destination, reason: 'Damaged',
  };
  const initial = { ...order, payment_method: payments[0]?.method_id ?? order.payment_method, meta_data: noPayments ? [] : ledger(payments),
    total: String(known.reduce((sum, row) => sum + Number(row.amount), 12)), refunds: known.map(row => ({ id: row.id, total: row.amount })) };
  const fetch: typeof globalThis.fetch = async url => String(url).includes('orders?')
    ? Response.json([initial], { headers: buildDate ? { Date: buildDate } : {} })
    : Response.json(known.map(row => ({ ...row, line_items: [] })));
  const wire = await wooRefundToStore({ baseUrl, connectorId: 'woocommerce', headers: {}, fetch }, payload, { currency: 'USD' });
  const envelope: OrderRefundEnvelope = { id, type: 'order.refund', version: 1, createdAt, deviceId: 'd', attempt: 1, payload };
  return { ...envelope, wire };
}

type Options = {
  rows?: Record<string, unknown>[];
  known?: (typeof refund)[];
  buildDate?: string;
  readDate?: string;
  order?: Record<string, unknown> | null;
  pages?: string;
  destination?: OrderRefundPayload['destination'];
  noPayments?: boolean;
  payments?: readonly Payment[];
  failure?: [number, number | 'network' | 'timeout' | 'text' | ((signal: AbortSignal) => Response)];
  envelope?: Record<string, unknown>;
  lastSentAt?: string;
  now?: () => number;
  answer?: Response;
};

async function read(at: typeof early, options: Options = {}) {
  const { rows = [], pages, failure } = options;
  const envelope = { ...await stored(options.destination, options.noPayments, options.payments, options), ...options.envelope };
  const current = { ...order, refunds: rows.map(row => ({ id: String(row.id) })), ...options.order };
  const calls: string[] = [], posts: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST' && posts.push(String(url)) === 1 && options.answer) return options.answer;
    const n = calls.push(`${init?.method} ${url}`) - 1;
    const fault = failure?.[0] === n ? failure[1] : undefined;
    if (fault === 'network') throw new Error('Offline');
    if (fault === 'timeout') return new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')));
    });
    if (fault === 'text') return new Response('not json');
    if (typeof fault === 'function') return fault(init!.signal!);
    if (calls[n] === getOrder) return Response.json(options.order === null ? [] : [current],
      { status: fault, headers: options.readDate ? { Date: options.readDate } : {} });
    if (calls[n] !== page(n + 1) || n >= 10) throw new Error('Unexpected request');
    return Response.json(rows.slice(100 * n, 100 * (n + 1)), { status: fault, headers: pages ? { 'X-WP-TotalPages': pages } : {} });
  };
  let { time } = at;
  const clockAfter: number[] = [];
  const now = () => {
    clockAfter.push(calls.length);
    return options.now ? options.now() : created + time;
  };
  const transport = createWooRefundTransport({ baseUrl, getHeaders: () => ({}), fetch, now, timeoutMs: 20 });
  const outcome = options.answer && await transport.send([{ ...envelope, payload: envelope.wire } as unknown as OrderRefundEnvelope]);
  const result = await transport.readRefund({ envelope, lastSentAt: options.lastSentAt ?? iso(at.sent) });
  const readAgain = (next: typeof early) => {
    time = next.time;
    calls.length = 0;
    return transport.readRefund({ envelope, lastSentAt: iso(next.sent) });
  };
  return { result, calls, clockAfter, ...(options.answer ? { outcome, posts, readAgain } : {}) };
}

it('W1 checks the clock before and after reading the refunds then the order', async () => {
  expect(await read(early)).toEqual({ result: absent, calls: [page(1), getOrder], clockAfter: [0, 2] });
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

it('W8 a matching amount from 25 hours earlier blocks a resend unless already known', async () => {
  const rows = [{ ...same, date_created_gmt: iso(-25 * hour) }];
  expect((await read(early, { rows })).result).toEqual(unknown);
  expect((await read(early, { rows, known: rows })).result).toEqual(absent);
});

it.each(['succeeded', 'failed'])('W9 a different amount with a %s ledger entry', async status => {
  const result = await read(early, { rows: [refund], order: withRefunds([{ ...entry, status }]) });
  expect(result.result).toEqual(refundedSince);
});

describe.each([early, late])('at C + $time ms', at => {
  it.each([
    ['W6 later', same],
    ['W6 later with a negative amount', { ...same, amount: '-12.000000' }],
  ] as const)('%s', async (_title, row) => {
    expect((await read(at, { rows: [row] })).result).toEqual(unknown);
  });

  it.each([1, 24])('W7 matching amount %i hours earlier depends on the known id', async hours => {
    const rows = [{ ...same, date_created_gmt: iso(-hours * hour) }];
    expect((await read(at, { rows })).result).toEqual(unknown);
    expect((await read(at, { rows, known: rows })).result).toEqual(at.time === early.time ? absent : released);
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
  ])('W18 invalid refund %j', async invalid => {
    expect((await read(at, { rows: [{ ...refund, ...invalid }] })).result).toEqual(unknown);
  });

  it.each(['bad', null, '2026-02-30T12:00:00'])('W18 unreadable refund date %s', async date_created_gmt => {
    const known = await read(at, { known: [refund], rows: [{ ...refund, date_created_gmt }] });
    expect(known.result).toEqual(at.time === early.time ? absent : released);
    expect((await read(at, { rows: [{ ...same, date_created_gmt }] })).result).toEqual(unknown);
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
    { envelope: { createdAt: 'bad' } }, { lastSentAt: 'bad' },
  ])('W22 invalid attempt %j never calls the store', async options => {
    const { result, calls } = await read(at, options);
    expect(calls).toEqual([]);
    expect(result).toEqual(unknown);
  });

  it('W22 a send before creation counts from creation', async () => {
    const { result, calls } = await read(at, { lastSentAt: iso(-1) });
    expect(calls).toEqual([page(1), getOrder]);
    expect(result).toEqual(at.time === early.time ? absent : released);
  });

  it.each([NaN, Infinity, 9e15, created - 1])('W22 invalid or earlier clock %s', async time => {
    const { result, calls, clockAfter } = await read(at, { now: () => time });
    expect(calls).toEqual([page(1), getOrder]);
    expect(clockAfter).toEqual([0, 2]);
    expect(result).toEqual(unknown);
  });

  it('W22 a clock error never rejects', async () => {
    expect((await read(at, { now: () => { throw new Error('Clock'); } })).result).toEqual(unknown);
  });
});

it('W22 now after creation but before the last send', async () => {
  expect((await read(early, { now: () => created + minute })).result).toEqual(unknown);
});

it.each([
  ['T1 new id dated 25 hours earlier', early, [], { ...same, date_created_gmt: iso(-25 * hour) }, unknown],
  ['T2 known id dated after creation', early, [same], same, absent],
  ['T3 known id dated after creation at release', late, [same], same, released],
  ['T4 new id with an unreadable date', early, [], { ...same, date_created_gmt: 'bad' }, unknown],
  ['T5 known id with another amount and an unreadable date', early, [refund], { ...refund, date_created_gmt: 'bad' }, absent],
] as const)('%s', async (_title, at, known, row, expected) => {
  expect((await read(at, { known: [...known], rows: [row] })).result).toEqual(expected);
});

it.each([
  ['T6 crosses five minutes', 5 * minute - 1000, 5 * minute + 1000, { kind: 'unknown', reason: 'running' }],
  ['T7 starts at five minutes', 5 * minute, 5 * minute + 1000, absent],
  ['T17 clock moves backwards', hour, hour - 1, { kind: 'unknown', reason: 'clock' }],
  ['ends at 23 hours', 23 * hour - 1, 23 * hour, unknown],
  ['starts at 25 hours', 25 * hour, late.time, unknown],
  ['invalid start', NaN, hour, { kind: 'unknown', reason: 'clock' }],
  ['invalid end', hour, NaN, { kind: 'unknown', reason: 'clock' }],
] as const)('%s', async (_title, start, end, expected) => {
  const times = [created + start, created + end];
  expect((await read({ time: start, sent: 0 }, { now: () => times.shift()! })).result).toEqual(expected);
});

it('T8 uses creation when the last send is earlier', async () => {
  expect((await read({ time: hour, sent: -1 })).result).toEqual(absent);
  expect((await read({ time: 5 * minute - 1, sent: -1 })).result).toEqual(unknown);
});

const storeBuild = created - 10 * hour;
const buildDate = new Date(storeBuild).toUTCString();
it.each([
  ['T9 only one store hour before release', late, hour, { kind: 'unknown', reason: 'clock' }],
  ['T10 already 26 store hours before resend', early, 26 * hour, { kind: 'unknown', reason: 'clock' }],
  ['T11 over 25 hours on both clocks', late, 25 * hour + 1000, released],
  ['exactly 23 store hours', early, 23 * hour, { kind: 'unknown', reason: 'clock' }],
  ['exactly 25 store hours', late, 25 * hour, { kind: 'unknown', reason: 'clock' }],
] as const)('%s', async (_title, at, elapsed, expected) => {
  const readDate = new Date(storeBuild + elapsed).toUTCString();
  expect((await read(at, { buildDate, readDate })).result).toEqual(expected);
});

it('T12 uses the till when either or both store dates are missing or unreadable', async () => {
  for (const date of [undefined, 'bad']) {
    for (const options of [{ buildDate: date, readDate: buildDate }, { buildDate, readDate: date }, { buildDate: date, readDate: date }]) {
      expect((await read(early, options)).result).toEqual(absent);
      expect((await read(late, options)).result).toEqual(released);
    }
  }
});

const key = { key: '_pos_refund_idempotency_key', value: id };
const destinationMeta = { key: '_pos_refund_destination', value: 'original_method' };
const gateway = { key: '_pos_refund_gateway_id', value: 'pos_card' };
const ours = { ...same, amount: '-12.000000', meta_data: [key, destinationMeta, gateway] };
const allocated = { ...ours, meta_data: [...ours.meta_data, { key: '_wcpos_refund_allocations', value: [] }] };
const full = { ...entry, amount: '12.00' };
const paid = withRefunds([full]);
const returned = { id: '90', paymentId: 'p1', totalMinor: 1200, state: 'succeeded' };
const cardResult = { totalMinor: 1200, byMethod: { external: 1200 }, refunds: [returned] };
const cod = { ...payment, method_id: 'cod', capture_mode: 'webview' };
const pageMethods = { cod: { methodId: 'cod', name: 'cod', cash: true } };
const first = { ...payment, amount: '7.00' }, second = { ...payment, id: 'p2', method_id: 'pos_cash', amount: '5.00' };
const split = [first, second];
const seven = { ...returned, totalMinor: 700 }, five = { ...returned, paymentId: 'p2', totalMinor: 500 };
const owed = { totalMinor: 700, byMethod: { external: 700 }, refunds: [seven],
  owed: [{ paymentId: 'p2', methodId: 'pos_cash', totalMinor: 500 }] };
const stripeFive = { ...stripe, id: 'p2', amount: '5.00' }, older = { ...stripe, id: 'p3', amount: '5.00' };
const stripeResult = { totalMinor: 1200, byMethod: { stripe: 1200 }, refunds: [returned],
  pageMethods: { stripe: { methodId: 'stripe', name: 'stripe', cash: false } } };
const stripeOwed = { ...owed, owed: [{ paymentId: 'p2', methodId: 'stripe', totalMinor: 500 }] };
const credited = <P extends Payment>(p: P, status = 'succeeded') => ({ ...p, refunds: [{ ...entry, amount: p.amount, status }] });
const leg = (p: Payment, status = 'succeeded') => ({ payment_id: p.id, method_id: p.method_id, amount: p.amount, status });
const partCod = { ...cod, amount: '7.00' };
const gatewayResult = { ...cardResult, refunds: [{ ...returned, paymentId: 'pos_card' }] };

it.each([
  ['T13 gateway with one payment', 'original_method', [payment], [payment], undefined, gatewayResult],
  ['T14 gateway with two payments', 'original_method', split, split, undefined, gatewayResult],
  ['F1 till card', 'original_method', [payment], [credited(payment)], [leg(payment)], cardResult],
  ['F4 page COD', 'original_method', [cod], [credited(cod)], [leg(cod)],
    { totalMinor: 1200, byMethod: { cod: 1200 }, pageMethods, refunds: [returned] }],
  ['F5 both payments', 'original_method', split, [credited(first), credited(second)], [leg(first), leg(second)],
    { totalMinor: 1200, byMethod: { external: 700, cash: 500 }, refunds: [seven, five] }],
  ['F6 omitted part owed', 'original_method', split, [credited(first), second], [leg(first), leg(second, 'failed')], owed],
  ['F7 failed part owed', 'original_method', split, [credited(first), credited(second, 'failed')], [leg(first), leg(second, 'failed')], owed],
  ['F12 cash remainder', 'cash', [partCod, second], [credited(partCod), second], [leg(partCod)],
    { totalMinor: 1200, byMethod: { cod: 700, cash: 500 }, pageMethods, refunds: [seven, { ...five, paymentId: 'cash' }] }],
  ['F13 all cash', 'cash', [payment], [payment], [],
    { totalMinor: 1200, byMethod: { cash: 1200 }, refunds: [{ ...returned, paymentId: 'cash' }] }],
  ['V10 complete stripe entry', 'original_method', [stripe], [credited(stripe)], [leg(stripe)], stripeResult],
  ...['failed', 'voided'].map(status => [`V11 V12 an older ${status} payment is not owed`, 'original_method',
    [first, stripeFive, { ...older, status }], [credited(first), stripeFive, { ...older, status }],
    [leg(first), leg(stripeFive, 'failed')], stripeOwed] as const),
  ['Q10 a captured payment added since the build is not owed', 'original_method', [first, stripeFive, { ...older, status: 'failed' }],
    [credited(first), stripeFive, { ...older, status: 'failed' }, { ...older, id: 'p4' }],
    [leg(first), leg(stripeFive, 'failed')], stripeOwed],
  ['Q11 a payment captured at the build and voided now is still owed', 'original_method', [first, stripeFive],
    [credited(first), { ...stripeFive, status: 'voided' }], [leg(first), leg(stripeFive, 'failed')], stripeOwed],
] as const)('%s reads the same refund as send', async (_title, destination, payments, current, allocations, expected) => {
  const gateway_id = payments[0].method_id;
  const row = { ...ours, meta_data: [key, { ...destinationMeta, value: destination }, { ...gateway, value: gateway_id }] };
  const { result } = await read(early, { rows: [row], destination, payments, order: { meta_data: ledger(current) } });
  expect(result).toStrictEqual({ kind: 'found', refund: expected });
  const envelope = await stored(destination, false, payments);
  const body = { id: 90, order_id: 11, amount: '12.00', refund_result: { destination, gateway_id, allocations } };
  const transport = createWooRefundTransport({ baseUrl, getHeaders: () => ({}), fetch: async () => Response.json(body, { status: 201 }) });
  const sent = await transport.send([{ ...envelope, payload: envelope.wire } as unknown as OrderRefundEnvelope]);
  expect(sent).toStrictEqual({ kind: 'results', results: [{ id, status: 'applied', refund: result.kind === 'found' && result.refund }] });
});

// The rows WCPOS 2.0.12 keeps when a payment's method is changed: the old payment, its reversal and the new payment (#3613).
type Row = Payment & { corrected_by?: string; entry?: string; reverses?: string; corrects?: string };
const changed = (old: Row, newId: string, method_id: string): [Row, Row, Row] => [
  { ...old, corrected_by: newId },
  { ...old, id: `${newId}-back`, amount: `-${old.amount}`, entry: 'tender_correction', reverses: old.id },
  { ...payment, id: newId, method_id, amount: old.amount, entry: 'tender_correction', corrects: old.id },
];
const cash7: Row = { ...payment, method_id: 'pos_cash', amount: '7.00' }, cash12: Row = { ...cash7, amount: '12.00' };
const [old7, back7, card7] = changed(cash7, 'n1', 'pos_card');
const [old12, back12, card12] = changed(cash12, 'n1', 'pos_card');
const [mid7, midBack7, cashAgain7] = changed(card7, 'n2', 'pos_cash');
const card7Result = { ...stripeOwed, refunds: [{ ...seven, paymentId: 'n1' }] };
const cash7Result = { ...stripeOwed, byMethod: { cash: 700 }, refunds: [{ ...seven, paymentId: 'n2' }] };
const card7Owed = { ...stripeResult, totalMinor: 500, byMethod: { stripe: 500 }, refunds: [five],
  owed: [{ paymentId: 'n1', methodId: 'pos_card', totalMinor: 700 }] };
const [oldTwo, backTwo, cardTwo] = changed({ ...cash7, id: 'p5', amount: '3.00' }, 'n5', 'pos_card');
const [oldLate, backLate, cardLate] = changed({ ...cash7, id: 'p6' }, 'n6', 'pos_card');

const asKept = (kind: string) => ({ kind, provider: null });

it.each<[string, readonly Row[], readonly Row[], unknown]>([
  ['TCO1 the changed payment and its reversal are not owed', [old7, back7, card7, stripeFive],
    [old7, back7, credited(card7), stripeFive], card7Result],
  ['TCO2 a payment changed twice', [old7, back7, mid7, midBack7, cashAgain7, stripeFive],
    [old7, back7, mid7, midBack7, credited(cashAgain7), stripeFive], cash7Result],
  ['TCO3 references in capitals', [old7, { ...back7, reverses: 'P1' }, card7, stripeFive],
    [old7, { ...back7, reverses: 'P1' }, credited(card7), stripeFive], card7Result],
  ['TCO4 changed after the build', [cash12], [old12, back12, credited(card12)],
    { ...cardResult, refunds: [{ ...returned, paymentId: 'n1' }] }],
  ['TCO5 changed after the build, the provider part owed', [cash7, stripeFive],
    [old7, back7, stripeFive, credited(card7)], card7Result],
  ['TCO6 changed twice after the build', [cash7, stripeFive],
    [old7, back7, mid7, midBack7, stripeFive, credited(cashAgain7)], cash7Result],
  ['TCO7 changed after the build, references in capitals', [cash7, stripeFive],
    [old7, { ...back7, reverses: 'P1' }, stripeFive, { ...credited(card7), corrects: 'P1' }], card7Result],
  ['TCO8 the new payment is the one owed', [old7, back7, card7, stripeFive],
    [old7, back7, card7, credited(stripeFive)], card7Owed],
  ['TCO9 the new payment is the one owed, changed after the build', [cash7, stripeFive],
    [old7, back7, card7, credited(stripeFive)], card7Owed],
  ['TCO10 two changed payments', [{ ...old7, amount: '4.00' }, { ...back7, amount: '-4.00' }, { ...card7, amount: '4.00' },
    oldTwo, backTwo, cardTwo, stripeFive],
    [{ ...old7, amount: '4.00' }, { ...back7, amount: '-4.00' }, credited({ ...card7, amount: '4.00' }),
      oldTwo, backTwo, credited(cardTwo), stripeFive],
    { ...stripeOwed, refunds: [{ ...seven, paymentId: 'n1', totalMinor: 400 }, { ...seven, paymentId: 'n5', totalMinor: 300 }] }],
  ['TCO11 a payment added after the build and then changed is not owed', [first, stripeFive],
    [credited(first), stripeFive, oldLate, backLate, cardLate], stripeOwed],
  ['TCO12 all of it on the new payment', [old12, back12, card12], [old12, back12, credited(card12)],
    { ...cardResult, refunds: [{ ...returned, paymentId: 'n1' }] }],
  ['TCO17 rows with every field the store writes', [{ ...cash7, ...asKept('cash') }, stripeFive],
    [{ ...old7, ...asKept('cash') }, { ...back7, ...asKept('cash') }, stripeFive, { ...credited(card7), ...asKept('card') }], card7Result],
  ['TCO16 a reversal that was not kept takes nothing away', [old7, { ...back7, status: 'failed' }, stripeFive],
    [old7, { ...back7, status: 'failed' }, credited(stripeFive)], { ...card7Owed, owed: [{ paymentId: 'p1', methodId: 'pos_cash', totalMinor: 700 }] }],
])('%s', async (_title, payments, current, expected) => {
  const { result } = await read(early, { rows: [allocated], payments, order: { meta_data: ledger(current) } });
  expect(result).toStrictEqual({ kind: 'found', refund: expected });
});

it('TCO18 cash back for a payment changed after the build', async () => {
  const row = { ...allocated, meta_data: allocated.meta_data.map(meta => meta === destinationMeta ? { ...meta, value: 'cash' } : meta) };
  const order = { meta_data: ledger([old7, back7, second, credited(card7)]) };
  const { result } = await read(early, { rows: [row], destination: 'cash', payments: [cash7, second], order });
  expect(result).toStrictEqual({ kind: 'found', refund: { totalMinor: 1200, byMethod: { external: 700, cash: 500 },
    refunds: [{ ...seven, paymentId: 'n1' }, { ...five, paymentId: 'cash' }] } });
});

it('TCO13 two payments could still be owed the rest beside a changed one', async () => {
  const two = { ...stripeFive, amount: '2.00' }, three = { ...stripeFive, id: 'p3', amount: '3.00' };
  const order = { meta_data: ledger([old7, back7, credited(card7), two, three]) };
  expect((await read(early, { rows: [allocated], payments: [old7, back7, card7, two, three], order })).result)
    .toEqual({ kind: 'unknown', reason: 'owed_payment' });
});

it('TCO14 a refund of a payment the till never knew stays unread', async () => {
  const order = { meta_data: ledger([cash12, credited({ ...card12, corrects: 'p9' })]) };
  expect((await read(early, { rows: [allocated], payments: [cash12], order })).result)
    .toEqual({ kind: 'unknown', reason: 'bad_result' });
});

it('TCO15 a refund that never arrived may be sent again after the change', async () => {
  const order = { meta_data: ledger([old12, back12, card12]) };
  expect((await read(early, { payments: [cash12], order })).result).toEqual(absent);
});

it('F2 pending counts as returned', async () => {
  const order = withRefunds([{ ...full, status: 'pending' }]);
  expect((await read(early, { rows: [ours], order })).result).toStrictEqual({ kind: 'found',
    refund: { ...cardResult, refunds: [{ ...returned, state: 'pending' }] } });
});

it('F3 by-hand refund with a null provider reference', async () => {
  const order = withRefunds([{ ...full, provider_ref: null }]);
  expect((await read(early, { rows: [ours], order })).result).toStrictEqual({ kind: 'found', refund: cardResult });
});

it('F8 two payments could be owed the remainder', async () => {
  const two = { ...second, amount: '2.00' }, three = { ...second, id: 'p3', amount: '3.00' };
  const order = { meta_data: ledger([credited(first), two, three]) };
  expect((await read(early, { rows: [ours], payments: [first, two, three], order })).result).toEqual(unknown);
});

it('F11 original method without a payment record uses the gateway', async () => {
  const { result } = await read(early, { rows: [ours], noPayments: true, order: { meta_data: [] } });
  expect(result).toStrictEqual({ kind: 'found', refund: { ...cardResult, refunds: [{ ...returned, paymentId: 'pos_card' }] } });
});

it.each([
  ['F9 the only entry falls short', [ours], withRefunds([entry])],
  ['F10 no entry for the allocated refund', [allocated], {}],
  ['T15 allocation metadata without a payment entry', [allocated], withRefunds([])],
  ['F14 every entry failed', [ours], withRefunds([{ ...full, status: 'failed' }])],
  ['F15 wrong refund amount', [{ ...ours, amount: '3' }], paid],
  ['F16 missing destination', [{ ...ours, meta_data: [key, gateway] }], paid],
  ['F16 wrong destination', [{ ...ours, meta_data: [key, { ...destinationMeta, value: 'cash' }] }], paid],
  ['F17 two refunds with our key', [ours, { ...ours, id: 91 }], paid],
  ['F17 two keys on our refund', [{ ...ours, meta_data: [...ours.meta_data, key] }], paid],
  ['F22 refund missing from order', [ours], { ...paid, refunds: [] }],
  ['F23 damaged payment record', [ours], { meta_data: ledger([credited(payment), null]) }],
  ['F25 missing metadata', [{ ...refund, meta_data: undefined }], {}],
  ['F25 metadata is not a list', [{ ...refund, meta_data: {} }], {}],
  ['F26 two entries on one payment', [ours], withRefunds([entry, { ...entry, amount: '9.00' }])],
  ['F26 entry on a payment outside the wire', [ours], { meta_data: ledger([credited({ ...payment, id: 'p2' })]) }],
] as const)('%s', async (_title, rows, order) => {
  expect((await read(early, { rows: [...rows], order })).result).toEqual(unknown);
});

// A refund of the same amount that the till did not know, with one key entry per value.
const keyed = (...values: unknown[]) => ({ ...same, meta_data: [...values.map(value => ({ ...key, value })), destinationMeta, gateway] });
const other = keyed('other'), other91 = { ...other, id: 91 }, bare91 = { ...keyed(), id: 91 };
const because = (reason: string) => ({ kind: 'unknown', reason });
const found = { kind: 'found', refund: cardResult };
const throughStripe: Options = { payments: [stripe], order: { meta_data: ledger([credited(stripe)]) } };
it.each<[string, typeof early, Options['rows'], Options, unknown]>([
  ['K1 another key', early, [other], {}, refundedSince],
  ['K2 another key, late', late, [other], {}, released],
  ['K3 no key', early, [keyed()], {}, because('possible_match')],
  ['K4 an empty key', early, [keyed('')], {}, because('possible_match')],
  ['K5 a blank key', early, [keyed('  ')], {}, because('possible_match')],
  ['K6 a null key', early, [keyed(null)], {}, because('possible_match')],
  ['K6 a number as the key', early, [keyed(7)], {}, because('possible_match')],
  ['K7 two other keys', early, [keyed('other', 'another')], {}, because('refund_key')],
  ['K8 another key, then no key', early, [other, bare91], {}, because('possible_match')],
  ['K8 no key, then another key', early, [bare91, other], {}, because('possible_match')],
  ['K9 another key through a provider', early, [other], throughStripe, because('gateway')],
  ['K9 another key through a provider, late', late, [other], throughStripe, because('gateway')],
  ['K10 another key, still pending', early, [other], { order: withRefunds([{ ...full, status: 'pending' }]) }, because('pending_refund')],
  ['K11 another key, then ours', early, [other91, ours], {}, found],
  ['K11 ours, then another key', early, [ours, other91], {}, found],
  ['K12 another key, missing from the order', early, [other], { order: { ...paid, refunds: [] } }, because('refund_ids')],
])('%s', async (_title, at, rows, options, expected) => {
  expect((await read(at, { order: paid, ...options, rows })).result).toEqual(expected);
});

const answers = (code: number, body?: object) => () => body ? Response.json(body, { status: code }) : new Response(null, { status: code });
const noRoute = { code: 'rest_no_route', message: 'No route.' };
/** A 404 rest_no_route whose body arrives only after the till gave up on the request. */
const lateNoRoute = (signal: AbortSignal) => Object.assign(Response.json(noRoute, { status: 404 }), {
  json: () => new Promise(resolve => { signal.addEventListener('abort', () => resolve(noRoute)); }),
});
it.each<[string, NonNullable<Options['failure']>, string]>([
  ['R1 the refund route is missing', [0, answers(404, noRoute)], 'refund_route_missing'],
  ['R1 the refund route is missing on page two', [1, answers(404, noRoute)], 'refund_route_missing'],
  ['R3 404 with another code', [0, answers(404, { code: 'woocommerce_rest_shop_order_invalid_id' })], 'refunds_read'],
  ['R3 404 without a body', [0, answers(404)], 'refunds_read'],
  ['R3 404 with an empty list', [0, 404], 'refunds_read'],
  ['R4 500', [0, answers(500, noRoute)], 'refunds_read'],
  ['R4 403', [0, answers(403, noRoute)], 'refunds_read'],
  ['R4 200 that is not a list', [0, answers(200, noRoute)], 'refunds_read'],
  ['R4 aborted', [0, lateNoRoute], 'refunds_read'],
  ['R7 the order route is missing', [2, answers(404, noRoute)], 'order_read'],
])('%s', async (_title, failure, reason) => {
  for (const at of [early, late]) {
    const { result, calls } = await read(at, { rows: hundred, pages: '2', failure });
    expect(result).toEqual(because(reason));
    expect(calls).toEqual([page(1), page(2), getOrder].slice(0, failure[0] + 1));
  }
});

it('F18 another refund for the same amount', async () => {
  const rows = [{ ...same, id: 91 }, ours];
  expect((await read(early, { rows, order: paid })).result).toStrictEqual({ kind: 'found', refund: cardResult });
});

it.each([{ time: hour, sent: 59 * minute }, late])('F20 finds our key despite clock errors at C + $time ms', async at => {
  for (const now of [undefined, () => NaN, () => { throw new Error('Clock'); }]) {
    const { result, clockAfter } = await read(at, { rows: [ours], order: paid, now });
    expect(result).toStrictEqual({ kind: 'found', refund: cardResult });
    expect(clockAfter).toEqual([0, 2]);
  }
});

it('F21 keyed refund on page two', async () => {
  const { result, calls } = await read(early, { rows: [...hundred, ours], pages: '2', order: paid });
  expect(calls).toEqual([page(1), page(2), getOrder]);
  expect(result).toStrictEqual({ kind: 'found', refund: cardResult });
});

it('F24 another pending refund does not block our refund', async () => {
  const order = withRefunds([{ ...entry, id: '91', status: 'pending' }, full]);
  expect((await read(early, { rows: [ours], order })).result).toStrictEqual({ kind: 'found', refund: cardResult });
});

it.each([
  ['N1 null', null, refundedSince], ['N1 missing', undefined, refundedSince],
  ['N2 object', {}, unknown], ['N2 number', 42, unknown],
] as const)('%s provider reference on an earlier refund', async (_title, provider_ref, expected) => {
  const order = withRefunds([{ ...entry, provider_ref }]);
  expect((await read(early, { rows: [refund], order })).result).toEqual(expected);
});

const blocked = { kind: 'unknown', reason: 'gateway' };
it('V1 a gateway timeout after a payout is never resent or released', async () => {
  const answer = Response.json({ code: 'wcpos_provider_error', message: 'Timed out' }, { status: 502 });
  const { outcome, result, posts, readAgain } = await read(early, { payments: [stripe], order: { meta_data: ledger([stripe]) }, answer });
  expect(outcome).toMatchObject({ kind: 'retry' });
  expect([result, await readAgain!(late)]).toEqual([blocked, blocked]);
  expect(posts).toEqual([`${baseUrl}/orders/11/refunds`]);
});

const cash = { ...second, amount: '12.00' }, codKind = { ...cod, kind: 'cash' };
const modes = ['gateway', 'device', 'server', undefined].map(capture_mode => ({ ...stripe, capture_mode }));
const acme = { ...payment, provider: 'acme' }, acmeCash = { ...cash, kind: 'cash', provider: 'acme' };
const failed = { ...stripeFive, status: 'failed' }, voided = { ...stripeFive, status: 'voided' };
describe.each([['one hour', early, absent], ['over 25 hours', late, released]] as const)('without our key after %s', (_after, at, clear) => {
  // title, payments at the build, payments at the read, expected
  it.each([
    ...modes.map(p => [`V2 capture mode ${p.capture_mode}`, [p], [p], blocked] as const),
    ['V3 card and stripe', [first, stripeFive], [first, stripeFive], blocked],
    ['V5 card', [payment], [payment], clear],
    ['V5 cash', [cash], [cash], clear],
    ['V5 card and cash', split, split, clear],
    ['V6 COD taken on a page', [codKind], [codKind], clear],
    ['V7 failed, still failed', [payment, failed], [payment, failed], clear],
    ['V7 voided, still voided', [payment, voided], [payment, voided], clear],
    ['V8 failed, now captured', [payment, failed], [payment, stripeFive], blocked],
    ['V8 voided, now captured', [payment, voided], [payment, stripeFive], blocked],
    ['V8 captured, now voided', [payment, stripeFive], [payment, voided], blocked],
    ['V9 not there, now captured', [payment], [payment, stripeFive], blocked],
    ['Q1 card naming a provider', [acme], [acme], blocked],
    ['Q2 cash naming a provider', [acmeCash], [acmeCash], blocked],
    ...[null, '', undefined].map(provider => ({ ...payment, provider })).map(p =>
      [`Q3 card with provider ${JSON.stringify(p.provider)}`, [p], [p], clear] as const),
    ['Q4 COD with a null provider', [{ ...codKind, provider: null }], [{ ...codKind, provider: null }], clear],
    ['Q5 a provider that is not a string', [{ ...acme, provider: 7 }], [{ ...acme, provider: 7 }], blocked],
    ['Q7 a provider named since the build', [payment], [acme], blocked],
  ] as const)('%s', async (_title, payments, current, expected) => {
    expect((await read(at, { payments, order: { meta_data: ledger(current) } })).result).toEqual(expected);
  });

  it.each([['V4', stripe], ['Q6', acme]] as const)('%s cash destination', async (_title, p) => {
    const options = { payments: [p], order: { meta_data: ledger([p]) }, destination: 'cash' as const };
    expect((await read(at, options)).result).toEqual(clear);
  });
});

it('the gateway answer does not depend on the clock', async () => {
  const options = { payments: [stripe], order: { meta_data: ledger([stripe]) }, now: () => NaN };
  expect((await read(early, options)).result).toEqual(blocked);
});

it.each(['failed', 'voided'])('V13 never names a %s payment as owed', async status => {
  const without = { ...stripeFive, status };
  const order = { meta_data: ledger([credited(first), without]) };
  expect((await read(early, { rows: [ours], payments: [first, without], order })).result).toEqual({ kind: 'unknown', reason: 'owed_payment' });
});

it('Q8 a payment captured since the build could also be owed', async () => {
  const order = { meta_data: ledger([credited(first), stripeFive, older]) };
  const payments = [first, stripeFive, { ...older, status: 'failed' }];
  expect((await read(early, { rows: [ours], payments, order })).result).toEqual({ kind: 'unknown', reason: 'owed_payment' });
});

it('V23 a cash refund whose every entry failed', async () => {
  const row = { ...ours, meta_data: [key, { ...destinationMeta, value: 'cash' }, gateway] };
  const order = { meta_data: ledger([credited(payment, 'failed')]) };
  expect((await read(early, { rows: [row], destination: 'cash', order })).result).toEqual({ kind: 'unknown', reason: 'failed_refund' });
});

const refund91 = { ...refund, id: 91 };
it.each([
  ['no refund at all', [], [], absent],
  ['a known refund that is gone', [refund], [], absent],
  ['only known refunds', [refund, refund91], [refund91, refund], absent],
  ['only a new refund', [], [refund], refundedSince],
  ['a known refund, then a new one', [refund], [refund, refund91], refundedSince],
  ['a new refund, then a known one', [refund], [refund91, refund], refundedSince],
  ['a known refund deleted and a new one made', [refund], [refund91], refundedSince],
] as const)('RS1 absent says whether the order has had another refund: %s', async (_title, known, rows, expected) => {
  const { result, calls } = await read(early, { known: [...known], rows: [...rows] });
  expect(result).toStrictEqual(expected);
  expect(calls).toEqual([page(1), getOrder]);
});

/** Asks whether the order has had another refund, for a refund built while it had the `known` ones. */
async function since(answer: () => Response, known: Options['known'] = [], change: object = {}) {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    if (answer !== timeout) return answer();
    return new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')));
    });
  };
  const transport = createWooRefundTransport({ baseUrl, getHeaders: () => ({}), fetch, timeoutMs: 20 });
  const envelope = { ...await stored(undefined, false, undefined, { known }), ...change };
  return { result: await transport.readRefundedSince({ envelope }), calls };
}
const timeout = () => new Response();
const orders = (...rows: unknown[]) => () => Response.json(rows);
const listing = (refunds: unknown) => orders({ ...order, refunds });
const status = (code: number, storeCode?: string) => () => Response.json({ code: storeCode }, { status: code });

it.each([
  ['no refund at all', [], [], 'no'],
  ['a known refund that is gone', [refund], [], 'no'],
  ['the known refunds in another order, as number and text', [refund, refund91], [{ id: 91 }, { id: '90' }], 'no'],
  ['a new refund, id as a number', [], [{ id: 91 }], 'yes'],
  ['a new refund, id as text', [], [{ id: '91' }], 'yes'],
  ['a known refund, then a new one', [refund], [{ id: 90 }, { id: 91 }], 'yes'],
  ['a new refund, then a known one', [refund], [{ id: 91 }, { id: 90 }], 'yes'],
  ['a known refund deleted and a new one made', [refund], [{ id: 91 }], 'yes'],
] as const)('RS2 refunded since: %s', async (_title, known, refunds, expected) => {
  expect(await since(listing(refunds), [...known])).toEqual({ result: expected, calls: [getOrder] });
});

it.each([
  ['401', status(401), 'unauthorized'],
  ['401 with a store code', status(401, 'woocommerce_rest_cannot_view'), 'unauthorized'],
  ['403 rest_forbidden', status(403, 'rest_forbidden'), 'unauthorized'],
  ['403 with another code', status(403, 'woocommerce_rest_cannot_view'), 'unknown'],
  ['500', status(500), 'unknown'],
  ['an order with status 201', () => Response.json([order], { status: 201 }), 'unknown'],
  ['the network down', () => { throw new Error('Offline'); }, 'unknown'],
  ['a timeout', timeout, 'unknown'],
  ['text', () => new Response('not json'), 'unknown'],
  ['no list', () => Response.json(order), 'unknown'],
  ['no order', orders(), 'unknown'],
  ['two orders', orders(order, order), 'unknown'],
  ['an empty row', orders(null), 'unknown'],
  ['another order', orders({ ...order, id: 12 }), 'unknown'],
  ['another currency', orders({ ...order, currency: 'EUR' }), 'unknown'],
  ['no refund list', listing(undefined), 'unknown'],
  ['refunds that are no list', listing({ id: 91 }), 'unknown'],
  ['an empty refund', listing([null]), 'unknown'],
  ['a refund without an id', listing([{}]), 'unknown'],
  ['a new refund beside one without an id', listing([{ id: 91 }, { id: null }]), 'unknown'],
])('RS3 refunded since, with %s', async (_title, answer, expected) => {
  expect(await since(answer)).toEqual({ result: expected, calls: [getOrder] });
});

it.each([{ wire: undefined }, { wire: { format: 'woo-refund-1' } }])('RS4 refunded since with stored wire %j never calls the store', async change => {
  expect(await since(listing([]), [], change)).toEqual({ result: 'unknown', calls: [] });
});
