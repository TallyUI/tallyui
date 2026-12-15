import type { AnyCommandEnvelope, CommandResult, CommandWarning, OrderCreateEnvelope, OrderCreatePayload, OrderUpdatePayload } from '@tallyui/core';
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
  const raw = applied(15431, 15435, -15, 15430);
  const converted = vendureOrderCreateResultToIso(raw, options);
  expect(converted).toStrictEqual(applied(1543, 1544, -2, 1543));
  expect(converted.warnings?.at(-1)).toBe(stock);
  expect(raw).toStrictEqual(applied(15431, 15435, -15, 15430));
  expect(vendureOrderCreateResultToIso(raw, { ...options, precision: 2 })).toBe(raw);
  const rejected = (tillMinor: number, serverMinor: number): CommandResult => ({ id: 'A', status: 'rejected',
    error: { code: 'total_mismatch', message: 'Different total', data: { fields: [{ field: 'taxMinor', tillMinor, serverMinor }] } } });
  expect(vendureOrderCreateResultToIso(rejected(15431, 15435), options)).toStrictEqual(rejected(1543, 1544));
  const unchanged = rejected(Number.MAX_SAFE_INTEGER + 1, 0);
  expect(vendureOrderCreateResultToIso(unchanged, options)).toBe(unchanged);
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

it('sends an order.update unchanged', async () => {
  const create = sale('A');
  const update = { ...create, type: 'order.update', version: 1, payload: { ...create.payload, orderId: 'store', createVersion: create.version } } as const;
  const send = vi.fn(async (_batch: AnyCommandEnvelope[]) => ({ kind: 'results', results: [] }));
  await createVendureOrderTransport({ send }, { precision: 3 }).send([update]);
  expect(send.mock.calls[0][0][0]).toBe(update);
});
