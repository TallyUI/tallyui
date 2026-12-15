import type { AnyCommandEnvelope, CommandResult, CommandWarning, OrderCreateEnvelope, OrderCreatePayload, OrderUpdateEnvelope, OrderUpdatePayload } from '@tallyui/core';
import { knownWarnings, parseCommandResult } from '@tallyui/core';
import { expect, it, vi } from 'vitest';
import { createVendureOrderTransport, VendureOrderPrecisionError, vendureOrderCreateResultToIso, vendureOrderCreateToStore } from './order-wire';

function fixture(unit = 100): OrderCreatePayload {
  return {
    clientOrderId: 'sale', createdAt: '2026-12-15T12:00:00Z', currency: 'EUR', pricesIncludeTax: false,
    subtotalMinor: 15 * unit, discountMinor: 2 * unit, taxMinor: 3 * unit, totalMinor: 17 * unit,
    lines: [{ clientLineId: 'line', variantId: 'variant', quantity: 1, unitPriceMinor: 13 * unit,
      regularUnitPriceMinor: 14 * unit, discountMinor: 2 * unit }],
    fees: [{ clientFeeId: 'fee', name: 'Handling', amountMinor: 4 * unit, taxStatus: 'taxable', taxMinor: unit }],
    shipping: [{ clientShippingId: 'ship', name: 'Post', amountMinor: 3 * unit, taxStatus: 'taxable', taxMinor: 2 * unit }],
    coupons: [{ code: 'DEAL', couponId: 'coupon', discountMinor: 3 * unit, discountTaxMinor: unit,
      lines: [{ clientLineId: 'line', discountMinor: 3 * unit, discountTaxMinor: unit }] }],
    payments: [{ clientPaymentId: 'cash', method: 'cash', amountMinor: 10 * unit, tenderedMinor: 12 * unit, changeMinor: 2 * unit },
      { clientPaymentId: 'card', method: 'external', amountMinor: 7 * unit, reference: 'receipt' }],
    cashRoundings: [{ paymentId: 'cash', minor: -unit }],
    taxByRate: [{ ratePpm: 200000, netMinor: 10 * unit, taxMinor: 2 * unit, grossMinor: 12 * unit },
      { ratePpm: 200000, netMinor: 5 * unit, taxMinor: unit, grossMinor: 6 * unit }],
    display: { currency: 'EUR', exponent: 2, taxInclusive: false, subtotalMinor: 1500, discountMinor: 200,
      taxMinor: 300, totalMinor: 1700, orderDiscountMinor: 0, lines: [{ clientLineId: 'line', amountMinor: 1100, discounts: [] }] },
  };
}

type MoneyPaths<T, P extends string = ''> = T extends object ? {
  [Key in keyof T & string]-?: Key extends (P extends '' ? 'display' : never) ? never
    : Key extends `${string}Minor` | 'minor' ? `${P}${Key}`
    : NonNullable<T[Key]> extends readonly (infer Item)[] ? MoneyPaths<Item, `${P}${Key}[].`>
    : MoneyPaths<NonNullable<T[Key]>, `${P}${Key}.`>
}[keyof T & string] : never;
const MONEY_PATHS = [
  'subtotalMinor', 'discountMinor', 'taxMinor', 'totalMinor',
  'lines[].unitPriceMinor', 'lines[].regularUnitPriceMinor', 'lines[].discountMinor',
  'fees[].amountMinor', 'fees[].taxMinor', 'shipping[].amountMinor', 'shipping[].taxMinor',
  'coupons[].discountMinor', 'coupons[].discountTaxMinor', 'coupons[].lines[].discountMinor', 'coupons[].lines[].discountTaxMinor',
  'payments[].amountMinor', 'payments[].tenderedMinor', 'payments[].changeMinor', 'cashRoundings[].minor',
  'taxByRate[].netMinor', 'taxByRate[].taxMinor', 'taxByRate[].grossMinor',
] as const;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
// Keep both payloads' non-display money fields in exact agreement with the paths exercised below.
const _samePayloadPaths: Equal<MoneyPaths<OrderCreatePayload>, MoneyPaths<OrderUpdatePayload>> = true;
const _allPathsListed: Equal<MoneyPaths<OrderCreatePayload>, (typeof MONEY_PATHS)[number]> = true;

function moneyValues(payload: OrderCreatePayload, path: (typeof MONEY_PATHS)[number]) {
  let values: unknown[] = [payload];
  for (const segment of path.split('.')) {
    const array = segment.endsWith('[]'), key = array ? segment.slice(0, -2) : segment;
    values = values.flatMap(row => {
      const value = (row as Record<string, unknown>)[key];
      return array ? (Array.isArray(value) ? value : []) : value == null ? [] : [value];
    });
  }
  return values as number[];
}

it('scales every listed money path', () => {
  const input = fixture(), output = vendureOrderCreateToStore(fixture(), { precision: 3 });
  for (const path of MONEY_PATHS) {
    const values = moneyValues(input, path);
    expect(values.length, path).toBeGreaterThan(0);
    expect(moneyValues(output, path), path).toStrictEqual(values.map(value => value * 10));
  }
});

it.each([[3, 1000], [0, 1]])('scales every wire figure at precision %i, not the display or the input', (precision, unit) => {
  const payload = fixture();
  const converted = vendureOrderCreateToStore(payload, { precision });
  expect(converted).toStrictEqual(fixture(unit));
  expect(converted.display).toBe(payload.display);
  expect(payload).toStrictEqual(fixture());
});

it.each([['EUR', 2], ['XXX', 3], ['', 3]] as const)('leaves %s at precision %i alone', (currency, precision) => {
  const payload = { ...fixture(), currency };
  expect(vendureOrderCreateToStore(payload, { precision })).toBe(payload);
});

it.each([
  ['lines[0].unitPriceMinor', 1543, (payload: OrderCreatePayload) => { payload.lines[0].unitPriceMinor = 1543; }],
  ['payments[0].changeMinor', 150, (payload: OrderCreatePayload) => { payload.payments[0].changeMinor = 150; }],
  ['cashRoundings[0].minor', -1, (payload: OrderCreatePayload) => { payload.cashRoundings![0].minor = -1; }],
  ['taxByRate[0].taxMinor', 285, (payload: OrderCreatePayload) => { payload.taxByRate![0].taxMinor = 285; }],
] as const)('refuses an inexact %s', (field, amount, edit) => {
  const payload = fixture();
  edit(payload);
  const convert = () => vendureOrderCreateToStore(payload, { precision: 0 });
  expect(convert).toThrow(VendureOrderPrecisionError);
  expect(convert).toThrow(expect.objectContaining({ field,
    message: `This store keeps EUR money to 0 decimal places; ${field} (${amount}) cannot be sent exactly` }));
});

it('refuses an unsafe scaled total', () => {
  const convert = () => vendureOrderCreateToStore({ ...fixture(), currency: 'JPY', totalMinor: 10 ** 9 }, { precision: 8 });
  expect(convert).toThrow(VendureOrderPrecisionError);
  expect(convert).toThrow(expect.objectContaining({ field: 'totalMinor', message: "totalMinor is too large to send in this store's money units" }));
});

it('does not add absent keys, including on lines and payments', () => {
  const minimal = (unit: number): OrderCreatePayload => ({ clientOrderId: 'minimal', createdAt: fixture().createdAt, currency: 'EUR',
    pricesIncludeTax: false, subtotalMinor: unit, taxMinor: 0, totalMinor: unit,
    lines: [{ clientLineId: 'line', variantId: 'sku', quantity: 1, unitPriceMinor: unit }],
    payments: [{ clientPaymentId: 'card', method: 'external', amountMinor: unit }] });
  expect(vendureOrderCreateToStore(minimal(100), { precision: 3 })).toStrictEqual(minimal(1000));
});

it.each([9, 1.5])('rejects precision %s at each entry point', precision => {
  expect(() => vendureOrderCreateToStore(fixture(), { precision })).toThrow(RangeError);
  expect(() => vendureOrderCreateResultToIso({ id: 'A', status: 'applied' }, { precision, currency: 'EUR' })).toThrow(RangeError);
  expect(() => createVendureOrderTransport({ send: vi.fn() }, { precision })).toThrow(RangeError);
});

it('maps store refs, warnings and total mismatch details to ISO with rounding', () => {
  const options = { precision: 3, currency: 'EUR' };
  const stock: CommandWarning = { code: 'insufficient_stock', variantId: 'variant', quantity: 99 };
  const applied = (expected: number, server: number, bridge: number, total: number): CommandResult => ({
    id: 'A', status: 'applied', serverRefs: { orderId: 'order', totalMinor: total }, warnings: [
      { code: 'total_mismatch', expectedMinor: expected, serverMinor: server, bridgeMinor: bridge },
      { code: 'tax_rate_mismatch', ratePpm: 10000, expectedMinor: expected, serverMinor: server },
      { code: 'figures_mismatch', fields: [{ field: 'taxMinor', tillMinor: expected, serverMinor: server }] },
      { code: 'line_figures_mismatch', lines: [{ lineId: 'line', field: 'subtotalMinor', tillMinor: expected, serverMinor: server }] }, stock,
    ],
  });
  const raw = applied(15431, 15435, -4, 15430);
  const converted = vendureOrderCreateResultToIso(raw, options);
  expect(converted).toStrictEqual(applied(1543, 1544, -1, 1543));
  expect(parseCommandResult(converted)).toStrictEqual(converted);
  expect(converted.warnings?.at(-1)).toBe(stock);
  expect(raw).toStrictEqual(applied(15431, 15435, -4, 15430));
  expect(vendureOrderCreateResultToIso(raw, { ...options, precision: 2 })).toBe(raw);
  const rejected = (tillMinor: number, serverMinor: number): CommandResult => ({ id: 'A', status: 'rejected',
    error: { code: 'total_mismatch', message: 'Different total', data: { fields: [{ field: 'taxMinor', tillMinor, serverMinor }] } } });
  expect(vendureOrderCreateResultToIso(rejected(15431, 15435), options)).toStrictEqual(rejected(1543, 1544));
  const unchanged = rejected(Number.MAX_SAFE_INTEGER + 1, 0);
  expect(vendureOrderCreateResultToIso(unchanged, options)).toBe(unchanged);
});

it('keeps the rounded total difference as a bridge accepted by core', () => {
  const input: CommandResult = { id: 'A', status: 'duplicate', warnings: [
    { code: 'total_mismatch', expectedMinor: 15431, serverMinor: 15435, bridgeMinor: -4 },
  ] };
  const output = vendureOrderCreateResultToIso(input, { precision: 3, currency: 'EUR' });
  expect(output).not.toBe(input);
  expect(output.warnings).toStrictEqual([{ code: 'total_mismatch', expectedMinor: 1543, serverMinor: 1544, bridgeMinor: -1 }]);
  expect(knownWarnings(output.warnings)).toStrictEqual(output.warnings);
});

it('keeps a valid negative EUR bridge after rounding', () => {
  const output = vendureOrderCreateResultToIso({ id: 'A', status: 'duplicate', warnings: [
    { code: 'total_mismatch', expectedMinor: 15430, serverMinor: 15440, bridgeMinor: -10 },
  ] }, { precision: 3, currency: 'EUR' });
  expect(output.warnings).toStrictEqual([{ code: 'total_mismatch', expectedMinor: 1543, serverMinor: 1544, bridgeMinor: -1 }]);
  expect(knownWarnings(output.warnings)).toStrictEqual(output.warnings);
});

it.each([-15, 0, -999])('omits invalid EUR bridge %i after rounding', (bridgeMinor) => {
  const output = vendureOrderCreateResultToIso({ id: 'A', status: 'duplicate', warnings: [
    { code: 'total_mismatch', expectedMinor: 15430, serverMinor: 15440, bridgeMinor },
  ] }, { precision: 3, currency: 'EUR' });
  expect(output.warnings).toStrictEqual([{ code: 'total_mismatch', expectedMinor: 1543, serverMinor: 1544 }]);
  expect(output.warnings?.[0]).not.toHaveProperty('bridgeMinor');
});

it('keeps a valid positive JPY bridge after rounding', () => {
  const output = vendureOrderCreateResultToIso({ id: 'A', status: 'duplicate', warnings: [
    { code: 'total_mismatch', expectedMinor: 100000, serverMinor: 99851, bridgeMinor: 149 },
  ] }, { precision: 2, currency: 'JPY' });
  expect(output.warnings).toStrictEqual([{ code: 'total_mismatch', expectedMinor: 1000, serverMinor: 999, bridgeMinor: 1 }]);
  expect(knownWarnings(output.warnings)).toStrictEqual(output.warnings);
});

it('does not add a bridge to a rounded total mismatch without one', () => {
  const output = vendureOrderCreateResultToIso({ id: 'A', status: 'duplicate', warnings: [
    { code: 'total_mismatch', expectedMinor: 15431, serverMinor: 15435 },
  ] }, { precision: 3, currency: 'EUR' });
  expect(output.warnings).toStrictEqual([{ code: 'total_mismatch', expectedMinor: 1543, serverMinor: 1544 }]);
  expect(output.warnings?.[0]).not.toHaveProperty('bridgeMinor');
});

it('returns a stock-only duplicate by identity at EUR precision 3', () => {
  const input: CommandResult = { id: 'A', status: 'duplicate', warnings: [{ code: 'insufficient_stock', variantId: 'variant', quantity: 99 }] };
  expect(vendureOrderCreateResultToIso(input, { precision: 3, currency: 'EUR' })).toBe(input);
});

it('keeps only fields and lines that differ after EUR rounding', () => {
  const output = vendureOrderCreateResultToIso({ id: 'A', status: 'applied', serverRefs: { orderId: 'order', totalMinor: 15430 }, warnings: [
    { code: 'figures_mismatch', fields: [
      { field: 'taxMinor', tillMinor: 15431, serverMinor: 15434 },
      { field: 'subtotalMinor', tillMinor: 15431, serverMinor: 15435 },
    ] },
    { code: 'line_figures_mismatch', lines: [
      { lineId: 'a', field: 'taxMinor', tillMinor: 15431, serverMinor: 15434 },
      { lineId: 'b', field: 'totalMinor', tillMinor: 15431, serverMinor: 15435 },
    ] },
  ] }, { precision: 3, currency: 'EUR' });
  expect(output.warnings).toStrictEqual([
    { code: 'figures_mismatch', fields: [{ field: 'subtotalMinor', tillMinor: 1543, serverMinor: 1544 }] },
    { code: 'line_figures_mismatch', lines: [{ lineId: 'b', field: 'totalMinor', tillMinor: 1543, serverMinor: 1544 }] },
  ]);
  expect(parseCommandResult(output)).toStrictEqual(output);
});

const roundedEqualWarnings: CommandWarning[] = [
  { code: 'total_mismatch', expectedMinor: 15431, serverMinor: 15434, bridgeMinor: -15 },
  { code: 'tax_rate_mismatch', ratePpm: 10000, expectedMinor: 15431, serverMinor: 15434 },
  { code: 'figures_mismatch', fields: [{ field: 'taxMinor', tillMinor: 15431, serverMinor: 15434 }] },
  { code: 'line_figures_mismatch', lines: [{ lineId: 'a', field: 'taxMinor', tillMinor: 15431, serverMinor: 15434 }] },
];

it('drops rounded-equal EUR warnings but keeps stock and a distinct rounded total', () => {
  const stock: CommandWarning = { code: 'insufficient_stock', variantId: 'variant', quantity: 99 };
  const output = vendureOrderCreateResultToIso({ id: 'A', status: 'applied', serverRefs: { orderId: 'order', totalMinor: 15430 }, warnings: [
    ...roundedEqualWarnings, stock, { code: 'total_mismatch', expectedMinor: 15431, serverMinor: 15435, bridgeMinor: -4 },
  ] }, { precision: 3, currency: 'EUR' });
  expect(output.warnings).toStrictEqual([stock, { code: 'total_mismatch', expectedMinor: 1543, serverMinor: 1544, bridgeMinor: -1 }]);
  expect(output.warnings?.[0]).toBe(stock);
  expect(parseCommandResult(output)).toStrictEqual(output);
});

it('omits the warnings key when all EUR mismatches round equal', () => {
  const input: CommandResult = { id: 'A', status: 'applied', serverRefs: { orderId: 'order', totalMinor: 15430 }, warnings: roundedEqualWarnings };
  const before = structuredClone(input);
  const output = vendureOrderCreateResultToIso(input, { precision: 3, currency: 'EUR' });
  expect(input).toStrictEqual(before);
  expect(output).toStrictEqual({ id: 'A', status: 'applied', serverRefs: { orderId: 'order', totalMinor: 1543 } });
  expect('warnings' in output).toBe(false);
  expect(parseCommandResult(output)).toStrictEqual(output);
});

it('drops a sub-yen mismatch but keeps a difference that rounds to one yen', () => {
  const output = vendureOrderCreateResultToIso({ id: 'A', status: 'applied', serverRefs: { orderId: 'order', totalMinor: 10000 }, warnings: [
    { code: 'figures_mismatch', fields: [
      { field: 'taxMinor', tillMinor: 10000, serverMinor: 10049 },
      { field: 'subtotalMinor', tillMinor: 10000, serverMinor: 10050 },
    ] },
  ] }, { precision: 2, currency: 'JPY' });
  expect(output.warnings).toStrictEqual([{ code: 'figures_mismatch', fields: [{ field: 'subtotalMinor', tillMinor: 100, serverMinor: 101 }] }]);
  expect(parseCommandResult(output)).toStrictEqual(output);
});

function sale(id: string): OrderCreateEnvelope {
  const payload = fixture();
  return { id, type: 'order.create', version: 9, deviceId: 'device', attempt: 1, createdAt: payload.createdAt, payload };
}
function inexactSale() {
  const envelope = sale('B');
  envelope.payload.lines[0].unitPriceMinor = 1543;
  return envelope;
}
const refusal = { id: 'B', status: 'rejected', error: { code: 'store_precision', data: { field: 'lines[0].unitPriceMinor' },
  message: 'This store keeps EUR money to 0 decimal places; lines[0].unitPriceMinor (1543) cannot be sent exactly' } };

it('sends only exact orders and other commands, matching returned results by ID', async () => {
  const exact = sale('A'), register = { ...sale('C'), type: 'register.session.open', payload: {} } as const;
  const context = { local: { orders: [] } };
  const applied = { id: 'A', status: 'applied', serverRefs: { orderId: 'created', totalMinor: 17 } };
  const registered = { id: 'C', status: 'applied', serverRefs: { orderId: 'other', totalMinor: 42 } };
  const send = vi.fn(async (_batch: AnyCommandEnvelope[], _context?: unknown) => ({ kind: 'results', results: [applied, registered] }));
  const outcome = await createVendureOrderTransport({ send }, { precision: 0 }).send([exact, inexactSale(), register], context);
  expect(send).toHaveBeenCalledTimes(1);
  const [batch, sentContext] = send.mock.calls[0];
  expect(batch).toStrictEqual([{ ...exact, payload: fixture(1) }, register]);
  expect(batch[1]).toBe(register);
  expect(sentContext).toBe(context);
  expect(outcome).toStrictEqual({ kind: 'results', results: [{ ...applied, serverRefs: { orderId: 'created', totalMinor: 1700 } }, registered, refusal] });
  expect(outcome.results[1]).toBe(registered);
});

it('refuses an inexact order without calling the transport', async () => {
  const send = vi.fn();
  expect(await createVendureOrderTransport({ send }, { precision: 0 }).send([inexactSale()])).toStrictEqual({ kind: 'results', results: [refusal] });
  expect(send).not.toHaveBeenCalled();
});

it('returns a retry unchanged even for a batch with a local rejection', async () => {
  const retry = { kind: 'retry', reason: 'network' };
  const send = vi.fn(async (_batch: AnyCommandEnvelope[]) => retry);
  expect(await createVendureOrderTransport({ send }, { precision: 0 }).send([inexactSale(), sale('A')])).toBe(retry);
});

it('reports a version refusal at the original batch index after a local rejection', async () => {
  const send = vi.fn(async (_batch: AnyCommandEnvelope[]) => ({ kind: 'refused', status: 400, reason: 'Invalid commands[0].version' }));
  const outcome = await createVendureOrderTransport({ send }, { precision: 0 }).send([inexactSale(), sale('A')]);
  expect(outcome).toStrictEqual({ kind: 'refused', status: 400, reason: 'Invalid commands[1].version' });
});

it('keeps the version refusal index when the local rejection follows the named command', async () => {
  const send = vi.fn(async (_batch: AnyCommandEnvelope[]) => ({ kind: 'refused', status: 400, reason: 'Invalid commands[0].version' }));
  const outcome = await createVendureOrderTransport({ send }, { precision: 0 }).send([sale('A'), sale('C'), inexactSale()]);
  expect(send.mock.calls[0][0]).toHaveLength(2);
  expect(outcome).toStrictEqual({ kind: 'refused', status: 400, reason: 'Invalid commands[0].version' });
});

it('returns other refusal reasons unchanged after a local rejection', async () => {
  const refused = { kind: 'refused', status: 400, reason: 'Bad body' };
  const send = vi.fn(async (_batch: AnyCommandEnvelope[]) => refused);
  expect(await createVendureOrderTransport({ send }, { precision: 0 }).send([inexactSale(), sale('A')])).toBe(refused);
});

it('keeps the version refusal index when no commands were rejected locally', async () => {
  const send = vi.fn(async (_batch: AnyCommandEnvelope[]) => ({ kind: 'refused', status: 400, reason: 'Invalid commands[1].version' }));
  const outcome = await createVendureOrderTransport({ send }, { precision: 2 }).send([sale('A'), sale('C')]);
  expect(outcome.reason).toBe('Invalid commands[1].version');
});

function updateFixture(unit = 100): OrderUpdateEnvelope {
  const payload: OrderUpdatePayload = { ...fixture(unit), orderId: 'store', baseRevision: 'r1', createVersion: 9 };
  payload.lines[0].storeLineId = 'sl';
  payload.fees![0].storeLineId = 'sl';
  payload.shipping![0].storeLineId = 'sl';
  payload.payments[0].paymentId = 'sp';
  return { ...sale('B'), type: 'order.update', version: 1, payload };
}

it('scales order.update money without changing store IDs, revision, version or display', async () => {
  const update = updateFixture();
  const send = vi.fn(async (_batch: OrderUpdateEnvelope[]) => ({ kind: 'results', results: [] }));
  await createVendureOrderTransport({ send }, { precision: 3 }).send([update]);
  const [sent] = send.mock.calls[0][0];
  expect(sent).toStrictEqual(updateFixture(1000));
  expect(sent.payload.display).toBe(update.payload.display);
});

it('sends the same order.update envelope at ISO precision', async () => {
  const update = updateFixture();
  const send = vi.fn(async (_batch: OrderUpdateEnvelope[]) => ({ kind: 'results', results: [] }));
  await createVendureOrderTransport({ send }, { precision: 2 }).send([update]);
  expect(send.mock.calls[0][0][0]).toBe(update);
});

it('refuses an inexact order.update without sending it', async () => {
  const update = updateFixture();
  update.payload.lines[0].unitPriceMinor = 1543;
  const send = vi.fn();
  const outcome = await createVendureOrderTransport({ send }, { precision: 0 }).send([update]);
  expect(send).not.toHaveBeenCalled();
  expect(outcome).toStrictEqual({ kind: 'results', results: [refusal] });
});

it('maps order.update store totals and mismatch warnings back to ISO', async () => {
  const update = updateFixture();
  const result = (totalMinor: number, expectedMinor: number, serverMinor: number, bridgeMinor: number): CommandResult => ({
    id: update.id, status: 'applied', serverRefs: { orderId: 'store', totalMinor },
    warnings: [{ code: 'total_mismatch', expectedMinor, serverMinor, bridgeMinor }],
  });
  const send = vi.fn(async (_batch: OrderUpdateEnvelope[]) => ({ kind: 'results', results: [result(15430, 15431, 15435, -4)] }));
  const outcome = await createVendureOrderTransport({ send }, { precision: 3 }).send([update]);
  expect(outcome).toStrictEqual({ kind: 'results', results: [result(1543, 1543, 1544, -1)] });
});
