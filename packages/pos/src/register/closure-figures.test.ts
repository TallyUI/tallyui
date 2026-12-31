import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import closureFixture from './__fixtures__/closure.json';
import closureLocalRow from './__fixtures__/closure-local-row.json';
import { closureFigures } from './closure-figures';

const local = closureLocalRow.breakdowns;
const withBreakdowns = (overrides: Record<string, unknown>) => ({ breakdowns: { ...local, ...overrides } });

it('reads a closure writeClosure wrote', () => {
  expect(closureFigures(withBreakdowns({ items_sold: 6, discount_minor: 150, discount_count: 1 }))).toEqual({
    discardedParkedSales: [], takenOutsideSession: [], heldOutSales: [], tenderCorrections: [], tenderCorrectionsUnconfirmed: [],
    openingFloat: { expectedMinor: 10000, countedMinor: 10000, varianceMinor: 0 },
    paymentMethods: [
      { id: 'cash', salesMinor: 13000, refundsMinor: 5000 },
      { id: 'card', salesMinor: 12000, refundsMinor: 0 },
    ],
    taxRates: [{ key: 'vat', name: 'VAT 20%', netMinor: 16667, taxMinor: 3333, grossMinor: 20000 }],
    movements: [{
      id: 'movement-fixture', type: 'paid_out', amountMinor: 500, reason: 'Petty cash', voided: true,
      createdAtGmt: '2026-09-11T10:00:00Z', createdBy: '1',
    }],
    transactionCount: 12, itemsSold: 6, discountMinor: 150, discountCount: 1, refundCount: 2,
    cashiers: [{ id: '1', name: 'Alex' }],
    taxRoundingMixed: false, taxIncludesStorePaid: false,
  });
});

// The store's own document carries decimal strings, never the `*_minor` money writeClosure writes:
// none of its money is read, its counts and cashiers are.
it('reads a closure adopted from the store', () => {
  expect(closureFigures(closureFixture.closure)).toEqual({
    discardedParkedSales: [], takenOutsideSession: [], heldOutSales: [], tenderCorrections: [], tenderCorrectionsUnconfirmed: [],
    openingFloat: {}, paymentMethods: [], taxRates: [], movements: [],
    transactionCount: 12, refundCount: 2,
    cashiers: [{ id: '1', name: 'Alex' }],
    taxRoundingMixed: false, taxIncludesStorePaid: false,
  });
  expect(closureFigures({ breakdowns: {} })).toEqual({
    discardedParkedSales: [], takenOutsideSession: [], heldOutSales: [], tenderCorrections: [], tenderCorrectionsUnconfirmed: [],
    openingFloat: {}, paymentMethods: [], taxRates: [], movements: [], cashiers: [],
    taxRoundingMixed: false, taxIncludesStorePaid: false,
  });
});

it.each([{ discount_minor: 150 }, { discount_count: 1 }, { discount_minor: Infinity, discount_count: 1 },
  { discount_minor: 150, discount_count: 1.5 }])('omits both discount figures unless both are integers: %j', (discounts) => {
  const figures = closureFigures(withBreakdowns(discounts));
  expect(figures).not.toHaveProperty('discountMinor');
  expect(figures).not.toHaveProperty('discountCount');
});

it('omits items sold unless it is an integer', () => {
  expect(closureFigures(withBreakdowns({ items_sold: '6' }))).not.toHaveProperty('itemsSold');
  expect(closureFigures(withBreakdowns({ items_sold: 1.5 }))).not.toHaveProperty('itemsSold');
});

it('a missing opening float is unknown, never 0 (#1261)', () => {
  const { opening_float: _float, ...rest } = local;
  expect(closureFigures({ breakdowns: rest }).openingFloat).toEqual({});
  const nulls = closureFigures(withBreakdowns({ opening_float: { expected_minor: null, counted_minor: null, variance_minor: null } }));
  expect(nulls.openingFloat).toEqual({});
  expect(nulls.openingFloat).not.toHaveProperty('countedMinor', 0);
  const odd = closureFigures(withBreakdowns({ opening_float: { expected_minor: '100', variance_minor: Number.NaN } }));
  expect(odd.openingFloat).toEqual({});
  const counts = closureFigures(withBreakdowns({ transaction_count: null, refund_count: '2' }));
  expect([counts.transactionCount, counts.refundCount]).toEqual([undefined, undefined]);
});

it('A3/A4: reads only whole discard cash amounts', () => {
  const rows = closureFigures(withBreakdowns({ discarded_parked_sales: [
    { draft_id: 'one', cash_given_back_minor: 400, cash_kept_minor: 300 },
    { draft_id: 'two', cash_given_back_minor: 1.5, cash_kept_minor: '300' }, { draft_id: 'three' },
  ] })).discardedParkedSales;
  expect(rows).toStrictEqual([
    { draftId: 'one', byMethod: {}, unreadable: false, cashGivenBackMinor: 400, cashKeptMinor: 300 },
    { draftId: 'two', byMethod: {}, unreadable: false }, { draftId: 'three', byMethod: {}, unreadable: false },
  ]);
});

it('F1: reads discarded sale details, dropping missing ids and non-integer method amounts', () => {
  const entry = { draft_id: 'sale', parked_at: '09:00', customer: 'Alex', total_minor: 800, by_method: { cash: 600, card: 1.5 },
    approved_by: 'mgr', approved_by_name: 'Sam', discarded_at: '10:00', reason: 'Cancelled', unreadable: true, currency: 'USD' };
  expect(closureFigures(withBreakdowns({ discarded_parked_sales: [entry, {}, { draft_id: '' }] })).discardedParkedSales).toEqual([
    { draftId: 'sale', parkedAt: '09:00', customer: 'Alex', totalMinor: 800, byMethod: { cash: 600 }, approvedBy: 'mgr',
      approvedByName: 'Sam', discardedAt: '10:00', reason: 'Cancelled', unreadable: true, currency: 'USD' },
  ]);
  expect(closureFigures({ breakdowns: {} }).discardedParkedSales).toEqual([]);
});

it('TCR16: reads the changes of payment method, confirmed and waiting, dropping a row it cannot name', () => {
  const entry = { order_id: 'order', sale: '1001', payment_id: 'p', amount_minor: 1200, from_method: 'cash', from_method_id: 'pos_cash', to_method: 'external', to_method_id: 'pos_card', by: '7', by_name: 'Pat', at: '2026-12-31T11:00:00.000Z' };
  const read = { orderId: 'order', sale: '1001', paymentId: 'p', amountMinor: 1200, from: { method: 'cash', methodId: 'pos_cash' }, to: { method: 'external', methodId: 'pos_card' }, by: '7', byName: 'Pat', at: entry.at };
  const bare = { order_id: 'order', sale: '1001', payment_id: 'q', amount_minor: 5, from_method: 'external', to_method: 'cash', by: '7', at: entry.at };
  const rows = [entry, null, {}, 'x', { ...entry, order_id: '' }, { ...entry, sale: 5 }, { ...entry, payment_id: undefined }, { ...entry, amount_minor: 1.5 }, { ...entry, amount_minor: '5' },
    { ...entry, from_method: null }, { ...entry, to_method: '' }, { ...entry, by: undefined }, { ...entry, at: 'soon' }, bare,
    { ...entry, currency: 'JPY', approved_by: '2', approved_by_name: 'Kim' }];
  const wanted = [read, { orderId: 'order', sale: '1001', paymentId: 'q', amountMinor: 5, from: { method: 'external' }, to: { method: 'cash' }, by: '7', at: entry.at },
    { ...read, currency: 'JPY', approvedBy: '2', approvedByName: 'Kim' }];
  const both = closureFigures(withBreakdowns({ tender_corrections: rows, tender_corrections_unconfirmed: [entry] }));
  expect(both.tenderCorrections).toStrictEqual(wanted);
  expect(both.tenderCorrectionsUnconfirmed).toStrictEqual([read]);
  const waiting = closureFigures(withBreakdowns({ tender_corrections: entry, tender_corrections_unconfirmed: rows }));
  expect(waiting.tenderCorrections).toStrictEqual([]);
  expect(waiting.tenderCorrectionsUnconfirmed).toStrictEqual(wanted);
  expect(closureFigures(withBreakdowns({})).tenderCorrectionsUnconfirmed).toStrictEqual([]);
});

it('NS19: reads payments taken outside a session, dropping a row without its payment, sale, method, whole amount or time', () => {
  const entry = { payment_id: 'p', sale_id: 'sale', method: 'cash', amount_minor: 600, taken_at: '2026-12-21T11:00:00.000Z', counted: true };
  const read = { paymentId: 'p', saleId: 'sale', method: 'cash', amountMinor: 600, takenAt: entry.taken_at, counted: true, discarded: false };
  const taken_outside_session = [entry, null, {}, { ...entry, payment_id: '' }, { ...entry, sale_id: undefined }, { ...entry, method: null },
    { ...entry, amount_minor: 600.5 }, { ...entry, amount_minor: '600' }, { ...entry, taken_at: 'soon' },
    { ...entry, payment_id: 'q', method: 'external', counted: 'yes', discarded: true, currency: 'JPY' }];
  expect(closureFigures(withBreakdowns({ taken_outside_session })).takenOutsideSession).toStrictEqual([
    read, { ...read, paymentId: 'q', method: 'external', counted: false, discarded: true, currency: 'JPY' }]);
  expect(closureFigures(withBreakdowns({ taken_outside_session: entry })).takenOutsideSession).toStrictEqual([]);
});

it.each([{}, { amount_minor: null }, { amount_minor: 1.5 }, { amount_minor: 0 }, { amount_minor: -1 }])(
  '12 unbooked omits held cash without a positive whole amount %j', (summary) => {
    expect(closureFigures(withBreakdowns({ held_cash_not_in_sales: summary }))).not.toHaveProperty('heldCashNotInSales');
  },
);

it('19 held out reads only sales with an id and whole amounts', () => {
  const entry = { sale_id: 'local', store_order_id: '42', amount_minor: 600, cash_minor: 600, currency: 'EUR',
    confirmed_by: '7', confirmed_by_name: 'Pat', confirmed_at: '2026-12-21T11:00:00Z' };
  for (const breakdowns of [{}, { held_out_sales: null }, { held_out_sales: entry }, { held_out_sales: 'bad' }]) {
    expect(closureFigures({ breakdowns }).heldOutSales).toStrictEqual([]);
  }
  const held_out_sales = [
    null, {}, entry, { ...entry, amount_minor: 600.5 }, { ...entry, cash_minor: 1.5 },
    { amount_minor: 600, cash_minor: 600 }, { ...entry, sale_id: '' }, { ...entry, cash_minor: null },
    { sale_id: 'other', store_order_id: null, amount_minor: 1000, cash_minor: 600 },
  ];
  expect(closureFigures({ breakdowns: { held_out_sales } }).heldOutSales).toStrictEqual([
    { saleId: 'local', storeOrderId: '42', amountMinor: 600, cashMinor: 600, currency: 'EUR',
      confirmedBy: '7', confirmedByName: 'Pat', confirmedAt: entry.confirmed_at },
    { saleId: 'other', amountMinor: 1000, cashMinor: 600 },
  ]);
});

it('G3: reads the frozen count and amount of refunds owed', () => {
  expect(closureFigures(withBreakdowns({ terminal_refunds_owed: { count: 1, amount_minor: 300 } })).terminalRefundsOwed)
    .toEqual({ count: 1, amountMinor: 300 });
});

it.each([null, { count: 0, amount_minor: 300 }, { count: -1, amount_minor: 300 }, { count: 1.5, amount_minor: 300 },
  { count: '1', amount_minor: 300 }, { count: 1 }, { count: 1, amount_minor: 1.5 }, { count: 1, amount_minor: '300' },
])('G0: omits a malformed owed summary: %j', (summary) => {
  expect(closureFigures(withBreakdowns({ terminal_refunds_owed: summary }))).not.toHaveProperty('terminalRefundsOwed');
});

it('reads the frozen count and amount of card payments to check', () => {
  expect(closureFigures(withBreakdowns({ cards_to_check: { count: 2, amount_minor: 1200 } })).cardsToCheck)
    .toEqual({ count: 2, amountMinor: 1200, carried: [] });
});

it.each([{}, { cards_to_check: null }, { cards_to_check: { count: '2', amount_minor: 1200 } },
  { cards_to_check: { count: 2 } }, { cards_to_check: { count: 1.5, amount_minor: 100 } },
  { cards_to_check: { count: 0, amount_minor: 0 } }, { cards_to_check: { count: -1, amount_minor: 600 } },
])('omits an absent or malformed card summary: %j', (breakdowns) => {
  expect(closureFigures({ breakdowns }).cardsToCheck).toBeUndefined();
});

it('drops a payment method or tax rate whose money is not an integer', () => {
  const figures = closureFigures(withBreakdowns({
    payment_methods: {
      cash: { name: 'Cash', sales_minor: 100, refunds_minor: 0 },
      card: { sales_minor: '12.00', refunds_minor: 0 },
      gift: { sales_minor: 1.5, refunds_minor: 0 },
      voucher: { sales_minor: 100 },
    },
    tax_rates: {
      vat: { net_minor: 100, tax_minor: 20, gross_minor: 120 },
      gst: { net_minor: 100, tax_minor: null, gross_minor: 120 },
    },
  }));
  expect(figures.paymentMethods).toEqual([{ id: 'cash', name: 'Cash', salesMinor: 100, refundsMinor: 0 }]);
  expect(figures.taxRates).toEqual([{ key: 'vat', netMinor: 100, taxMinor: 20, grossMinor: 120 }]);
});

it('a bare string cashier becomes id and name', () => {
  const figures = closureFigures(withBreakdowns({ cashiers: ['7', { id: '8' }, { id: '9', name: 'Sam' }, 42, null] }));
  expect(figures.cashiers).toEqual([{ id: '7', name: '7' }, { id: '8', name: '8' }, { id: '9', name: 'Sam' }]);
});

// Revert: cast `breakdowns.opening_float` or `breakdowns.cashiers` in closure-document.ts again.
it('pos reads the closure opening float and cashiers through closureFigures', () => {
  const source = readFileSync(path.join(process.cwd(), 'packages/pos/src/register/closure-document.ts'), 'utf8');
  expect(source).toContain('closureFigures(');
  expect(source).not.toContain('breakdowns.opening_float as');
  expect(source).not.toContain('breakdowns.cashiers ?? []) as');
});

it('keeps the original drawer count and held cash alongside the opening float', () => {
  const opening_float = { counted_minor: 10000, drawer_count_minor: 10600, held_minor: 600 };
  expect(closureFigures(withBreakdowns({ opening_float })).openingFloat)
    .toStrictEqual({ countedMinor: 10000, drawerCountMinor: 10600, heldMinor: 600 });
});

const card = { order_id: 'o', payment_id: 'p', state: 'captured', session_id: 's', method: 'card',
  closure_number: 12, closed_at: '2026-12-21T12:00:00Z', amount_minor: 800 };
const failed = { ...card, order_id: 'f', payment_id: 'q', state: 'failed', amount_minor: -500 };
const readLate = (late_card_payments: unknown) => closureFigures(withBreakdowns({ late_card_payments })).lateCardPayments;

it('D1 reads both signs, sale counts and the stored late card totals by rate', () => {
  expect(readLate({ lines: [{ ...card, sale_count: 1 }, { ...failed, sale_count: -1 }],
    in_minor: 800, out_minor: 500, net_minor: 300, sale_count: 0,
    tax_rates: [{ rate_ppm: 200000, code: 'VAT', net_minor: 667, tax_minor: 133 }, { rate_ppm: 0, net_minor: -500, tax_minor: 0 }],
  })).toStrictEqual({
    lines: [
      { orderId: 'o', paymentId: 'p', state: 'captured', holdOpen: false, closureNumber: 12, closedAt: card.closed_at, amountMinor: 800, saleCount: 1 },
      { orderId: 'f', paymentId: 'q', state: 'failed', holdOpen: false, closureNumber: 12, closedAt: card.closed_at, amountMinor: -500, saleCount: -1 },
    ], unknown: [], inMinor: 800, outMinor: 500, netMinor: 300, saleCount: 0,
    taxRates: [{ ratePpm: 200000, code: 'VAT', netMinor: 667, taxMinor: 133 }, { ratePpm: 0, netMinor: -500, taxMinor: 0 }],
  });
});

it('D2 only an explicitly unreleased failed payment has an open hold', () => {
  const lines = [{ ...failed, hold_released: false }, { ...failed, hold_released: true }, failed, { ...card, hold_released: false }];
  expect(readLate({ lines })?.lines.map(line => line.holdOpen)).toEqual([true, false, false, false]);
});

it('D3 unknown alone keeps the unsigned amount outside the totals', () => {
  expect(readLate({ lines: [], unknown: [{ ...failed, amount_minor: 500 }] })).toStrictEqual({
    lines: [], taxRates: [], unknown: [{ orderId: 'f', paymentId: 'q', state: 'failed', holdOpen: false,
      closureNumber: 12, closedAt: card.closed_at, amountMinor: 500 }],
  });
});

it.each([undefined, null, [], { lines: [] }, { lines: [null], unknown: [{}] }])('D4 omits empty late cards %j', value => {
  expect(closureFigures(withBreakdowns({ late_card_payments: value }))).not.toHaveProperty('lateCardPayments');
});

it('D5 drops bad rows and omits malformed totals independently', () => {
  const lines = [{ ...card, amount_minor: '5' }, { ...card, order_id: '' }, { ...card, payment_id: 1 },
    { ...card, state: 'uncertain' }, { ...card, closure_number: 1.2 }, { ...card, closed_at: 4, sale_count: '1' }];
  const rates = [{ rate_ppm: '0', net_minor: 5, tax_minor: 0 }, { rate_ppm: 0, net_minor: 5, tax_minor: null }];
  expect(readLate({ lines, unknown: [null], in_minor: '5', out_minor: NaN, net_minor: 1.2, sale_count: null, tax_rates: rates }))
    .toStrictEqual({ lines: [{ orderId: 'o', paymentId: 'p', state: 'captured', holdOpen: false, closureNumber: 12, amountMinor: 800 }],
      unknown: [], taxRates: [] });
});

it('D6 keeps a zero change with a sale count', () => {
  expect(readLate({ lines: [{ ...card, amount_minor: 0, sale_count: 1 }] })?.lines).toMatchObject([{ amountMinor: 0, saleCount: 1 }]);
});

it('D9 reads carried origins when known and skips malformed entries', () => {
  const summary = (carried: unknown) => closureFigures(withBreakdowns({ cards_to_check: { count: 2, amount_minor: 1200, carried } })).cardsToCheck;
  const older = { order_id: 'a', payment_id: 'b', session_id: 'earlier', amount_minor: 400 };
  expect(summary([card, older, { ...card, session_id: null }, { ...card, amount_minor: '7' }])?.carried).toStrictEqual([
    { orderId: 'o', paymentId: 'p', sessionId: 's', closureNumber: 12, closedAt: card.closed_at, amountMinor: 800 },
    { orderId: 'a', paymentId: 'b', sessionId: 'earlier', amountMinor: 400 },
  ]);
  expect(summary({})?.carried).toEqual([]);
});
