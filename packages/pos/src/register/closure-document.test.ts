// Ported from WCPOS `next` `3b5331b5c` `closure-document.test.ts` (ADR-032 amendment 1). Money is
// minor units at exponent 2; `ClosureContext.exponent` formats it back to the decimal strings the
// envelope carries, the same way b1's `exportCsv` does.
//
// Deferred until the receipt renderer is copied in (ADR-032, backlog 48) — they need
// `@wcpos/receipt-renderer` and the shipped closure template, neither ported here:
// - "renders the shipped closure template financial sections and matches the fixture field tree"
// - "keeps the closure envelope through printer normalization and formatting"
// - "renders the X-report fixture through the shipped template without a closure number or copy"
// - "renders the offline X-report transaction count %s through the shipped template" (it.each)
// The spec's own count ("2 of 6, 4 deferred") undercounts by one: the source file has 7 `it`
// declarations, not 6. #134 review: "matches the local-row fixture to the server fixture
// key-for-key at every template section" is plain data comparison needing no renderer, so it's
// ported below instead of deferred — 3 of 7 kept, 4 deferred.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { buildClosureDocument, buildXReportDocument, createClosureContext, formatClosureDate, LATE_REFUND_NOTE, notedLateRefundNote, type ClosureContext } from './closure-document';
import closureFixture from './__fixtures__/closure.json';
import closureLocalRow from './__fixtures__/closure-local-row.json';
import type { Closure, RegisterSession } from './schemas';

const dateKeys = [
  'datetime', 'date', 'time', 'datetime_short', 'datetime_long', 'datetime_full', 'date_short',
  'date_long', 'date_full', 'date_ymd', 'date_dmy', 'date_mdy', 'weekday_short', 'weekday_long',
  'day', 'month', 'month_short', 'month_long', 'year',
];
const row: Closure = {
  id: 'c',
  session_id: 's',
  register_id: 'r',
  store_key: '1',
  number: 42,
  opened_at: '2026-09-11T08:00:00Z',
  closed_at: '2026-09-11T17:00:00Z',
  till_expected: { cash: 18000, card: 12000 },
  expected: { cash: 18000, card: 12000 },
  counted: { cash: 17800, card: 12000 },
  variance: { cash: -200, card: 0 },
  period_sales_total_minor: 25000,
  period_refunds_total_minor: 5000,
  perpetual_sales_total_minor: 525000,
  perpetual_refunds_total_minor: 25000,
  unsynced_count: 2,
  unsynced_total_minor: 1200,
  software_version: 'preview',
  // writeClosure's actual shape (session-store.ts): money in breakdowns is minor units too, the
  // same convention as the row itself — buildClosureDocument converts it, not the caller.
  breakdowns: {
    currency: 'USD',
    register_name: 'Main register',
    opened_by_name: 'Alex',
    closed_by_name: 'Alex',
    payment_methods: { cash: { method: 'cash', name: 'Cash', sales_minor: 13000, refunds_minor: 5000 } },
    tax_rates: { vat: { name: 'VAT 20%', net_minor: 16667, tax_minor: 3333, gross_minor: 20000 } },
    opening_float: { expected_minor: 10000, counted_minor: 10000, variance_minor: 0 },
    movements: [
      { type: 'paid_out', amountMinor: 500, reason: 'Petty cash', voided_by: 'sample-void', created_at_gmt: '2026-09-11 10:00:00' },
    ],
    cashiers: ['1'],
    transaction_count: 12,
    refund_count: 2,
  },
  order_ids: [],
  movement_ids: [],
  print_count: 0,
};
const context: ClosureContext = {
  store: { name: 'Shop' },
  currency: 'USD',
  timezone: 'Europe/Madrid',
  locale: 'en-US',
  printedAt: '2026-09-12T09:00:00Z',
  exponent: 2,
  formatMoney: (v) =>
    v === '' ? '' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(v)),
  // Reuses the fixture's own i18n so the key-tree tests below don't manufacture an `i18n` gap
  // that's really just this test's translations being a hand-picked subset.
  i18n: closureFixture.i18n as Record<string, string>,
};
const tenderRow: Closure = {
  ...row,
  counted: { cash: 17800, external: 12000 },
  expected: { cash: 18000, external: 12000 },
  breakdowns: {
    ...row.breakdowns,
    payment_methods: {
      cash: { sales_minor: 13000, refunds_minor: 5000 },
      external: { sales_minor: 12000, refunds_minor: 0 },
    },
  },
};

it('T2: tender labels name the tender and its payment-method row', () => {
  const { closure } = buildClosureDocument(tenderRow, { ...context, tenderLabels: { external: 'Card terminal' } });
  expect(closure.tenders).toMatchObject([{ name: 'cash', label: 'Cash' }, { name: 'external', label: 'Card terminal' }]);
  expect(closure.breakdowns.payment_methods).toMatchObject([
    { method: 'cash', name: 'cash' }, { method: 'external', name: 'Card terminal' },
  ]);
});

it('T3: without tender labels the names are as before and rows carry method', () => {
  const { closure } = buildClosureDocument(tenderRow, context);
  expect(closure.tenders.find((tender) => tender.name === 'external')?.label).toBe('External');
  expect(closure.breakdowns.payment_methods).toMatchObject([
    { method: 'cash', name: 'cash' }, { method: 'external', name: 'external' },
  ]);
});

it('T4: an empty tender label falls back', () => {
  const { closure } = buildClosureDocument(tenderRow, { ...context, tenderLabels: { external: '' } });
  expect(closure.tenders.find((tender) => tender.name === 'external')?.label).toBe('External');
});

it("createClosureContext softwareName names the closure document's software; default TallyUI", () => {
  const options = { currency: 'USD', store: {} };
  expect(buildClosureDocument(row, createClosureContext(options)).software.name).toBe('TallyUI');
  expect(buildClosureDocument(row, createClosureContext({ ...options, softwareName: 'WCPOS' })).software.name).toBe('WCPOS');
});

// Revert: pass local maps/ISO dates directly to Mustache, omit money companions, or mutate recorded data.
it('maps a local snapshot into the server closure envelope and display companions', () => {
  const before = JSON.stringify(row);
  const doc = buildClosureDocument(row, context);
  expect(Object.keys(doc).sort()).toEqual(['closure', 'fiscal', 'i18n', 'order', 'register', 'software', 'store']);
  expect(Object.keys(doc.closure.opened_at).sort()).toEqual([...dateKeys].sort());
  expect(doc.closure.opened_at.time).toBe('10:00');
  expect(doc.closure.opened_at.date_ymd).toBe('2026-09-11');
  expect(doc.closure.tenders[0]).toMatchObject({
    name: 'cash',
    label: 'Cash',
    expected: '180.00',
    expected_display: '$180.00',
    counted_display: '$178.00',
    variance_display: '-$2.00',
    has_variance: true,
    variance_label: 'Short',
    variance_absolute_display: '$2.00',
  });
  expect(doc.closure).toMatchObject({
    has_sales: true,
    has_perpetual: true,
    has_movements: true,
    has_payment_methods: true,
    has_tax_rates: true,
  });
  expect(doc.closure.period_sales_total_display).toBe('$250.00');
  expect(doc.closure.breakdowns.payment_methods).toEqual([
    {
      method: 'cash', name: 'Cash', sales_minor: 13000, refunds_minor: 5000,
      sales: '130.00', refunds: '50.00', sales_display: '$130.00', refunds_display: '$50.00',
    },
  ]);
  expect(doc.closure.breakdowns.tax_rates[0]).toMatchObject({
    net_display: '$166.67',
    tax_display: '$33.33',
    gross_display: '$200.00',
  });
  expect(doc.closure.breakdowns.movements[0]).toMatchObject({
    type_label: 'Paid out',
    voided: true,
    amount_display: '$5.00',
  });
  expect(doc.closure.breakdowns.labels).toMatchObject({ opened_by_name: 'Alex', closed_by_name: 'Alex' });
  expect(doc.fiscal).toMatchObject({
    document_type: 'closure',
    receipt_number: '42',
    is_closure_document: true,
    is_x_report: false,
    is_reprint: false,
    reprint_count: 0,
  });
  expect(doc.register.name).toBe('Main register');
  expect(doc.order).toMatchObject({ currency: 'USD', printed: { time: '11:00' } });
  expect(JSON.stringify(row)).toBe(before);
});
it.each([
  [0, 0, { transaction_count: 0 }, false],
  [0, 0, { transaction_count: 1 }, true],
  [1250, 1250, {}, true],
] as const)('sets has_sales for sales %i, refunds %i and breakdowns %j to %s', (sales, refunds, breakdowns, hasSales) => {
  const doc = buildClosureDocument({
    ...row,
    period_sales_total_minor: sales,
    period_refunds_total_minor: refunds,
    breakdowns,
  }, context);
  expect(doc.closure.has_sales).toBe(hasSales);
});

// Type-only: no assertion runs, but `pnpm typecheck` fails if a caller needs a cast for these
// (closure-trio job 2) — `unsynced_count` is on `Closure` itself, and each movement's `id`/
// `reason` come from `writeClosure`'s own `breakdowns.movements` (session-store.ts).
it("types unsynced_count and each movement's id/reason without a cast", () => {
  const doc = buildClosureDocument(row, context);
  expectTypeOf(doc.closure.unsynced_count).toEqualTypeOf<number>();
  expectTypeOf(doc.closure.breakdowns.movements[0].id).toEqualTypeOf<string>();
  expectTypeOf(doc.closure.breakdowns.movements[0].reason).toEqualTypeOf<string>();
});
// #287: the closure template lives in the apps, so the document carries the approved line ready to print, only when mixed.
it("carries the mixed tax rounding line ready to print, only when the session's sales mixed strategies", () => {
  const mixed = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, tax_rounding_mixed: true } }, context);
  expect(mixed.closure).toMatchObject({ tax_rounding_note:
    "This register's sales used more than one tax rounding method. Each sale's tax is as its receipt showed." });
  expect(buildClosureDocument(row, context).closure).not.toHaveProperty('tax_rounding_note');
});
// ADR-090 ruling 38: a reopened sale's tax rates are its whole order's, and the Z report says so.
it('adds the store-paid tax note when the flag is set', () => {
  const flagged = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, tax_includes_store_paid: true } }, context);
  expect(flagged.closure).toMatchObject({ tax_store_paid_note: 'Tax rates include tax on amounts paid earlier in the store.' });
  expect(buildClosureDocument(row, context).closure).not.toHaveProperty('tax_store_paid_note');
});
it('B3: the Z document prints REFUND_TAX_NOTE and the unassigned refund tax only when set', () => {
  const english = createClosureContext({ currency: 'USD', store: context.store, locale: 'en-US' });
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns,
    refunds_tax_partial: true, refunds_tax_minor: 100, refunds_tax_unassigned_minor: 100 } }, english);
  expect(closure).toMatchObject({
    refund_tax_note: 'Refund tax is shown by rate for returned items and shipping. Refund tax with no recorded rate is listed separately; adjustment refunds and older refunds are in the refund total only.',
    refund_tax_unassigned: { name: 'Refund tax, no recorded rate', amount: '1.00' }, breakdowns: { refunds_tax: '1.00' },
  });
  const plain = buildClosureDocument(row, english).closure;
  expect(plain).not.toHaveProperty('refund_tax_note');
  expect(plain).not.toHaveProperty('refund_tax_unassigned');
  expect(plain.breakdowns).not.toHaveProperty('refunds_tax');
});
it('carries the count and formatted amount of card payments to check on the Z', () => {
  const english = createClosureContext({ currency: context.currency, locale: context.locale, store: context.store });
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns,
    cards_to_check: { count: 1, amount_minor: 700 } } }, english);
  expect(closure.has_cards_to_check).toBe(true);
  expect(closure.cards_to_check).toEqual({ name: 'Card payments to check', count: 1, amount: '7.00', amount_display: '$7.00' });
});

it('10 unbooked names and formats held cash only when the closure records it', () => {
  const english = createClosureContext({ currency: 'EUR', locale: 'en-US', store: context.store });
  const sale = { ...row, till_expected: { cash: 10000 }, expected: { cash: 10000 }, counted: { cash: 10600 },
    variance: { cash: 600 }, period_sales_total_minor: 0, period_refunds_total_minor: 0,
    breakdowns: { opening_float: { counted_minor: 10000, drawer_count_minor: 10600, held_minor: 600 } } };
  const { closure } = buildClosureDocument({ ...sale, breakdowns: { ...sale.breakdowns,
    held_cash_not_in_sales: { amount_minor: 600, order_ids: ['local'] },
  } }, english);
  expect(closure.has_held_cash_not_in_sales).toBe(true);
  expect(closure.held_cash_not_in_sales).toEqual({
    name: 'Held at opening, not in these sales', amount: '6.00', amount_display: '€6.00', order_ids: ['local'],
  });
  const plain = buildClosureDocument(sale, english).closure;
  expect(plain).not.toHaveProperty('has_held_cash_not_in_sales');
  expect(plain).not.toHaveProperty('held_cash_not_in_sales');
});

const heldOutSale = { sale_id: 'local', store_order_id: '42', amount_minor: 600, cash_minor: 600, currency: 'EUR',
  reason: 'not_booked', confirmed_by: 'manager', confirmed_by_name: 'Manager', confirmed_at: row.closed_at };

it('20 held out prints the sale and confirmation on the Z only when present', () => {
  const english = createClosureContext({ currency: 'EUR', locale: 'en-US', timezone: 'UTC', store: context.store });
  const sale = { ...row, till_expected: { cash: 10000 }, expected: { cash: 10000 }, counted: { cash: 10600 },
    variance: { cash: 600 }, period_sales_total_minor: 0, period_refunds_total_minor: 0,
    breakdowns: { held_out_sales: [heldOutSale] } };
  const { closure, i18n } = buildClosureDocument(sale, english);
  expect(i18n.variance_note).toBe('Difference note');
  expect(closure.has_held_out_sales).toBe(true);
  expect(closure.held_out_sales).toStrictEqual([{
    name: 'Sale held out of this close', sale_id: 'local', store_order_id: '42',
    amount: '6.00', amount_display: '€6.00', cash: '6.00', cash_display: '€6.00',
    confirmed_by_name: 'Manager', confirmed_at: closure.closed_at,
  }]);
  expect(closure.has_variance_note).toBe(true);
  expect(closure.breakdowns.variance_note).toBe(
    `One sale of €6.00 (store order 42), paid on the store's page, was held out of this close because it could not be added to this session. Confirmed by Manager, ${closure.closed_at.datetime}. It is added to the next session.`,
  );
  expect(sale.breakdowns).not.toHaveProperty('variance_note');
  const plain = buildClosureDocument(row, english).closure;
  expect(plain).not.toHaveProperty('has_held_out_sales');
  expect(plain).not.toHaveProperty('held_out_sales');
  expect(plain).not.toHaveProperty('has_variance_note');
  expect(plain.breakdowns).not.toHaveProperty('variance_note');
});

it('21 held out keeps the count note and appends one sentence per sale only in the document', () => {
  const english = createClosureContext({ currency: 'EUR', locale: 'en-US', timezone: 'UTC', store: context.store });
  const count = { variance_note: 'Till was short' };
  const plain = buildClosureDocument({ ...row, breakdowns: count }, english).closure;
  expect(plain.has_variance_note).toBe(true);
  expect(plain.breakdowns.variance_note).toBe('Till was short');
  expect(plain).not.toHaveProperty('has_held_out_sales');
  const breakdowns = { ...count, held_out_sales: [heldOutSale] };
  const both = buildClosureDocument({ ...row, breakdowns }, english).closure;
  const sentence = `One sale of €6.00 (store order 42), paid on the store's page, was held out of this close because it could not be added to this session. Confirmed by Manager, ${both.closed_at.datetime}. It is added to the next session.`;
  expect(both.has_variance_note).toBe(true);
  expect(both.breakdowns.variance_note).toBe(`Till was short ${sentence}`);
  expect(breakdowns.variance_note).toBe('Till was short');
  const other = { sale_id: 'other', store_order_id: null, amount_minor: 300, cash_minor: 200, confirmed_at: row.closed_at };
  const multiple = buildClosureDocument({ ...row, breakdowns: { held_out_sales: [heldOutSale, other] } }, english).closure;
  expect(multiple.held_out_sales?.[1]).toMatchObject({ store_order_id: '', confirmed_by_name: '', amount_display: '€3.00', cash_display: '€2.00' });
  expect(multiple.breakdowns.variance_note).toBe(
    `${sentence} One sale of €3.00, paid on the store's page, was held out of this close because it could not be added to this session. Confirmed ${multiple.closed_at.datetime}. It is added to the next session.`,
  );
  const byId = buildClosureDocument({ ...row, breakdowns: { held_out_sales: [{ ...other, confirmed_by: '7' }] } }, english).closure;
  expect(byId.held_out_sales?.[0].confirmed_by_name).toBe('7');
});

it('G3: the Z names the owed amount and count without prompting a payout', () => {
  const english = createClosureContext({ currency: context.currency, locale: context.locale, store: context.store });
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, terminal_refunds_owed: { count: 1, amount_minor: 300 } } }, english);
  expect(closure.has_terminal_refunds_owed).toBe(true);
  expect(closure.terminal_refunds_owed).toEqual({ name: 'Refunds owed', count: 1, amount: '3.00', amount_display: '$3.00' });
});

it('G0: the Z leaves out both owed keys without a frozen summary', () => {
  const { closure } = buildClosureDocument(row, context);
  expect(closure).not.toHaveProperty('has_terminal_refunds_owed');
  expect(closure).not.toHaveProperty('terminal_refunds_owed');
});

it('omits both card payments to check keys when there is no frozen summary', () => {
  const { closure } = buildClosureDocument(row, context);
  expect(closure).not.toHaveProperty('has_cards_to_check');
  expect(closure).not.toHaveProperty('cards_to_check');
});

// Revert: omit local copy marking or number the X-report.
it('marks local copies but never numbers or persists an X-report', () => {
  expect(buildClosureDocument({ ...row, print_count: 2 }, context).fiscal).toMatchObject({
    is_reprint: true,
    reprint_count: 2,
  });
  const session: RegisterSession = {
    id: 's',
    register_id: 'r',
    status: 'open',
    opened_at_gmt: row.opened_at,
    counted_float_minor: 10000,
  };
  const doc = buildXReportDocument(session, { ...context, expected: { cash: 11000 } });
  expect(doc.closure).not.toHaveProperty('number');
  expect(doc.fiscal).toMatchObject({
    document_type: 'xreport',
    is_closure_document: true,
    receipt_number: '',
    is_x_report: true,
    is_reprint: false,
  });
  expect(doc.closure.tenders[0].expected).toBe('110.00');
});

// Ported (#134 review): plain data comparison, no renderer needed. WCPOS's server sent
// four-decimal strings; a2's own store-currency exponent (2 here) isn't portable to an exact
// `toEqual` against the fixture's money values, so those are checked against the local row's own
// figures converted at that exponent instead — this is what would have caught a real closure's
// frozen minor-unit breakdowns rendering as '' (#134's defect 1).
it('matches the local-row fixture to the server fixture key-for-key at every template section', () => {
  const local = closureLocalRow as unknown as Closure;
  const server = closureFixture;
  const doc = buildClosureDocument(local, { ...context, softwareName: 'WCPOS', i18n: server.i18n as Record<string, string> });
  expect(doc.closure.tenders[0]).toMatchObject({ name: 'cash', expected: '180.00', counted: '178.00', variance: '-2.00' });
  expect(doc.closure.tenders[1]).toMatchObject({ name: 'card', expected: '120.00', counted: '120.00', variance: '0.00' });
  expect(doc.closure.breakdowns.payment_methods[0]).toMatchObject({ sales: '130.00', refunds: '50.00' });
  expect(doc.closure.breakdowns.payment_methods[1]).toMatchObject({ sales: '120.00', refunds: '0.00' });
  expect(doc.closure.breakdowns.tax_rates[0]).toMatchObject({ net: '166.67', tax: '33.33', gross: '200.00' });
  expect(doc.closure.breakdowns.opening_float).toMatchObject({ expected: '100.00', counted: '100.00', variance: '0.00' });
  expect(doc.closure.breakdowns.movements[0]).toMatchObject({ amount: '5.00' });
  const asMoney = (v: unknown) => v as Record<string, string>;
  for (const value of [
    doc.closure.tenders[0].expected, asMoney(doc.closure.breakdowns.payment_methods[0]).sales,
    asMoney(doc.closure.breakdowns.tax_rates[0]).net, asMoney(doc.closure.breakdowns.opening_float).expected,
    asMoney(doc.closure.breakdowns.movements[0]).amount,
  ])
    expect(value).not.toBe('');
  // Key shape matches the server fixture's own template sections, where nothing in a2's row is
  // extra (tenders and dates are built fresh, not spread from a frozen row).
  expect(Object.keys(doc.closure.tenders[0]).sort()).toEqual(Object.keys(server.closure.tenders[0]).sort());
  expect(Object.keys(doc.closure.opened_at).sort()).toEqual(Object.keys(server.closure.opened_at).sort());
  // Non-money fields match the server fixture exactly.
  expect(doc.closure.breakdowns.labels).toMatchObject(server.closure.breakdowns.labels);
  expect((doc.closure.breakdowns.cashiers as { name: string }[]).map((c) => c.name)).toEqual(
    server.closure.breakdowns.cashiers.map((c) => c.name),
  );
  expect(doc.i18n).toEqual(server.i18n);
  expect(doc.software).toEqual(server.software);
  expect(doc.closure).toMatchObject({ number: 42, unsynced_count: 2 });
  expect(doc.closure.breakdowns).toMatchObject({ transaction_count: 12, refund_count: 2 });
  expect(doc.register.name).toBe(server.register.name);
  expect(doc.fiscal).toMatchObject(server.fiscal);
});

// TallyUI-only (#134 second review): every fixture above uses a 2-decimal currency, so a mutation
// hard-coding exponent 2 in `minorToDecimal`'s callers would still pass them all. JPY (0 decimal
// places) exercises every conversion site: tenders, payment_methods, tax_rates, opening_float,
// movements and the closure's own totals.
it("formats a closure's money at a non-2 exponent (JPY, exponent 0)", () => {
  const jpyContext: ClosureContext = { ...context, currency: 'JPY', exponent: 0 };
  const doc = buildClosureDocument(row, jpyContext);
  expect(doc.closure.tenders[0]).toMatchObject({ expected: '18000', counted: '17800', variance: '-200' });
  expect((doc.closure as unknown as Record<string, string>).period_sales_total).toBe('25000');
  expect(doc.closure.breakdowns.payment_methods[0]).toMatchObject({ sales: '13000', refunds: '5000' });
  expect(doc.closure.breakdowns.tax_rates[0]).toMatchObject({ net: '16667', tax: '3333', gross: '20000' });
  expect(doc.closure.breakdowns.opening_float).toMatchObject({ expected: '10000', counted: '10000', variance: '0' });
  expect(doc.closure.breakdowns.movements[0]).toMatchObject({ amount: '500' });
});

// TallyUI-only: the pinned key-tree snapshot (ADR-032). The WCPOS fixture is a hand-authored
// preview payload for the shipped closure template, not `buildClosureDocument`'s own output, so
// its key tree differs from ours in specific, listed ways rather than matching byte for byte.
type Json = Record<string, unknown> | unknown[] | string | number | boolean | null;
function keyPaths(value: Json, prefix = ''): string[] {
  if (Array.isArray(value))
    return value.length
      ? [...new Set(value.flatMap((item) => keyPaths(item as Json, `${prefix}[]`)))]
      : [`${prefix}[]`];
  if (value && typeof value === 'object')
    return Object.keys(value)
      .sort()
      .flatMap((key) => keyPaths((value as Record<string, Json>)[key], prefix ? `${prefix}.${key}` : key));
  return [prefix];
}
const fixtureTree = new Set(keyPaths(closureFixture as Json));

// Local-only: a2's own row fields with no server-template counterpart (id/session metadata,
// sync/print bookkeeping, `till_expected`), the `store`/`register.id` context TallyUI always
// carries, `order.printed`'s date keys (the fixture's `order` has no `printed` field at all) and
// `fiscal`'s server-issuance fields (immutable id, hash, QR payload, tax-agency code, signature,
// document label, sequence, signed-at, extra fields — none of which a local document can carry).
// `breakdowns.register_name`/`opened_by_name`/`closed_by_name` (and, through the `_name` filter,
// `labels.register_name`) are WCPOS's own `envelope()` behaviour, not a TallyUI change: the
// fixture's hand-authored `breakdowns`/`labels` just don't happen to carry them. The `*_minor`/
// `amountMinor` breakdown fields (#134 review) are left alongside their decimal conversions
// rather than stripped, so both are present.
const closureLocalOnly = [
  'closure.breakdowns.closed_by_name',
  'closure.breakdowns.labels.register_name',
  'closure.breakdowns.movements[].amountMinor',
  'closure.breakdowns.opened_by_name',
  'closure.breakdowns.opening_float.counted_minor',
  'closure.breakdowns.opening_float.expected_minor',
  'closure.breakdowns.opening_float.variance_minor',
  'closure.breakdowns.payment_methods[].refunds_minor',
  'closure.breakdowns.payment_methods[].sales_minor',
  'closure.breakdowns.register_name',
  'closure.breakdowns.tax_rates[].gross_minor',
  'closure.breakdowns.tax_rates[].net_minor',
  'closure.breakdowns.tax_rates[].tax_minor',
  // TallyUI's own flag (ADR-094): false on a closure with no cash rounding.
  'closure.has_cash_rounding',
  'closure.id',
  'closure.movement_ids[]',
  'closure.order_ids[]',
  'closure.print_count',
  'closure.register_id',
  'closure.session_id',
  'closure.software_version',
  'closure.till_expected.card',
  'closure.till_expected.cash',
  'fiscal.document_label',
  'fiscal.extra_fields[]',
  'fiscal.hash',
  'fiscal.immutable_id',
  'fiscal.qr_payload',
  'fiscal.sequence',
  'fiscal.signature_excerpt',
  'fiscal.signed_at',
  'fiscal.tax_agency_code',
  'order.printed.date',
  'order.printed.date_dmy',
  'order.printed.date_full',
  'order.printed.date_long',
  'order.printed.date_mdy',
  'order.printed.date_short',
  'order.printed.date_ymd',
  'order.printed.datetime',
  'order.printed.datetime_full',
  'order.printed.datetime_long',
  'order.printed.datetime_short',
  'order.printed.day',
  'order.printed.month',
  'order.printed.month_long',
  'order.printed.month_short',
  'order.printed.time',
  'order.printed.weekday_long',
  'order.printed.weekday_short',
  'order.printed.year',
  'register.id',
  'store.name',
].sort();
// Server-only: none — a2's `store_id` (sourced from `store_key`) already carries the fixture's
// only closure-level key ours didn't otherwise have.
const closureServerOnly: string[] = [];
it("matches the WCPOS closure fixture's key tree for buildClosureDocument, apart from the listed differences", () => {
  const docTree = new Set(keyPaths(buildClosureDocument(row, context) as unknown as Json));
  expect([...docTree].filter((key) => !fixtureTree.has(key)).sort()).toEqual(closureLocalOnly);
  expect([...fixtureTree].filter((key) => !docTree.has(key)).sort()).toEqual(closureServerOnly);
});

const xSession: RegisterSession = {
  id: 's',
  register_id: 'r',
  store_key: '1',
  status: 'open',
  opened_at_gmt: row.opened_at,
  counted_float_minor: 17800,
  expected_float_minor: 18000,
  counted: { cash: 17800, card: 12000 },
};
it('T5: the X-report uses tender labels too', () => {
  const { closure } = buildXReportDocument(xSession, {
    ...context, expected: { external: 100 }, tenderLabels: { external: 'Card terminal' },
    breakdowns: { payment_methods: { external: { method: 'external', sales: '1.00', refunds: '0.00' } } },
  });
  expect(closure.tenders.find((tender) => tender.name === 'external')?.label).toBe('Card terminal');
  expect(closure.breakdowns.payment_methods).toMatchObject([{ method: 'external', name: 'Card terminal' }]);
});

// buildXReportDocument's own `context.breakdowns` merge is unchanged by this review (only
// buildClosureDocument's frozen, minor-unit breakdowns needed the fix): it still expects decimal
// strings, so this stays a separate, decimal-shaped breakdowns object, not `row.breakdowns`.
const xBreakdowns = {
  currency: 'USD',
  register_name: 'Main register',
  opened_by_name: 'Alex',
  closed_by_name: 'Alex',
  payment_methods: { cash: { method: 'cash', name: 'Cash', sales: '130.00', refunds: '50.00' } },
  tax_rates: { vat: { name: 'VAT 20%', net: '166.67', tax: '33.33', gross: '200.00' } },
  movements: [
    { type: 'paid_out', amount: '5.00', reason: 'Petty cash', voided_by: 'sample-void', created_at_gmt: '2026-09-11 10:00:00' },
  ],
  cashiers: ['1'],
  transaction_count: 12,
  refund_count: 2,
};
const xContext: ClosureContext = { ...context, breakdowns: xBreakdowns, expected: { cash: 18000, card: 12000 } };
// Local-only for the X-report: same as the closure's, minus the fields a session never carries
// (`session_id`, `till_expected`, `print_count`, `software_version`, the sync id lists).
// Server-only: a closure's own `number`, its four period/perpetual totals and `unsynced_total`
// (and their `_display` companions) and `unsynced_count` — none of which an open X-report has.
const xreportLocalOnly = closureLocalOnly.filter(
  (key) =>
    ![
      'closure.session_id',
      'closure.till_expected.cash',
      'closure.till_expected.card',
      'closure.print_count',
      'closure.software_version',
      'closure.movement_ids[]',
      'closure.order_ids[]',
      // The X-report's own `breakdowns` merge is unchanged (still decimal-shaped), so it never
      // carries the closure's leftover `*_minor`/`amountMinor` fields.
      'closure.breakdowns.movements[].amountMinor',
      'closure.breakdowns.opening_float.counted_minor',
      'closure.breakdowns.opening_float.expected_minor',
      'closure.breakdowns.opening_float.variance_minor',
      'closure.breakdowns.payment_methods[].refunds_minor',
      'closure.breakdowns.payment_methods[].sales_minor',
      'closure.breakdowns.tax_rates[].gross_minor',
      'closure.breakdowns.tax_rates[].net_minor',
      'closure.breakdowns.tax_rates[].tax_minor',
    ].includes(key),
);
// `_display` companions for these totals are still present (they're `undefined` inputs to
// `formatMoney`, which returns `''`, not an absent key), so only the bare totals are missing.
const xreportServerOnly = [
  'closure.number',
  'closure.period_sales_total',
  'closure.period_refunds_total',
  'closure.perpetual_sales_total',
  'closure.perpetual_refunds_total',
  'closure.unsynced_total',
  'closure.unsynced_count',
].sort();
it("matches the WCPOS closure fixture's key tree for buildXReportDocument, apart from the listed differences", () => {
  const docTree = new Set(keyPaths(buildXReportDocument(xSession, xContext) as unknown as Json));
  expect([...docTree].filter((key) => !fixtureTree.has(key)).sort()).toEqual([...xreportLocalOnly].sort());
  expect([...fixtureTree].filter((key) => !docTree.has(key)).sort()).toEqual(xreportServerOnly);
});
it('reads a tender named like an Object.prototype member as its own entry, not an inherited one', () => {
  const doc = buildClosureDocument({
    ...row,
    till_expected: { cash: 18000, constructor: 500 },
    expected: { cash: 18000, constructor: 500 },
    counted: { cash: 17800, constructor: 500 },
    variance: { cash: -200 },
  }, context);
  expect(doc.closure.tenders.find((tender) => tender.name === 'constructor')).toMatchObject({
    label: 'Constructor', expected: '5.00', counted: '5.00', has_variance: false,
  });
});

it('writes an opening float with no counted value as unknown (null), never 0 (#1261)', () => {
  const uncountedRow: Closure = {
    ...row,
    breakdowns: {
      ...row.breakdowns,
      opening_float: { expected_minor: 10000, variance_minor: null },
    },
  };
  const doc = buildClosureDocument(uncountedRow, context);
  expect(doc.closure.breakdowns.opening_float).toMatchObject({
    expected_minor: 10000, counted_minor: null, counted: null,
  });
});

// ADR-094: the session's cash rounding is its own Z line, so the tax rates' gross plus the rounding is the period sales.
it('the Z document shows cash rounding as a decimal with its display, and has_cash_rounding false when the key is absent', () => {
  const rounded = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, cash_rounding_minor: -2 } }, context);
  expect(rounded.closure).toMatchObject({ has_cash_rounding: true, cash_rounding: { amount: '-0.02', amount_display: '-$0.02' } });
  expect(rounded.closure.breakdowns.cash_rounding).toBe('-0.02');
  // A v0 row written before the key existed reads as no rounding.
  for (const plain of [row, closureLocalRow as unknown as Closure]) {
    const doc = buildClosureDocument(plain, context);
    expect(doc.closure.has_cash_rounding).toBe(false);
    expect(doc.closure).not.toHaveProperty('cash_rounding');
    expect(doc.closure.breakdowns).not.toHaveProperty('cash_rounding');
  }
});

it('#1537: the Z document lists late refunds with display fields and the note, and a closure without them has none', () => {
  const late_refunds = [
    { refund_id: 'late-1', order_id: 'order-1', session_id: 'earlier', by_method: { cash: 1005 }, amount_minor: 1005,
      tax_minor: 91, tax_rates: [{ rate_ppm: 100_000, net_minor: 912, tax_minor: 91 }], cash_rounding_minor: -2 },
    { refund_id: 'late-2', order_id: 'order-2', session_id: 'earlier', by_method: { cash: 600, card: 400 }, amount_minor: 1000,
      tax_partial: true },
  ];
  const english = createClosureContext({ currency: 'USD', store: context.store, locale: 'en-US' });
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, late_refunds } }, english);
  expect(closure.has_late_refunds).toBe(true);
  expect(closure.late_refund_note).toBe(LATE_REFUND_NOTE);
  expect(closure.late_refund_note).toBe("Late refunds were made in an earlier session and paid out from this drawer. Their tax and rounding are listed with them, not in this report's tax and rounding totals.");
  expect(closure.late_refunds).toMatchObject([
    { name: 'Late refund', refund_id: 'late-1', amount: '10.05', amount_display: '$10.05', tax: '0.91', tax_display: '$0.91',
      cash_rounding: '-0.02', cash_rounding_display: '-$0.02', tax_rates: [{ rate_ppm: 100_000, net: '9.12', tax: '0.91' }] },
    { name: 'Late refund', refund_id: 'late-2', amount: '10.00', amount_display: '$10.00', cash: '6.00', cash_display: '$6.00',
      by_method: { cash: '6.00', card: '4.00' }, tax_partial: true },
  ]);
  expect(closure.late_refunds?.[0]).toMatchObject({ cash: '10.05', cash_display: '$10.05', by_method: { cash: '10.05' } });
  expect(closure.late_refunds?.[1]).not.toHaveProperty('tax');
  expect(closure.late_refunds?.[1]).not.toHaveProperty('cash_rounding');
  expect(closure.breakdowns.late_refunds).toHaveLength(2);
  const plain = buildClosureDocument(row, english).closure;
  for (const key of ['has_late_refunds', 'late_refunds', 'late_refund_note']) expect(plain).not.toHaveProperty(key);
  expect(plain.breakdowns).not.toHaveProperty('late_refunds');
  const french = createClosureContext({ currency: 'EUR', store: {}, labels: { late_refund: 'Remboursement tardif' } });
  expect(buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, late_refunds } }, french).closure.late_refunds?.[0].name)
    .toBe('Remboursement tardif');
});

it('E1: names discarded sales and distinguishes taken money from an unreadable parked total', () => {
  const eur = createClosureContext({ currency: 'EUR', store: {} });
  const discarded_parked_sales = [
    { draft_id: 'sale', total_minor: 1500, by_method: { cash: 300, card: 400 }, customer: 'Alex', approved_by: 'mgr' },
    { draft_id: 'raw', total_minor: 850, by_method: {}, unreadable: true },
  ];
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, discarded_parked_sales } }, eur);
  expect(closure.has_discarded_parked_sales).toBe(true);
  expect(closure.discarded_parked_sales).toMatchObject([
    { draft_id: 'sale', name: 'Discarded parked sale sale', customer: 'Alex', approved_by: 'mgr', approved_by_name: 'mgr',
      unreadable: false, note: '', currency: 'EUR', amount: '7.00', amount_display: eur.formatMoney('7.00') },
    { draft_id: 'raw', name: 'Discarded parked sale raw', unreadable: true, note: 'Recorded at park, payments unreadable',
      amount: '8.50', amount_display: eur.formatMoney('8.50') },
  ]);
});

it('E2: a discarded JPY sale uses yen units and not the EUR formatter', () => {
  const eur = createClosureContext({ currency: 'EUR', store: {} });
  const discarded_parked_sales = [{ draft_id: 'yen', currency: 'JPY', by_method: { cash: 1500 } }];
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, discarded_parked_sales } }, eur);
  expect(closure.discarded_parked_sales).toMatchObject([{ currency: 'JPY', amount: '1500', amount_display: '1500 JPY' }]);
});

it('L3: discarded cash fields appear only when recorded, with amounts after the unreadable note', () => {
  const eur = createClosureContext({ currency: 'EUR', locale: 'en-US', store: {} });
  const discarded_parked_sales = [
    { draft_id: 'both', by_method: {}, cash_given_back_minor: 400, cash_kept_minor: 300 },
    { draft_id: 'one', by_method: {}, currency: 'JPY', cash_kept_minor: 1500 },
    { draft_id: 'none', by_method: {} },
    { draft_id: 'raw', by_method: {}, unreadable: true, cash_given_back_minor: 400 },
  ];
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, discarded_parked_sales } }, eur);
  const empty = { customer: '', approved_by: '', approved_by_name: '', discarded_at: Object.fromEntries(dateKeys.map(key => [key, ''])),
    unreadable: false, currency: 'EUR', amount: null, amount_display: '' };
  expect(closure.discarded_parked_sales).toStrictEqual([
    { ...empty, draft_id: 'both', name: 'Discarded parked sale both', cash_given_back: '4.00', cash_kept: '3.00',
      note: 'Cash given back €4.00; Cash kept in the drawer €3.00' },
    { ...empty, draft_id: 'one', name: 'Discarded parked sale one', currency: 'JPY', cash_kept: '1500', note: 'Cash kept in the drawer 1500 JPY' },
    { ...empty, draft_id: 'none', name: 'Discarded parked sale none', note: '' },
    { ...empty, draft_id: 'raw', name: 'Discarded parked sale raw', unreadable: true, cash_given_back: '4.00',
      note: 'Recorded at park, payments unreadable; Cash given back €4.00' },
  ]);
});

it('E3: without discarded sales the closure has no discarded sale section', () => {
  const { closure } = buildClosureDocument(row, context);
  expect(closure).not.toHaveProperty('has_discarded_parked_sales');
  expect(closure).not.toHaveProperty('discarded_parked_sales');
});

describe('changes of payment method on the printed report (#3618)', () => {
  const at = '2026-12-31T11:00:00.000Z';
  const entry = { order_id: 'order', sale: '1001', payment_id: 'p', amount_minor: 1200, from_method: 'cash', from_method_id: 'pos_cash', to_method: 'external', to_method_id: 'pos_card', by: '7', by_name: 'Pat', at };
  const cheque = { ...entry, from_method: 'external', from_method_id: 'pos_card', to_method_id: 'cheque' };
  const document = (tender_corrections: unknown, tender_corrections_unconfirmed: unknown, tenderLabels?: Record<string, string>) =>
    buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, tender_corrections, tender_corrections_unconfirmed } } as typeof row,
      createClosureContext({ currency: 'EUR', locale: 'en-US', store: {}, ...(tenderLabels ? { tenderLabels } : {}) })).closure as Record<string, unknown>;
  const names = (list: unknown) => (list as { from_name: string; to_name: string }[]).map(({ from_name, to_name }) => [from_name, to_name]);

  it('TCR17: names the confirmed changes, with the cashier and the approver', () => {
    const formatted = formatClosureDate(at, createClosureContext({ currency: 'EUR', locale: 'en-US', store: {} }));
    const closure = document([entry, { ...entry, payment_id: 'q', amount_minor: 1500, currency: 'JPY', by_name: undefined, approved_by: '2', approved_by_name: 'Kim' }, { ...entry, sale: '' }], undefined);
    expect(closure).toMatchObject({ has_tender_corrections: true, tender_corrections: [
      { payment_id: 'p', order_id: 'order', sale: '1001', name: 'Sale 1001', from_name: 'Cash', to_name: 'External', by: 'Pat', changed_at: formatted, currency: 'EUR', amount: '12.00', amount_display: '€12.00' },
      { payment_id: 'q', by: '7', approver: 'Kim', currency: 'JPY', amount: '1500', amount_display: '1500 JPY' },
    ] });
    expect(closure.tender_corrections).toHaveLength(2);
    expect((closure.tender_corrections as object[])[0]).not.toHaveProperty('approver');
    expect(closure).not.toHaveProperty('has_tender_corrections_unconfirmed');
  });

  it('TCR18: names the changes the store has not confirmed on a list of their own', () => {
    const closure = document(undefined, [entry]);
    expect(closure).toMatchObject({ has_tender_corrections_unconfirmed: true,
      tender_corrections_unconfirmed: [{ payment_id: 'p', sale: '1001', name: 'Sale 1001', from_name: 'Cash', to_name: 'External', amount_display: '€12.00' }] });
    expect(closure).not.toHaveProperty('has_tender_corrections');
  });

  it('TCR19: a report without a change has no such section', () => {
    const closure = document([], 'none');
    for (const key of ['has_tender_corrections', 'has_tender_corrections_unconfirmed']) expect(closure).not.toHaveProperty(key);
  });

  it('TCR20: two methods of one kind are told apart, by the shop\'s names or by their ids', () => {
    expect(names(document([cheque], [cheque]).tender_corrections)).toEqual([['pos_card', 'cheque']]);
    expect(names(document([cheque], [cheque]).tender_corrections_unconfirmed)).toEqual([['pos_card', 'cheque']]);
    const labels = { pos_card: 'Terminal', cheque: 'Cheque' };
    expect(names(document([cheque, entry], undefined, labels).tender_corrections)).toEqual([['Terminal', 'Cheque'], ['Cash', 'Terminal']]);
    // A name for the kind only does not make them one.
    expect(names(document([cheque, entry], undefined, { external: 'Bank card' }).tender_corrections)).toEqual([['pos_card', 'cheque'], ['Cash', 'Bank card']]);
    // An object's own words are no names.
    expect(names(document([{ ...cheque, to_method_id: 'constructor' }], undefined, labels).tender_corrections)).toEqual([['Terminal', 'constructor']]);
  });

  it('TCR21: the document carries the approved headings and note', () => {
    const { i18n } = createClosureContext({ currency: 'EUR', locale: 'en-US', store: {} });
    expect(i18n).toMatchObject({ tender_corrections: 'Payment methods changed', tender_corrections_unconfirmed: 'Payment changes not confirmed',
      tender_corrections_unconfirmed_note: 'These amounts are counted under the old method. Your store may count them under the new one.' });
  });
});

it('NS19: the document names payments taken outside a session, and has no such section without one', () => {
  const eur = createClosureContext({ currency: 'EUR', locale: 'en-US', store: {} });
  const entry = { payment_id: 'p', sale_id: 'sale', method: 'cash', amount_minor: 600, taken_at: '2026-12-21T11:00:00.000Z', counted: true };
  const taken_outside_session = [entry, { ...entry, payment_id: 'q', method: 'external', counted: false },
    { ...entry, payment_id: 'r', counted: false, discarded: true, currency: 'JPY', amount_minor: 1500 }, { ...entry, payment_id: '' }];
  const plain = buildClosureDocument(row, eur).closure;
  const closure = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, taken_outside_session } }, eur).closure;
  expect(closure.taken_outside_session).toMatchObject([
    { payment_id: 'p', sale_id: 'sale', name: 'Cash taken outside a session sale', method: 'cash', counted: true, discarded: false,
      note: 'Counted in this session', currency: 'EUR', amount: '6.00', amount_display: '€6.00' },
    { payment_id: 'q', name: 'Payment taken outside a session sale', method: 'external', counted: false, note: 'Not counted in this session' },
    { payment_id: 'r', discarded: true, note: 'Not counted in this session; The sale was discarded', currency: 'JPY', amount: '1500', amount_display: '1500 JPY' },
  ]);
  expect(closure).toStrictEqual({ ...plain, has_taken_outside_session: true, taken_outside_session: closure.taken_outside_session,
    breakdowns: { ...plain.breakdowns, taken_outside_session } });
  expect(plain).not.toHaveProperty('has_taken_outside_session');
  expect(plain).not.toHaveProperty('taken_outside_session');
});

it('PW42: the document says a payment sent without a session is in the sales total', () => {
  const eur = createClosureContext({ currency: 'EUR', locale: 'en-US', store: {} });
  const entry = { payment_id: 'p', sale_id: 'sale', method: 'cash', amount_minor: 600, taken_at: '2026-12-21T11:00:00.000Z', counted: false };
  const taken_outside_session = [{ ...entry, in_sales: true }, { ...entry, payment_id: 'q' }];
  expect(buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, taken_outside_session } }, eur).closure.taken_outside_session).toMatchObject([
    { payment_id: 'p', counted: false, note: 'Not counted in this session; In the sales total' }, { payment_id: 'q', counted: false, note: 'Not counted in this session' },
  ]);
});

it('E4: an unreadable sale without a recorded total has a note but no amount', () => {
  const eur = createClosureContext({ currency: 'EUR', store: {} });
  const discarded_parked_sales = [{ draft_id: 'raw', by_method: {}, unreadable: true }];
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, discarded_parked_sales } }, eur);
  expect(closure.discarded_parked_sales).toMatchObject([{ draft_id: 'raw', amount: null, amount_display: '', note: 'Recorded at park, payments unreadable' }]);
});

it('E5: a readable discarded sale with no money on this Z has a name and approver but no amount', () => {
  const eur = createClosureContext({ currency: 'EUR', store: {} });
  const discarded_parked_sales = [{ draft_id: 'earlier', by_method: {}, approved_by: 'mgr' }];
  const { closure } = buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, discarded_parked_sales } }, eur);
  expect(closure.discarded_parked_sales).toMatchObject([{
    name: 'Discarded parked sale earlier', approved_by_name: 'mgr', amount: null, amount_display: '', note: '',
  }]);
});

it("the Z document's rounding line is labelled and the printed figures add up", () => {
  const rounded: Closure = { ...row, period_sales_total_minor: 1000, breakdowns: { ...row.breakdowns,
    tax_rates: { 100000: { name: 'Tax 10%', net_minor: 911, tax_minor: 91, gross_minor: 1002 } }, cash_rounding_minor: -2 } };
  const eur = createClosureContext({ currency: 'EUR', store: {} });
  const { closure } = buildClosureDocument(rounded, eur);
  expect(closure.cash_rounding).toMatchObject({ name: 'Rounding', amount: '-0.02', amount_display: eur.formatMoney('-0.02') });
  expect(closure.cash_rounding?.amount_display).not.toBe('');
  const minorOf = (decimal: unknown) => Math.round(Number(decimal) * 100);
  const taxGross = closure.breakdowns.tax_rates.reduce((sum, rate) => sum + minorOf((rate as Record<string, unknown>).gross), 0);
  expect(taxGross + minorOf(closure.cash_rounding?.amount)).toBe(minorOf(closure.period_sales_total));
  expect(closure.period_sales_total).toBe('10.00');
  const french = createClosureContext({ currency: 'EUR', store: {}, labels: { cash_rounding: 'Arrondi' } });
  expect(buildClosureDocument(rounded, french).closure.cash_rounding?.name).toBe('Arrondi');
});

it('shows drawer count and held cash as decimals only on X and Z reports that have them', () => {
  const session: RegisterSession = { id: 's', register_id: 'r', status: 'open', opened_at_gmt: row.opened_at, counted_float_minor: 10000 };
  const opening_float = { counted_minor: 10000, drawer_count_minor: 10600, held_minor: 600 };
  const z = buildClosureDocument({ ...row, breakdowns: { opening_float } }, context);
  const x = buildXReportDocument({ ...session, opening_counted_minor: 10600, opening_held_minor: 600 }, context);
  for (const doc of [x, z]) expect(doc.closure.breakdowns.opening_float).toMatchObject({ counted: '100.00', drawer_count: '106.00', held: '6.00' });
  for (const doc of [buildClosureDocument(row, context), buildXReportDocument(session, context)]) {
    expect(doc.closure.breakdowns.opening_float).not.toHaveProperty('drawer_count');
    expect(doc.closure.breakdowns.opening_float).not.toHaveProperty('held');
  }
});

const noted_late_refunds = [
  { refund_id: 'paid', session_id: 'A', order_id: 'one', answer: 'paid_out', closure_number: 14,
    amount_minor: 1234, by_method: { cash: 1000, card: 234 }, tax_minor: 91, cash_rounding_minor: -2,
    tax_rates: [{ rate_ppm: 100000, net_minor: 910, tax_minor: 91 }] },
  { refund_id: 'card', session_id: 'B', order_id: 'two', answer: 'no_cash', closure_number: 15,
    amount_minor: 400, by_method: { card: 400 }, tax_unassigned_minor: 12 },
];
const withNoted = { ...row, breakdowns: { ...row.breakdowns, noted_late_refunds } };
const notedText = 'These refunds were made in an earlier session and are in no figure of this report.';
const notedCashText = notedText + ' Cash paid out before this session opened can show as a shortage where the drawer was next counted: at an earlier close, or at this opening.';

it('E19 R14 says cash can show as a shortage and mentions a takeover only without a finite closure number', () => {
  const cash = { by_method: { cash: 500 } };
  const numbered = { ...cash, closure_number: 44 };
  const card = { by_method: { card: 500 } };
  const takeover = notedText + ' Cash paid out before this session opened can show as a shortage where the drawer was next counted: at an earlier close, at this opening, or on another till that took the register over.';
  expect(notedLateRefundNote([cash])).toBe(takeover);
  expect(notedLateRefundNote([numbered])).toBe(notedCashText);
  expect(notedLateRefundNote([numbered, cash])).toBe(takeover);
  expect(notedLateRefundNote([card])).toBe(notedText);
  expect(notedLateRefundNote([numbered, card])).toBe(notedCashText);
});

it('W11 adds the shortage sentence only for finite positive cash', () => {
  expect(notedLateRefundNote([noted_late_refunds[0]])).toBe(notedCashText);
  for (const rows of [[noted_late_refunds[1]], [{ by_method: { cash: 0 } }], [{ by_method: { cash: Infinity } }],
    undefined, null, 'x', [null, 'x', {}]]) {
    expect(notedLateRefundNote(rows)).toBe(notedText);
  }
});

it('W12 prints the shortage sentence for a mixed list but omits it for a card alone', () => {
  expect(buildClosureDocument(withNoted, context).closure.noted_late_refund_note).toBe(notedCashText);
  const cardOnly = { ...row, breakdowns: { ...row.breakdowns, noted_late_refunds: [noted_late_refunds[1]] } };
  expect(buildClosureDocument(cardOnly, context).closure.noted_late_refund_note).toBe(notedText);
});

it('W13 omits all three noted fields from an X report even with noted rows in the breakdowns', () => {
  const session: RegisterSession = { id: 's', register_id: 'r', status: 'open', opened_at_gmt: row.opened_at, counted_float_minor: 10000 };
  const { closure } = buildXReportDocument(session, { ...context, breakdowns: { noted_late_refunds } });
  for (const key of ['has_noted_late_refunds', 'noted_late_refunds', 'noted_late_refund_note']) expect(closure).not.toHaveProperty(key);
});

it('P1 prints the two kinds of noted late refund with original closure numbers and decimals', () => {
  const { closure } = buildClosureDocument(withNoted, createClosureContext({ currency: 'USD', store: {}, locale: 'en-US' }));
  expect(closure.has_noted_late_refunds).toBe(true);
  expect(closure.noted_late_refund_note).toBe(notedLateRefundNote(noted_late_refunds));
  expect(closure.noted_late_refund_note).toBe(notedCashText);
  expect(closure.noted_late_refunds).toMatchObject([
    { name: 'Late refund, paid out before this session', closure_number: 14, amount: '12.34', cash: '10.00',
      cash_display: '$10.00', by_method: { cash: '10.00', card: '2.34' }, tax: '0.91', cash_rounding: '-0.02',
      tax_rates: [{ net: '9.10', tax: '0.91' }] },
    { name: 'Late refund, no cash', closure_number: 15, amount: '4.00', by_method: { card: '4.00' }, tax_unassigned: '0.12' },
  ]);
  expect(closure.noted_late_refunds?.[1]).not.toHaveProperty('cash');
  expect(closure.breakdowns.noted_late_refunds).toMatchObject([{ amount: '12.34' }, { amount: '4.00' }]);
  expect(closure).not.toHaveProperty('late_refunds');
});

it('P2 omits every noted late refund field on a Z without them', () => {
  const { closure } = buildClosureDocument(row, context);
  for (const key of ['has_noted_late_refunds', 'noted_late_refunds', 'noted_late_refund_note']) expect(closure).not.toHaveProperty(key);
  expect(closure.breakdowns).not.toHaveProperty('noted_late_refunds');
});

it.each([['JPY', '1234', '1000'], ['KWD', '1.234', '1.000']])('P3 uses the %s exponent', (currency, amount, cash) => {
  const { closure } = buildClosureDocument(withNoted, createClosureContext({ currency, store: {} }));
  expect(closure.noted_late_refunds?.[0]).toMatchObject({ amount, cash, by_method: { cash } });
});

const cardContext = createClosureContext({ currency: 'USD', store: {}, locale: 'en-US', timezone: 'UTC' });
const confirmed = { order_id: 'o', payment_id: 'p', state: 'captured', session_id: 's', method: 'card',
  closure_number: 12, closed_at: '2026-12-21T12:00:00Z', amount_minor: 800, sale_count: 1 };
const failed = { ...confirmed, order_id: 'f', payment_id: 'q', state: 'failed', amount_minor: -500, sale_count: -1 };
const lateCards = { lines: [confirmed, failed], in_minor: 800, out_minor: 500, net_minor: 300, sale_count: 0,
  tax_rates: [{ rate_ppm: 200000, code: 'VAT', net_minor: 667, tax_minor: 133 }, { rate_ppm: 0, net_minor: -500, tax_minor: 0 }] };
const withCards = (late_card_payments: unknown) =>
  buildClosureDocument({ ...row, breakdowns: { ...row.breakdowns, late_card_payments } }, cardContext).closure;

it('D1 the Z lists both changes by name and sign with separate stored totals and tax', () => {
  const z = withCards(lateCards);
  expect(z.has_late_card_payments).toBe(true);
  expect(z.late_card_payments).toMatchObject({
    name: 'Card payments decided after their session closed',
    note: "These payments belong to earlier sessions. They are not in this report's sales, takings or tax.",
    lines: [
      { order_id: 'o', payment_id: 'p', name: 'Confirmed', state: 'captured', closure_number: 12, closed_at: { date: 'Dec 21, 2026' },
        amount: '8.00', amount_display: '$8.00', sale_count: 1 },
      { order_id: 'f', payment_id: 'q', name: 'Not taken', state: 'failed', closure_number: 12, closed_at: { date: 'Dec 21, 2026' },
        amount: '-5.00', amount_display: '-$5.00', sale_count: -1 },
    ], unknown: [], in: '8.00', in_display: '$8.00', out: '5.00', out_display: '$5.00', net: '3.00', net_display: '$3.00', sale_count: 0,
    tax_rates: [
      { rate: '20', code: 'VAT', net: '6.67', net_display: '$6.67', tax: '1.33', tax_display: '$1.33' },
      { rate: '0', net: '-5.00', net_display: '-$5.00', tax: '0.00', tax_display: '$0.00' },
    ],
  });
  expect(z.breakdowns.late_card_payments).toStrictEqual(lateCards);
});

it('D2 distinguishes an open hold from released and unspecified holds', () => {
  const lines = [{ ...failed, hold_released: false }, { ...failed, hold_released: true }, failed];
  expect(withCards({ lines }).late_card_payments?.lines.map(line => line.name))
    .toEqual(['Not taken, hold still open', 'Not taken', 'Not taken']);
});

it('D3 an unknown payment alone has its own note and unsigned amount outside the totals', () => {
  const z = withCards({ lines: [], unknown: [{ ...failed, amount_minor: 500 }], in_minor: 0, out_minor: 0, net_minor: 0, sale_count: 0 });
  expect(z.has_late_card_payments).toBe(true);
  expect(z.late_card_payments).toMatchObject({
    lines: [], in: '0.00', out: '0.00', net: '0.00', sale_count: 0,
    unknown: [{ name: 'Not taken', state: 'failed', amount: '5.00', amount_display: '$5.00',
      note: "Session #12 was closed by an earlier version, so this till can't tell whether its report counted this payment." }],
  });
  expect(z.late_card_payments?.unknown[0]).not.toHaveProperty('sale_count');
});

it.each([{}, { late_card_payments: null }, { late_card_payments: [] }, { late_card_payments: { lines: [] } }])('D4 no late cards for %j', breakdowns => {
  const z = buildClosureDocument({ ...row, breakdowns }, cardContext).closure;
  expect(z).not.toHaveProperty('has_late_card_payments');
  expect(z).not.toHaveProperty('late_card_payments');
});

it('D5 omits a bad line and an invalid total without losing a valid line or recomputing totals', () => {
  const z = withCards({ ...lateCards, lines: [{ ...confirmed, amount_minor: '5' }, failed], in_minor: '5' });
  expect(z.late_card_payments?.lines).toMatchObject([{ payment_id: 'q', amount: '-5.00' }]);
  expect(z.late_card_payments).not.toHaveProperty('in');
  expect(z.late_card_payments).not.toHaveProperty('in_display');
  expect(z.late_card_payments?.net).toBe('3.00');
  expect(JSON.stringify(z)).not.toContain('NaN');
});

it('D6 prints zero when only the sale count changes', () => {
  expect(withCards({ lines: [{ ...confirmed, amount_minor: 0 }] }).late_card_payments?.lines)
    .toMatchObject([{ amount: '0.00', amount_display: '$0.00', sale_count: 1 }]);
});

const carried = { count: 2, amount_minor: 1200, carried: [confirmed, { order_id: 'a', payment_id: 'b', session_id: 'old', amount_minor: 400 }] };

it('D7 the X report never adds late or carried card fields', () => {
  const session: RegisterSession = { id: 's', register_id: 'r', status: 'open', opened_at_gmt: row.opened_at, counted_float_minor: 10000 };
  const { closure } = buildXReportDocument(session, { ...cardContext, breakdowns: { late_card_payments: lateCards, cards_to_check: carried } });
  expect(closure).not.toHaveProperty('has_late_card_payments');
  expect(closure).not.toHaveProperty('late_card_payments');
  expect(closure.cards_to_check).not.toHaveProperty('carried');
});

it('D8 late card figures leave this session’s amounts, payment methods and tax rates alone', () => {
  const plain = buildClosureDocument(row, cardContext).closure;
  const z = withCards(lateCards);
  expect(z.expected).toEqual(plain.expected);
  expect(z.counted).toEqual(plain.counted);
  expect(z.variance).toEqual(plain.variance);
  expect(z.period_sales_total).toEqual(plain.period_sales_total);
  expect(z.breakdowns.payment_methods).toEqual(plain.breakdowns.payment_methods);
  expect(z.breakdowns.tax_rates).toEqual(plain.breakdowns.tax_rates);
});

it('D9 adds carried origins only when present and retains the original summary', () => {
  const summary = (cards_to_check: unknown) => buildClosureDocument({ ...row, breakdowns: { cards_to_check } }, cardContext).closure.cards_to_check;
  const original = { name: 'Card payments to check', count: 2, amount: '12.00', amount_display: '$12.00' };
  expect(summary({ count: 2, amount_minor: 1200 })).toStrictEqual(original);
  expect(summary(carried)).toMatchObject({ ...original, carried: [
    { order_id: 'o', payment_id: 'p', closure_number: 12, closed_at: { date: 'Dec 21, 2026' }, amount: '8.00', amount_display: '$8.00' },
    { order_id: 'a', payment_id: 'b', closure_number: null, closed_at: { date: '' }, amount: '4.00', amount_display: '$4.00' },
  ] });
});
