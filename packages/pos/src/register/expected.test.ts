import { describe, expect, it } from 'vitest';
import { orderBuilderFromStoreOrder } from '../order/from-store-order';
import { stampDiscarded } from '../order/order-drafts';
import { adminRejectedOrderIds } from '../pos-order/admin-rejected';
import { finalizeOrder } from '../pos-order/finalize';
import type { PosOrder } from '../pos-order/types';
import type { PosRefund } from '../refund/pos-refund';
import { countEachSaleOnce, deriveDrawerTerms, deriveExpected, paymentLedgerRows, refundAmounts, refundCountingSession, refundOwedRows, refundsOfStandingSales, takingsByMethod, terminalRefundsOwedRows, toCheckLedgerRows, type RefundRow } from './expected';

describe('countEachSaleOnce (U3 a)', () => {
  const sessionId = 'session';
  const saleId = 'sale-1';
  const input = { sessionId, orders: [{ sessionId, saleId }], drafts: [{ id: saleId }],
    liveLegs: [{ id: 'leg', method: 'cash' as const, amountMinor: 1000 }], liveRoundings: [{ paymentId: 'leg', minor: -2 }] };

  it('E1: a stored order drops only its draft', () => {
    expect(countEachSaleOnce({ ...input, drafts: [...input.drafts, { id: 'other' }] }).drafts).toEqual([{ id: 'other' }]);
  });

  it('E2: a stored order drops the live legs and roundings', () => {
    expect(countEachSaleOnce({ ...input, liveSaleId: saleId })).toEqual({ drafts: [], otherCurrencyDrafts: [], liveLegs: [], liveRoundings: [] });
  });

  it('E3: the live sale drops its draft', () => {
    expect(countEachSaleOnce({ ...input, orders: [], liveSaleId: saleId })).toEqual({ drafts: [], otherCurrencyDrafts: [], liveLegs: input.liveLegs, liveRoundings: input.liveRoundings });
  });

  it('E4: while saving, no live id claims the draft', () => {
    expect(countEachSaleOnce({ ...input, orders: [], liveLegs: [], liveRoundings: [] })).toEqual({ drafts: input.drafts, otherCurrencyDrafts: [], liveLegs: [], liveRoundings: [] });
  });

  it('E5: another session’s order drops neither a draft nor a live sale', () => {
    const orders = [{ sessionId: 'elsewhere', saleId }, { sessionId: 'elsewhere', saleId: 'live' }];
    expect(countEachSaleOnce({ ...input, orders, liveSaleId: 'live' })).toEqual({ drafts: input.drafts, otherCurrencyDrafts: [], liveLegs: input.liveLegs, liveRoundings: input.liveRoundings });
  });

  it('E6: a stored order without a sale id drops nothing', () => {
    expect(countEachSaleOnce({ ...input, orders: [{ sessionId }], liveSaleId: 'live' })).toEqual({ drafts: input.drafts, otherCurrencyDrafts: [], liveLegs: input.liveLegs, liveRoundings: input.liveRoundings });
  });

  const parked = (currency?: string) => ({ id: saleId, data: JSON.stringify({ currency, payments: [{ id: 'leg', method: 'cash', amountMinor: 500, sessionId }] }) });

  it('K1: keeps a discarded draft among the counted drafts', () => {
    const drafts = [{ id: saleId, data: stampDiscarded(parked('EUR').data, { at: new Date().toISOString(), sessionId, approvedBy: 'manager' }) }];
    expect(countEachSaleOnce({ ...input, currency: 'EUR', orders: [], drafts }).drafts).toEqual(drafts);
  });

  it('C1: a draft in another currency is set aside', () => {
    const drafts = [parked('USD')];
    expect(countEachSaleOnce({ ...input, currency: 'EUR', orders: [], drafts })).toMatchObject({ drafts: [], otherCurrencyDrafts: drafts });
  });

  it('C2: currency compares case-insensitively', () => {
    const drafts = [parked('EUR')];
    expect(countEachSaleOnce({ ...input, currency: 'eur', orders: [], drafts })).toMatchObject({ drafts, otherCurrencyDrafts: [] });
  });

  it('C2b: a draft currency in lower case counts in the session currency', () => {
    const drafts = [parked('eur')];
    expect(countEachSaleOnce({ ...input, currency: 'EUR', orders: [], drafts })).toMatchObject({ drafts, otherCurrencyDrafts: [] });
  });

  it('C3: without a currency every draft counts as before', () => {
    const drafts = [parked('USD')];
    expect(countEachSaleOnce({ ...input, orders: [], drafts })).toMatchObject({ drafts, otherCurrencyDrafts: [] });
  });

  it('C4: a draft with no readable currency counts as before', () => {
    const drafts = [{ id: 'broken', data: 'not JSON' }, parked()];
    expect(countEachSaleOnce({ ...input, currency: 'EUR', orders: [], drafts })).toMatchObject({ drafts, otherCurrencyDrafts: [] });
  });

  it('C5: the sale-id rule applies before the currency rule', () => {
    expect(countEachSaleOnce({ ...input, currency: 'EUR', drafts: [parked('USD')] })).toMatchObject({ drafts: [], otherCurrencyDrafts: [] });
  });

  const at = '2026-12-23T10:00:00.000Z';
  const taken = { id: 'new', method: 'cash' as const, amountMinor: 144, takenAt: at, sessionId };
  const own = { ...input, liveSaleId: saleId, liveLegs: [taken], liveRoundings: [{ paymentId: 'new', minor: 1 }] };
  const stored = (payments?: { id: string; method: 'cash'; amountMinor: number; takenAt?: string }[]) => ({ sessionId, saleId, ...(payments ? { payments } : {}) });
  const copy = { id: saleId, data: JSON.stringify({ currency: 'EUR', payments: [{ ...taken, id: 'old', reopened: true }, taken] }) };
  const held = { id: 'stored', method: 'cash' as const, amountMinor: 144, takenAt: at }, other = { ...held, takenAt: '2026-12-23T09:00:00.000Z' };

  it.each([
    ['O1: the stored order does not hold the payment: the live sale and its rounding count', [stored([other])], true],
    ['O2: the stored order holds it: dropped', [stored([other, held])], false],
    ['O3: one of two stored orders holds it: dropped', [stored([other]), stored([held])], false],
    ['O4: an order row without payments: dropped, in either order', [stored([other]), stored()], false],
    ['O4: an order row without payments: dropped, in either order', [stored(), stored([other])], false],
  ])('%s', (_name, orders, counts) => {
    expect(countEachSaleOnce({ ...own, orders, drafts: [copy] })).toEqual({ drafts: [], otherCurrencyDrafts: [], liveLegs: counts ? own.liveLegs : [], liveRoundings: counts ? own.liveRoundings : [] });
    expect(countEachSaleOnce({ ...input, orders, drafts: [copy], currency: 'EUR' }).drafts).toEqual(counts ? [copy] : []);
  });

  it('O5: a draft that cannot be read is dropped beside its stored order', () => {
    expect(countEachSaleOnce({ ...input, orders: [stored([other])], drafts: [{ id: saleId, data: 'not JSON' }] }).drafts).toEqual([]);
  });

  type Leg = { id: string; method: 'cash' | 'external'; amountMinor: number; takenAt?: string; captureMode?: 'server'; sessionId: string };
  const cashAt = (id: string, minute: number): Leg => ({ id, method: 'cash', amountMinor: 100 + minute, takenAt: `2026-12-23T11:0${minute}:00.000Z`, sessionId });
  /** The order's row of a payment: finalize gives every payment but a server one a new id. */
  const inOrder = (leg: Leg) => ({ ...leg, id: leg.captureMode ? leg.id : `stored-${leg.id}` });
  /** The copy counted live and as a draft: the payments that go on, reopened ones aside, and the live roundings. */
  const counted = (legs: Leg[], orders: Leg[][]) => {
    const reopened = { ...cashAt('old', 9), reopened: true }, rows = orders.map((payments) => ({ sessionId, saleId, payments: payments.map(inOrder) }));
    const roundings = legs.map((leg) => ({ paymentId: leg.id, minor: 1 }));
    const saved = { currency: 'EUR', payments: [reopened, ...legs], cashRoundings: roundings, note: 'gift', discarded: { at, sessionId, approvedBy: 'manager' } };
    const draft = Object.freeze({ id: saleId, data: JSON.stringify(saved), customerName: 'Jo' });
    const live = countEachSaleOnce({ ...input, orders: rows, drafts: [], liveSaleId: saleId, liveLegs: legs, liveRoundings: roundings });
    const [parkedCopy] = countEachSaleOnce({ ...input, orders: rows, drafts: [draft] }).drafts;
    return { live, draft, parkedCopy, saved, reopened };
  };

  const [one, two, three] = [cashAt('one', 1), cashAt('two', 2), cashAt('three', 3)];
  const server: Leg = { ...cashAt('reader', 4), method: 'external', captureMode: 'server' };
  it.each<[string, Leg[], Leg[][], Leg[]]>([
    ['G4: two stored orders each hold one payment: only the third counts', [one, two, three], [[one], [two]], [three]],
    ['G6: a server payment the order holds by its id, beside own cash', [server, three], [[{ ...server, takenAt: undefined }]], [three]],
    ['G6: own server payment beside cash the order holds', [server, three], [[three]], [server]],
  ])('%s', (_name, legs, orders, left) => {
    const { live, draft, parkedCopy, saved, reopened } = counted(legs, orders);
    expect(live).toMatchObject({ liveLegs: left, liveRoundings: left.map((leg) => ({ paymentId: leg.id, minor: 1 })) });
    expect(parkedCopy).toEqual({ ...draft, data: expect.any(String) });
    expect(JSON.parse(parkedCopy.data as string)).toEqual({ ...saved, payments: [reopened, ...left] });
  });

  it('G5: a copy whose payments are all its own comes back as the same object, also beside a reopened one the order holds', () => {
    const { draft, parkedCopy } = counted([one, two], [[three, cashAt('old', 9)]]);
    expect(parkedCopy).toBe(draft);
  });

  it('G4: a shared payment is left out of a copy in another currency too', () => {
    const drafts = [{ id: saleId, data: JSON.stringify({ currency: 'USD', payments: [one, two] }) }];
    const result = countEachSaleOnce({ ...input, currency: 'EUR', orders: [{ sessionId, saleId, payments: [inOrder(one)] }], drafts });
    expect(result.drafts).toEqual([]);
    expect(result.otherCurrencyDrafts.map(({ data }) => JSON.parse(data).payments)).toEqual([[two]]);
  });
});

it('GS: owed rows follow each leg’s session stamp, falling back to its order', () => {
  const order: PosOrder = { id: 'net', commandId: 'command-net', sessionId: 'A', syncStatus: 'applied', createdAt: 'now', updatedAt: 'now',
    currency: 'EUR', pricesIncludeTax: false, customer: null, lines: [], subtotalMinor: 120, discountMinor: 0, taxMinor: 0, totalMinor: 120,
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, payments: [
      { id: 'one', method: 'external', amountMinor: 90, sessionId: 'B', paidBackMinor: 10, paidBackKind: 'terminal_refund_owed' },
      { id: 'two', method: 'external', amountMinor: 30, paidBackMinor: 20, paidBackKind: 'terminal_refund_owed' },
    ] };
  const owedRows = terminalRefundsOwedRows([order]);
  expect(owedRows).toEqual([
    { session_id: 'B', kind: 'other', method_id: 'external', status: 'refund_owed', amountMinor: 10 },
    { session_id: 'A', kind: 'other', method_id: 'external', status: 'refund_owed', amountMinor: 20 },
  ]);
  const terms = (id: string) => deriveDrawerTerms({ session: { id, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession: paymentLedgerRows([order]), owedRows });
  expect(terms('A').terminalRefundsOwed).toEqual({ count: 1, amountMinor: 20 });
  expect(terms('B').terminalRefundsOwed).toEqual({ count: 1, amountMinor: 10 });
});

it('TC9 attributes an uncertain leg to the session it was carried to', () => {
  const rows = toCheckLedgerRows([{ sessionId: 'S', toCheckSessionId: 'T', syncStatus: 'applied',
    payments: [{ id: 'card', sessionId: 'S', method: 'external', amountMinor: 600 }],
    warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: 'card', paymentIntentId: 'pi_1' }] }]);
  expect(rows.map((row) => row.session_id)).toEqual(['T']);
});

// Fixtures are minor units at exponent 2 (GBP-style): WCPOS's server four-decimal amount '50'
// (£50.00) becomes 5000; '100' (£100.00) becomes 10000. The numbers are kept real-world
// equivalent, not a literal digit copy of WCPOS's four-decimal fixtures.
//
// Dropped from this file — refund-attribution tests; refund attribution is deferred (see
// expected.ts and ADR-032 amendment 1):
//   - 'does not credit the drawer when the aggregate lags stamped allocations'
//   - 'keeps Monday cash sales in A and debits an unallocated Tuesday refund in B'
//   - 'moves succeeded split allocations to the refund session without moving legacy refunds'
//   - 'uses cash fallback when the only allocation is %s'
//   - 'debits the unallocated remainder to cash without adding a remainder to a fully allocated refund'

it('AR5: standing refunds match neither rejected order id, and an empty set keeps every refund', () => {
  const row = (orderId: string, clientOrderId?: string): Pick<PosRefund, 'orderId' | 'envelope'> => ({
    orderId, envelope: { id: 'command', type: 'order.refund', version: 2, attempt: 1, deviceId: 'till', createdAt: 'now',
      payload: { clientRefundId: 'refund', orderId, clientOrderId, registerId: 'register', sessionId: 'session', createdAt: 'now',
        lines: [], shippingMinor: 0, adjustmentMinor: 0, totalMinor: 0, destination: 'cash', reason: 'Return' } },
  });
  const kept = row('other', 'client-other');
  const rows = [row('rejected'), row('store-1', 'rejected'), kept];
  expect(refundsOfStandingSales(rows, new Set(['rejected']))).toEqual([kept]);
  expect(refundsOfStandingSales(rows, new Set())).toEqual(rows);
  const noPayload = { ...row('other'), envelope: {} as PosRefund['envelope'] };
  expect(refundsOfStandingSales([noPayload], new Set(['rejected']))).toEqual([noPayload]);
  expect(refundsOfStandingSales([noPayload], new Set(['other']))).toEqual([]);
});

it('AR6: only an admin rejection on a rejected sale contributes its id', () => {
  const error = { code: 'platform_error', message: 'x', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } as const;
  expect(adminRejectedOrderIds([
    { id: 'admin', syncStatus: 'rejected', error, payments: [] },
    { id: 'reopened', syncStatus: 'rejected', error, payments: [], storeOrderId: 'store-7' },
    { id: 'left', syncStatus: 'rejected', error: { ...error, data: { ...error.data, orderId: 'store-9' } }, payments: [] },
    { id: 'other', syncStatus: 'rejected', error: { ...error, data: { platformCode: 'OTHER' } }, payments: [], storeOrderId: 'store-x' },
    { id: 'applied', syncStatus: 'applied', error, payments: [] },
  ])).toEqual(new Set(['admin', 'reopened', 'store-7', 'left', 'store-9']));
});

it('paymentLedgerRows leaves out locked store payments (gate 11)', () => {
  const rows = paymentLedgerRows([{ sessionId: 'session', payments: [
    { id: 'a', method: 'external', amountMinor: 4000, reference: 'pos_cash', storePaymentId: '901' },
    { id: 'b', method: 'cash', amountMinor: 1500 },
  ] }]);
  expect(rows).toEqual([
    { session_id: 'session', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 1500 },
  ]);
});

it('gate 11 on a finalize-written row: locked pos_cash and card legs never count', () => {
  const builder = orderBuilderFromStoreOrder({
    id: '41', reference: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298',
    status: 'completed', placedAt: '2026-11-17T10:00:00.000Z', currency: 'EUR', pricesIncludeTax: false, customer: null,
    lines: [{ id: '7', productId: 'coffee', name: 'Coffee', quantity: 2, subtotalMinor: 2000, totalMinor: 2000, subtotalTaxMinor: 200, taxMinor: 200 }],
    fees: [], shipping: [], coupons: [], refunds: [], discountMinor: 0, discountTaxMinor: 0, taxLines: [], taxMinor: 200, totalMinor: 2200,
    payments: [{ id: 'p1', method: 'pos_cash', amountMinor: 500 }, { id: 'p2', method: 'stripe', amountMinor: 700 }],
  }, { currency: 'EUR', taxContext: { getTaxRatePpm: () => 100000, pricesIncludeTax: false } });
  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  const row = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 5 } });
  expect(row.payments.map(({ reference }) => reference)).toEqual(['pos_cash', 'stripe', undefined]);
  expect(paymentLedgerRows([{ ...row, sessionId: 'session' }])).toEqual([
    { session_id: 'session', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 1000 },
  ]);
});

it("a payment stamped with another session counts there, not in the order's session", () => {
  const orders = [{ sessionId: 'b', payments: [
    { id: 'p1', method: 'cash' as const, amountMinor: 400, sessionId: 'a' },
    { id: 'p2', method: 'cash' as const, amountMinor: 600 },
  ] }];
  const rows = paymentLedgerRows(orders);
  expect(rows.map((row) => row.session_id)).toEqual(['a', 'b']);
  const cashIn = (id: string) => deriveExpected({ session: { id, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession: rows }).cash;
  expect([cashIn('a'), cashIn('b')]).toEqual([400, 600]);
  expect({ ...takingsByMethod(orders, 'b') }).toEqual({ cash: { amountMinor: 600, count: 1 } });
  expect({ ...takingsByMethod(orders, 'a') }).toEqual({ cash: { amountMinor: 400, count: 1 } });
});

it('derives captured session cash and card net of refunds and non-voided movements', () => {
  // Refund attribution is deferred: this row carries no refund data, so cash nets only
  // against the paid-in/paid-out movements below (WCPOS's row also carried a
  // `refunded_amount` that debited the drawer through the now-removed `attributeRefunds`).
  const result = deriveExpected({
    session: { id: 'session', countedFloatMinor: 10000 },
    ledgerRowsBySession: [
      { session_id: 'session', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 5000 },
      { session_id: 'session', kind: 'card', method_id: 'card', status: 'captured', amountMinor: 3000 },
      { session_id: 'other', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 99900 },
      { session_id: 'session', kind: 'cash', method_id: 'cash', status: 'authorized', amountMinor: 99900 },
    ],
    movements: [
      { id: 'in', session_id: 'session', type: 'paid_in', amountMinor: 2000 },
      { id: 'out', session_id: 'session', type: 'paid_out', amountMinor: 500 },
      { id: 'voided', session_id: 'session', type: 'paid_out', amountMinor: 700, voided_by: 'void' },
      { id: 'void', session_id: 'session', type: 'void', amountMinor: 700, voids: 'voided' },
    ],
  });
  expect(result).toEqual({ cash: 16500, card: 3000 });
});

// TallyUI (registers a2): the test above sets both void markers at once, so either rule alone
// could be deleted unnoticed. Each marker alone must exclude the movement.
it.each([
  ['its own voided_by', [{ id: 'out', session_id: 'session', type: 'paid_out', amountMinor: 700, voided_by: 'gone' }]],
  ['a void row naming it', [
    { id: 'out', session_id: 'session', type: 'paid_out', amountMinor: 700 },
    { id: 'void', session_id: 'session', type: 'void', amountMinor: 700, voids: 'out' },
  ]],
])('excludes a movement voided by %s alone', (_, movements) => {
  const result = deriveExpected({ session: { id: 'session', countedFloatMinor: 10000 }, ledgerRowsBySession: [], movements });
  expect(result).toEqual({ cash: 10000 });
});

const refundFixture = {
  session: { id: 'session', countedFloatMinor: 10000 },
  ledgerRowsBySession: [
    { session_id: 'session', kind: 'cash', method_id: 'cash', status: 'captured', amountMinor: 5000 },
    { session_id: 'session', kind: 'card', method_id: 'card', status: 'captured', amountMinor: 3000 },
  ],
  movements: [{ id: 'out', session_id: 'session', type: 'paid_out', amountMinor: 500 }],
};
const refundRow = (byMethod: Record<string, number>, overrides: Partial<RefundRow> = {}): RefundRow => ({
  id: 'refund', sessionId: 'session', status: 'applied',
  result: { byMethod, totalMinor: 0, refunds: [] }, ...overrides,
});

it('makes one owed row per applied refund leg in the counting session', () => {
  const result = { byMethod: { card: 500 }, totalMinor: 500, refunds: [], owed: [
    { paymentId: 'B', methodId: 'card', totalMinor: 300 }, { paymentId: 'C', methodId: 'stripe', totalMinor: 200 },
  ] };
  const late = refundRow({}, { result, appliedSessionId: 'later' });
  expect(refundOwedRows([late, ...(['pending', 'rejected', 'unsent'] as const).map(status => ({ ...late, status }))])).toStrictEqual([
    { session_id: 'later', kind: 'other', method_id: 'card', status: 'refund_owed', amountMinor: 300 },
    { session_id: 'later', kind: 'other', method_id: 'stripe', status: 'refund_owed', amountMinor: 200 },
  ]);
});

it('ignores malformed stored results, owed lists and amounts', () => {
  const owed = [null, ...[0, -1, 0.1, '1', Number.MAX_SAFE_INTEGER + 1].map(totalMinor => ({ methodId: 'card', totalMinor }))];
  const rows = [undefined, null, 1, { owed: {} }, { owed: null }, { owed }]
    .map(result => refundRow({}, { result: result as RefundRow['result'] }));
  expect(refundOwedRows(rows)).toStrictEqual([]);
});

it('E1: an own-payment-only refund leaves expected tenders and drawer terms unchanged', () => {
  const result = { byMethod: {}, ownPaymentMinor: 500, totalMinor: 500, refunds: [] };
  const input = { ...refundFixture, refunds: [refundRow({}, { result })] };
  expect(deriveExpected(input)).toStrictEqual({ cash: 14500, card: 3000 });
  expect(deriveDrawerTerms(input)).toStrictEqual(deriveDrawerTerms({ ...refundFixture, refunds: [] }));
});

it('E2: a mixed refund lowers expected cash by its tender portion only', () => {
  const result = { byMethod: { cash: 300 }, ownPaymentMinor: 500, totalMinor: 800, refunds: [] };
  expect(deriveExpected({ ...refundFixture, refunds: [refundRow({}, { result })] })).toStrictEqual({ cash: 14200, card: 3000 });
});

it('applied session refunds lower cash and card expected', () => {
  expect(deriveExpected({ ...refundFixture, refunds: [refundRow({ cash: 1500 }), refundRow({ card: 700 })] }))
    .toStrictEqual({ cash: 13000, card: 2300 });
});

it('counts only applied refunds of this session with a result', () => {
  expect(deriveExpected({ ...refundFixture, refunds: [
    refundRow({ cash: 1000 }, { sessionId: 'other' }),
    ...(['pending', 'rejected', 'unsent'] as const).map((status) => refundRow({ cash: 1000 }, { status })),
    refundRow({ cash: 1000 }, { result: undefined }),
  ] })).toStrictEqual({ cash: 14500, card: 3000 });
});

it('#1537: an applied refund counts on its appliedSessionId, else its own sessionId', () => {
  expect(refundCountingSession(refundRow({ cash: 1 }))).toBe('session');
  expect(refundCountingSession(refundRow({ cash: 1 }, { sessionId: 'earlier', appliedSessionId: 'session' }))).toBe('session');
  const late = refundRow({ cash: 1000, card: 400 }, { sessionId: 'earlier', appliedSessionId: 'session' });
  // The session open when it was applied counts it.
  expect(deriveExpected({ ...refundFixture, refunds: [late] })).toStrictEqual({ cash: 13500, card: 2600 });
  // The session it was made in no longer does.
  const ownStampedElsewhere = refundRow({ cash: 1000 }, { appliedSessionId: 'later' });
  expect(deriveExpected({ ...refundFixture, refunds: [ownStampedElsewhere] })).toStrictEqual({ cash: 14500, card: 3000 });
  // A late refund still pending counts nowhere.
  expect(deriveExpected({ ...refundFixture, refunds: [{ ...late, status: 'pending' }] })).toStrictEqual({ cash: 14500, card: 3000 });
});

it('a refunded method with no sales goes negative', () => {
  expect(deriveExpected({ ...refundFixture, refunds: [refundRow({ voucher: 300 })] }))
    .toStrictEqual({ cash: 14500, card: 3000, voucher: -300 });
});

const malformedMethods = [
  { cash: -5 }, { cash: 1.5 }, { cash: NaN }, { cash: '10' }, { '': 10 },
  null, Object.create({ inherited: 1 }),
  [10],
  Object.assign(Object.create({ inherited: 1 }), { cash: 10 }),
];
it('skips malformed refund amounts without changing any tender', () => {
  const refunds = malformedMethods.map((byMethod) => refundRow(byMethod as Record<string, number>));
  expect(deriveExpected({ ...refundFixture, refunds })).toStrictEqual({ cash: 14500, card: 3000 });
});

it('keeps the figures without a refunds argument', () => {
  expect(deriveExpected(refundFixture)).toStrictEqual({ cash: 14500, card: 3000 });
});

it.each(malformedMethods.map((byMethod) => [byMethod]))('refundAmounts skips malformed byMethod %s', (byMethod) => {
  expect(refundAmounts(refundRow(byMethod as Record<string, number>))).toStrictEqual([]);
});

it.each([undefined, null, 10, [], Object.create({ byMethod: { cash: 1 } })])(
  'refundAmounts skips a non-plain result %s', (result) => {
    expect(refundAmounts(refundRow({}, { result: result as RefundRow['result'] }))).toStrictEqual([]);
  },
);

it.each(['applied', 'pending', 'rejected', 'unsent'] as const)('refundAmounts ignores status %s and sessionId', (status) => {
  const byMethod = Object.assign(Object.create(null), { cash: 10, card: 0, bad: -5 });
  const result = Object.assign(Object.create(null), { byMethod, totalMinor: 10, refunds: [] });
  expect(refundAmounts(refundRow({}, { status, sessionId: 'other', result }))).toStrictEqual([['cash', 10], ['card', 0]]);
});
