import { describe, it, expect, vi } from 'vitest';
import { firstValueFrom } from 'rxjs';
import { createOrderBuilder, regularUnitPriceMinor } from './order-builder';
import { restoreOrderDraft } from './order-drafts';
import type { ProductTraits } from '@tallyui/core';
import { medusaProductTraits } from '@tallyui/connector-medusa';
import type { TaxContext } from '../tax/types';
import { roundMicrosToMinor } from '../tax/exact';
import { finalizeOrder } from '../pos-order/finalize';
import type { CashRounding, CashRoundingPart } from './types';

const traits: ProductTraits = {
  getId: (doc) => doc.id,
  getName: (doc) => doc.name,
  getSku: (doc) => doc.sku ?? '',
  getPrices: (doc, context) => [{ amount: doc.price, currency: context?.currency ?? 'USD', kind: 'base' }],
  getStock: () => ({ status: 'in_stock' }),
  getPrice: (doc) => String(doc.price),
  getRegularPrice: (doc) => String(doc.price),
  getSalePrice: () => undefined,
  isOnSale: () => false,
  getImageUrl: (doc) => doc.imageUrl,
  getImageUrls: (doc) => doc.imageUrl ? [doc.imageUrl] : [],
  getDescription: () => undefined,
  getStockStatus: () => 'instock',
  getStockQuantity: () => null,
  hasVariants: () => false,
  isSellable: () => true,
  getVariantCount: () => 1,
  getType: () => 'simple',
  getBarcode: () => undefined,
  getCategoryNames: () => [],
};

const taxContext: TaxContext = {
  getTaxRatePpm: () => 100000,
  pricesIncludeTax: false,
};

const productDoc = { id: 'p1', name: 'Espresso', sku: 'ESP-001', price: 450 };
const productDoc2 = { id: 'p2', name: 'Latte', sku: 'LAT-001', price: 500 };

describe('OrderBuilder rounding parts (ADR-094 item 8)', () => {
  const rule = { incrementMinor: 5, mode: 'nearest' } as const;
  const pick: CashRoundingPart = { paymentId: 'p', minor: 2, kind: 'pick', dependsOn: [] };
  const writeOff: CashRoundingPart = { paymentId: 'c2', minor: -2, kind: 'writeOff', dependsOn: ['c1', 'c2'], rule };
  function goods(amount: number) {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    builder.addLine({ productId: 'goods', name: 'Goods', unitPrice: { amount, currency: 'USD' } });
    return builder;
  }
  function cards() {
    const builder = goods(1004);
    builder.addPayment({ id: 'c1', method: 'external', amountMinor: 502 });
    builder.addPayment({ id: 'c2', method: 'external', amountMinor: 500 });
    return builder;
  }
  function check(builder: ReturnType<typeof goods>, balance: number, entries: CashRounding[] | undefined, parts: CashRoundingPart[]) {
    expect(builder.getSnapshot().cashRoundings).toEqual(entries);
    expect(builder.getSnapshot().balanceDueMinor).toBe(balance);
    expect(builder.getCashRoundingParts()).toEqual(parts);
  }

  it('1: voiding the first card removes the write-off on the second', () => {
    const builder = cards();
    builder.addCashRounding(writeOff);
    builder.setPaymentStatus('c1', 'voided');
    check(builder, 504, undefined, []);
  });
  it('16: a carried pick stays and the dependent settle changes', () => {
    const builder = goods(666);
    const settle: CashRoundingPart = { paymentId: 'x', kind: 'settle', minor: -2, dependsOn: ['p', 'c'], rule };
    builder.addPayment({ id: 'p', method: 'cash', amountMinor: 335 }, pick);
    builder.addPayment({ id: 'c', method: 'external', amountMinor: 1 });
    builder.addPayment({ id: 'x', method: 'cash', amountMinor: 330 }, settle);
    builder.setPaymentStatus('c', 'voided');
    check(builder, 0, [{ paymentId: 'p', minor: 2 }, { paymentId: 'x', minor: -3 }], [pick, { ...settle, minor: -3 }]);
  });
  it('17: the re-derived positive settle keeps the sale closed', () => {
    const builder = goods(1004);
    const settle: CashRoundingPart = { paymentId: 'x', kind: 'settle', minor: 2, dependsOn: ['c'], rule };
    builder.addPayment({ id: 'c', method: 'external', amountMinor: 1 });
    builder.addPayment({ id: 'x', method: 'cash', amountMinor: 1005 }, settle);
    builder.setPaymentStatus('c', 'voided');
    check(builder, 0, [{ paymentId: 'x', minor: 1 }], [{ ...settle, minor: 1 }]);
  });
  it('4b: a zero sum hides the entry, not its parts', () => {
    const builder = goods(666);
    builder.addPayment({ id: 'p', method: 'cash', amountMinor: 335 }, pick);
    builder.addPayment({ id: 'c', method: 'external', amountMinor: 331 });
    const part = { ...writeOff, paymentId: 'p', dependsOn: ['p', 'c'] };
    builder.addCashRounding(part);
    check(builder, 0, undefined, [pick, part]);
    builder.setPaymentStatus('c', 'voided');
    check(builder, 333, [{ paymentId: 'p', minor: 2 }], [pick]);
  });
  it('U: an existing caller’s entry is unknown and does not re-run', () => {
    const builder = cards();
    const entry = { paymentId: 'c2', minor: -2 };
    builder.addCashRounding(entry);
    builder.setPaymentStatus('c1', 'voided');
    check(builder, 502, [entry], [{ ...entry, kind: 'unknown', dependsOn: [] }]);
  });
  it('S: the settle sees that the write-off on the earlier leg dropped', () => {
    const builder = cards();
    const settle: CashRoundingPart = { paymentId: 'x', kind: 'settle', minor: -2, dependsOn: ['c1', 'c2'], rule };
    builder.addPayment({ id: 'x', method: 'cash', amountMinor: 505 }, settle);
    builder.addCashRounding(writeOff);
    builder.setPaymentStatus('c1', 'voided');
    check(builder, 0, [{ paymentId: 'x', minor: 1 }], [{ ...settle, minor: 1 }]);
  });
  it('a pending leg moving to failed does not re-run any part', () => {
    const builder = goods(666);
    builder.addPayment({ id: 'p', method: 'cash', amountMinor: 335 }, pick);
    builder.addPayment({ id: 'c', method: 'external', amountMinor: 1, status: 'pending' });
    const part = { ...writeOff, paymentId: 'p', dependsOn: ['c'] };
    builder.addCashRounding(part);
    expect(builder.setPaymentStatus('c', 'failed')).toBe(true);
    check(builder, 331, undefined, [pick, part]);
  });
  it('returns copies including the dependency list and rule', () => {
    const builder = cards();
    builder.addCashRounding(writeOff);
    const [copy] = builder.getCashRoundingParts();
    copy.dependsOn.pop();
    copy.rule!.incrementMinor = 10;
    copy.minor = 0;
    check(builder, 0, [{ paymentId: 'c2', minor: -2 }], [writeOff]);
  });
});

describe('OrderBuilder', () => {
  it('takePayment records the middle payment once in place and counts only the amount kept', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1000, currency: 'USD' } });
    builder.addPayment({ id: 'first', method: 'external', amountMinor: 200 });
    const cash = { id: 'cash', method: 'cash', amountMinor: 1000, reference: 'drawer', units: { item: 1 } };
    builder.addPayment(cash, { minor: 2, kind: 'pick', dependsOn: [] });
    builder.addPayment({ id: 'last', method: 'external', amountMinor: 300 });
    const parts = builder.getCashRoundingParts(), emitted = vi.fn(), subscription = builder.order$.subscribe(emitted);
    emitted.mockClear();
    const stamp = { takenAt: '2026-12-28T10:00:00.000Z', sessionId: 's1', amountMinor: 602, tenderedMinor: 1000, changeMinor: 398 };
    expect(builder.takePayment(cash.id, stamp)).toBe(true);
    expect(emitted).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
    expect(builder.getSnapshot()).toMatchObject({ paidMinor: 1102, balanceDueMinor: 0, changeDueMinor: 0,
      payments: [{ id: 'first' }, { ...cash, ...stamp }, { id: 'last' }] });
    expect(builder.getCashRoundingParts()).toEqual(parts);
  });

  it.each([
    ['missing', null],
    ['locked', { locked: true }],
    ['pending', { status: 'pending' }],
    ['already taken', { takenAt: '2026-12-28T09:00:00.000Z' }],
  ] as const)('takePayment leaves a %s payment alone', (_, fields) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    if (fields) builder.addPayment({ id: 'card', method: 'external', amountMinor: 600, ...fields });
    const before = builder.getSnapshot();
    expect(builder.takePayment('card', { takenAt: '2026-12-28T10:00:00.000Z', amountMinor: 500 })).toBe(false);
    expect(builder.getSnapshot()).toBe(before);
  });

  it('(r15) refuses to resolve a pending external leg with an already resolved partial', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const at = '2026-12-02T10:00:00.000Z';
    const id = builder.addPayment({ method: 'external', amountMinor: 1000, status: 'pending', partial: {
      chargedMinor: 400, status: 'captured', providerRefs: {}, resolution: 'refunded', resolvedBy: 'cashier', resolvedAt: at,
    } });
    expect(builder.resolvePaymentPartial(id, 'voided', 'cashier', at)).toBe(false);
  });

  it.each([
    { current: { amount: 800, currency: 'USD' }, expected: 800 },
    { current: { amount: 800, currency: 'USD' }, was: { amount: 1000, currency: 'USD' }, expected: 1000 },
    { current: { amount: 800, currency: 'USD' }, was: undefined, expected: 800 },
    { current: { amount: 800, currency: 'USD', taxInclusive: true }, was: { amount: 1000, currency: 'USD', taxInclusive: false }, expected: undefined },
    { current: { amount: 800, currency: 'USD' }, was: { amount: 1000, currency: 'USD', taxInclusive: false }, expected: undefined },
  ])('resolves the regular price in the current price tax mode: %j', ({ expected, ...resolved }) => {
    expect(regularUnitPriceMinor(resolved)).toBe(expected);
  });

  it('stores a regular price only when supplied on a catalogue line', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const input = { productId: 'p1', name: 'Item', unitPrice: { amount: 800, currency: 'USD' } };
    builder.addLine({ ...input, regularUnitPriceMinor: 1000 });
    builder.addLine(input);
    builder.addLine({ ...input, custom: true, regularUnitPriceMinor: 1000 });
    const lines = builder.getSnapshot().lineItems;
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveProperty('regularUnitPriceMinor', 1000);
    expect(lines[1]).not.toHaveProperty('regularUnitPriceMinor');
    expect(lines[2]).not.toHaveProperty('regularUnitPriceMinor');
  });

  it.each([-1, 1.5, NaN])('rejects invalid regular price %s without changing the snapshot', (regularUnitPriceMinor) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const input = { productId: 'p1', name: 'Item', unitPrice: { amount: 800, currency: 'USD' } };
    builder.addLine(input);
    const before = builder.getSnapshot();
    expect(() => builder.addLine({ ...input, regularUnitPriceMinor }))
      .toThrow(new RangeError('Regular price must be integer minor units >= 0'));
    expect(builder.getSnapshot()).toBe(before);
  });

  it('merges lines only when their regular prices also match', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const input = { productId: 'p1', name: 'Item', unitPrice: { amount: 800, currency: 'USD' }, regularUnitPriceMinor: 1000 };
    const id = builder.addLine(input);
    expect(builder.addLine({ ...input, regularUnitPriceMinor: 1200 })).not.toBe(id);
    expect(builder.addLine(input)).toBe(id);
    expect(builder.getSnapshot().lineItems).toMatchObject([
      { regularUnitPriceMinor: 1000, quantity: 2 }, { regularUnitPriceMinor: 1200, quantity: 1 },
    ]);
  });

  it("keeps each payment's methodId through parking and draft restoration (condition 5)", () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 800, currency: 'USD' } });
    builder.addPayment({ method: 'cash', methodId: 'cod', amountMinor: 300 });
    builder.addPayment({ method: 'external', amountMinor: 200 });
    const saved = JSON.parse(JSON.stringify(builder.getSnapshot()));
    const payments = restoreOrderDraft(saved, { currency: 'USD', taxContext }).getSnapshot().payments;
    expect(payments[0]).toMatchObject({ method: 'cash', methodId: 'cod', amountMinor: 300 });
    expect(payments[1]).not.toHaveProperty('methodId');
  });

  it('keeps each regular price through a price edit and draft restoration', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const input = { productId: 'p1', name: 'Item', unitPrice: { amount: 800, currency: 'USD' } };
    const id = builder.addLine({ ...input, regularUnitPriceMinor: 1000 });
    builder.addLine({ ...input, regularUnitPriceMinor: 1200 });
    builder.setUnitPrice(id, 600);
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({ unitPriceMinor: 600, regularUnitPriceMinor: 1000 });
    const saved = JSON.parse(JSON.stringify(builder.getSnapshot()));
    const restored = restoreOrderDraft(saved, { currency: 'USD', taxContext });
    expect(restored.getSnapshot().lineItems).toMatchObject([
      { unitPriceMinor: 600, regularUnitPriceMinor: 1000 }, { unitPriceMinor: 800, regularUnitPriceMinor: 1200 },
    ]);
  });

  it('keeps line attributes through draft restoration', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addLine({ productId: 'p1', name: 'Shirt', attributes: { Size: 'M', Color: 'Black' }, unitPrice: { amount: 800, currency: 'USD' } });
    builder.addLine({ productId: 'p2', name: 'Mug', unitPrice: { amount: 500, currency: 'USD' } });
    const saved = JSON.parse(JSON.stringify(builder.getSnapshot()));
    const lines = restoreOrderDraft(saved, { currency: 'USD', taxContext }).getSnapshot().lineItems;
    expect(lines[0].attributes).toEqual({ Size: 'M', Color: 'Black' });
    expect(lines[1]).not.toHaveProperty('attributes');
  });

  it('merges a line only into one with the same Any picks, and keeps the picks through draft restoration (#495)', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const line = { productId: 'p1', variantId: 'v1', name: 'Cap', unitPrice: { amount: 800, currency: 'USD' } };
    const cat = { ...line, attributes: { Colour: 'Black', Logo: 'Cat' }, anyAttributes: ['Logo'] };
    const first = builder.addLine(cat);
    expect(builder.addLine(cat)).toBe(first);
    builder.addLine({ ...cat, attributes: { Colour: 'Black', Logo: 'Dog' } });
    builder.addLine({ ...line, attributes: { Colour: 'Black', Logo: 'Cat' } });
    builder.addLine({ ...line, attributes: { Logo: 'Cat', Lace: 'Flat' }, anyAttributes: ['Logo', 'Lace'] });
    builder.addLine({ ...line, attributes: { Logo: 'Cat', Lace: 'Flat' }, anyAttributes: ['Lace', 'Logo'] });
    builder.addLine({ ...cat, anyAttributes: [] });
    const lines = builder.getSnapshot().lineItems;
    expect(lines.map((item) => [item.anyAttributes, item.quantity])).toEqual([
      [['Logo'], 2], [['Logo'], 1], [undefined, 2], [['Logo', 'Lace'], 1], [['Lace', 'Logo'], 1],
    ]);
    expect(lines[0].anyAttributes).not.toBe(cat.anyAttributes);
    const saved = JSON.parse(JSON.stringify(builder.getSnapshot()));
    expect(restoreOrderDraft(saved, { currency: 'USD', taxContext }).getSnapshot().lineItems
      .map((item) => [item.attributes, item.anyAttributes, item.quantity])).toEqual(lines.map((item) => [item.attributes, item.anyAttributes, item.quantity]));
  });

  it('adds a product with its sale price and catalogue regular price', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, { ...traits, getPrices: () => [
      { amount: 1000, currency: 'USD', kind: 'base' }, { amount: 800, currency: 'USD', kind: 'sale' },
    ] });
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({ unitPriceMinor: 800, regularUnitPriceMinor: 1000 });
  });

  it.each([
    { name: 'Medusa #301', lines: [[850, 2], [1200, 1]], subtotalMinor: 2900, taxMinor: 551, totalMinor: 3451 },
    { name: 'Medusa vector A', lines: [[150, 1], [35, 3], [5, 1]], subtotalMinor: 260, taxMinor: 49, totalMinor: 309 },
  ])('rounds tax once per order: $name', ({ lines, subtotalMinor, taxMinor, totalMinor }) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
    lines.forEach(([amount, quantity], index) => builder.addLine({
      productId: `p${index}`, variantId: `v${index}`, name: 'Medusa item',
      unitPrice: { amount, currency: 'EUR' }, quantity,
    }));
    const order = builder.getSnapshot();
    expect(order).toMatchObject({ subtotalMinor, taxMinor, totalMinor, pricesIncludeTax: false, paidMinor: 0 });
    expect(JSON.parse(JSON.stringify(order))).toEqual(order);
  });

  it('extracts inclusive 19% tax', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: true } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1190, currency: 'EUR' } });
    expect(builder.getSnapshot()).toMatchObject({ subtotalMinor: 1000, taxMinor: 190, totalMinor: 1190, pricesIncludeTax: true });
  });

  it.each([
    { unitPrice: { amount: 100, currency: 'EUR' } },
    { unitPrice: { amount: 1.5, currency: 'USD' } },
    { unitPrice: { amount: 100, currency: 'USD' }, quantity: 0 },
    { unitPrice: { amount: 100, currency: 'USD' }, quantity: 1.5 },
  ])('rejects invalid addLine input: %j', (input) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    expect(() => builder.addLine({ productId: 'p1', name: 'Item', ...input })).toThrow(RangeError);
    expect(builder.getSnapshot().lineItems).toHaveLength(0);
  });

  it('resolves a sale price from getPrices in the upper-case order currency', () => {
    const getPrices = vi.fn(() => [
      { amount: 100, currency: 'EUR', kind: 'base' as const },
      { amount: 500, currency: 'USD', kind: 'base' as const },
      { amount: 400, currency: 'USD', kind: 'sale' as const },
    ]);
    const getPrice = vi.fn(() => { throw new Error('Deprecated accessor'); });
    const builder = createOrderBuilder({ currency: 'usd', taxContext });
    builder.addProduct(productDoc, { ...traits, getPrices, getPrice });
    expect(getPrices).toHaveBeenCalledWith(productDoc, { currency: 'USD' });
    expect(getPrice).not.toHaveBeenCalled();
    expect(builder.getSnapshot().currency).toBe('USD');
    expect(builder.getSnapshot().lineItems[0].unitPriceMinor).toBe(400);
  });

  it.each(['L', 'S', undefined, 'unknown'])('prices the selected variant: %s', (variantId) => {
    const doc = { id: 'shirt', name: 'Shirt', sku: 'SHIRT-S', price: 1000 };
    const variantTraits: ProductTraits = { ...traits, getVariants: () => [
      { id: 'S', sku: 'SHIRT-S', prices: [{ amount: 1000, currency: 'USD', kind: 'base' }], stock: { status: 'in_stock' } },
      { id: 'L', sku: 'SHIRT-L', prices: [{ amount: 1500, currency: 'USD', kind: 'base' }], stock: { status: 'in_stock' } },
    ] };
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    if (variantId === 'unknown') {
      expect(() => builder.addProduct(doc, variantTraits, { variantId }))
        .toThrow('Unknown variant unknown for product shirt');
      expect(builder.getSnapshot().lineItems).toHaveLength(0);
    } else {
      builder.addProduct(doc, variantTraits, { variantId });
      expect(builder.getSnapshot().lineItems[0]).toMatchObject({
        name: 'Shirt', variantId, unitPriceMinor: variantId === 'L' ? 1500 : 1000,
        sku: variantId === 'L' ? 'SHIRT-L' : 'SHIRT-S',
      });
    }
  });

  it('keeps product pricing when getVariants is absent', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits, { variantId: 'L' });
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({ unitPriceMinor: 450, sku: 'ESP-001', variantId: 'L' });
  });

  it('merges only matching products, variants, prices and tax rates', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const input = { productId: 'p1', variantId: 'v1', name: 'Item', unitPrice: { amount: 1000, currency: 'USD' }, taxRates: [{ code: 'STATE', ratePpm: 60000 }] };
    const id = builder.addLine(input);
    expect(builder.addLine({ ...input, quantity: 2 })).toBe(id);
    builder.addLine({ ...input, unitPrice: { amount: 1100, currency: 'USD' } });
    builder.addLine({ ...input, taxRates: [{ code: 'STATE', ratePpm: 70000 }] });
    builder.addLine({ ...input, taxRates: [{ code: 'CITY', ratePpm: 60000 }] });
    builder.addLine({ ...input, variantId: 'v2' });
    expect(builder.getSnapshot().lineItems).toHaveLength(5);
    expect(builder.getSnapshot().lineItems[0].quantity).toBe(3);
  });

  it.each([false, true])('calculates stacked taxes (inclusive: %s)', (pricesIncludeTax) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax } });
    builder.addLine({
      productId: 'p1', name: 'Item', unitPrice: { amount: pricesIncludeTax ? 1085 : 1000, currency: 'USD' },
      taxRates: [{ code: 'STATE', ratePpm: 60000 }, { code: 'CITY', ratePpm: 25000 }],
    });
    const order = builder.getSnapshot();
    expect(order).toMatchObject({ subtotalMinor: 1000, taxMinor: 85, totalMinor: 1085 });
    expect(order.lineItems[0].taxMicros).toBe('85000000');
    expect(order.lineItems[0].taxLines).toEqual([
      { code: 'STATE', ratePpm: 60000, taxMicros: '60000000' },
      { code: 'CITY', ratePpm: 25000, taxMicros: '25000000' },
    ]);
  });

  it('puts the inclusive micro-unit split remainder on the last tax line', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: true } });
    builder.addLine({
      productId: 'p1', name: 'Item', unitPrice: { amount: 1, currency: 'USD' },
      taxRates: [{ ratePpm: 60000 }, { ratePpm: 25000 }],
    });
    const line = builder.getSnapshot().lineItems[0];
    expect(line.taxMicros).toBe('78341');
    expect(line.taxLines.map((tax) => tax.taxMicros)).toEqual(['55299', '23042']);
  });

  it('starts with an empty draft order', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const order = await firstValueFrom(builder.order$);
    expect(order.status).toBe('draft');
    expect(order.lineItems).toHaveLength(0);
    expect(order.subtotalMinor).toBe(0);
    expect(order.totalMinor).toBe(0);
  });

  it('adds a product as a line item', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits);

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(1);
    expect(order.lineItems[0].name).toBe('Espresso');
    expect(order.lineItems[0].unitPriceMinor).toBe(450);
    expect(order.lineItems[0].quantity).toBe(1);
    expect(order.lineItems[0].taxLines).toEqual([{ ratePpm: 100000, taxMicros: '45000000' }]);
  });

  it('increments quantity when adding same product twice', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits);
    const firstEmission = await firstValueFrom(builder.order$);
    builder.addProduct(productDoc, traits);
    expect(firstEmission.lineItems[0].quantity).toBe(1);

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(1);
    expect(order.lineItems[0].quantity).toBe(2);
  });

  it('treats different products as separate line items', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits);
    builder.addProduct(productDoc2, traits);

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(2);
  });

  it('calculates line totals with tax (exclusive)', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits);

    const order = await firstValueFrom(builder.order$);
    const line = order.lineItems[0];
    expect(line.taxMicros).toBe('45000000');
    expect(line.netMinor).toBe(450);
    expect(order.totalMinor).toBe(495);
  });

  it('calculates order totals', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits);
    builder.addProduct(productDoc2, traits);

    const order = await firstValueFrom(builder.order$);
    expect(order.subtotalMinor).toBe(950);
    expect(order.taxMinor).toBe(95);
    expect(order.totalMinor).toBe(1045);
    expect(order.balanceDueMinor).toBe(1045);
  });

  it('(q4) refuses part and non-finite quantities without changing the quantity or total', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct({ ...productDoc, price: 200 }, traits);
    const { totalMinor } = builder.getSnapshot();
    for (const quantity of [1.5, NaN, Infinity]) {
      expect(() => builder.updateQuantity(lineId, quantity)).toThrow(new RangeError('Quantity must be an integer >= 1'));
      expect(builder.getSnapshot().lineItems[0].quantity).toBe(1);
      expect(builder.getSnapshot().totalMinor).toBe(totalMinor);
    }
  });

  it('(q5) updates whole units and removes only for finite nonpositive quantities', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    for (const removal of [0, -1]) {
      const lineId = builder.addProduct(productDoc, traits);
      builder.updateQuantity(lineId, 3);
      expect(builder.getSnapshot().lineItems[0].quantity).toBe(3);
      expect(() => builder.updateQuantity(lineId, -Infinity)).toThrow(RangeError);
      expect(builder.getSnapshot().lineItems[0].quantity).toBe(3);
      builder.updateQuantity(lineId, removal);
      expect(builder.getSnapshot().lineItems).toHaveLength(0);
    }
  });

  it('updates line item quantity', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct(productDoc, traits);
    builder.updateQuantity(lineId, 3);

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems[0].quantity).toBe(3);
    expect(order.subtotalMinor).toBe(1350);
  });

  it.each([false, true])('setUnitPrice recomputes net and tax in the line tax mode (inclusive: %s)', (taxInclusive) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addLine({ productId: 'p1', name: 'Espresso', quantity: 2,
      unitPrice: { amount: 600, currency: 'USD', taxInclusive } });
    builder.setUnitPrice(lineId, 550);
    const order = builder.getSnapshot();
    expect(order.lineItems[0]).toMatchObject({ unitPriceMinor: 550, netMinor: 1100, taxInclusive,
      taxMicros: taxInclusive ? '100000000' : '110000000' });
    expect(order.lineItems[0].taxLines[0].taxMicros).toBe(taxInclusive ? '100000000' : '110000000');
    expect(order).toMatchObject({ taxMinor: taxInclusive ? 100 : 110, totalMinor: taxInclusive ? 1100 : 1210 });
  });

  it('setUnitPrice recomputes a 10% line discount from the new price', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct(productDoc, traits, { quantity: 2 });
    builder.applyLineDiscount(lineId, { type: 'percentage', value: 10 });
    builder.setUnitPrice(lineId, 1000);
    const line = builder.getSnapshot().lineItems[0];
    expect(line).toMatchObject({ unitPriceMinor: 1000, discountMinor: 200, netMinor: 1800, taxMicros: '180000000' });
    expect(line.discounts[0].amountMinor).toBe(200);
  });

  it('an order discount after a price edit is computed on the new price', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addLine({ productId: 'p1', name: 'Espresso', quantity: 1,
      unitPrice: { amount: 1000, currency: 'USD', taxInclusive: false } });
    builder.setUnitPrice(lineId, 2000);
    builder.applyOrderDiscount({ type: 'percentage', value: 10 });
    const order = builder.getSnapshot();
    expect(order.lineItems[0].orderDiscountMinor).toBe(200);
    expect(order).toMatchObject({ subtotalMinor: 1800, taxMinor: 180, totalMinor: 1980, discountMinor: 200 });
  });

  it('an order discount before a price edit is recomputed on the new price', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addLine({ productId: 'p1', name: 'Espresso', quantity: 1,
      unitPrice: { amount: 1000, currency: 'USD', taxInclusive: false } });
    builder.applyOrderDiscount({ type: 'percentage', value: 10 });
    builder.setUnitPrice(lineId, 2000);
    const order = builder.getSnapshot();
    expect(order.lineItems[0].orderDiscountMinor).toBe(200);
    expect(order).toMatchObject({ subtotalMinor: 1800, taxMinor: 180, totalMinor: 1980, discountMinor: 200 });
  });

  it('setUnitPrice caps a fixed discount at the new gross', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct(productDoc, traits, { quantity: 2 });
    builder.applyLineDiscount(lineId, { type: 'fixed', value: 700 });
    builder.setUnitPrice(lineId, 300);
    const line = builder.getSnapshot().lineItems[0];
    expect(line.discountMinor).toBe(line.unitPriceMinor * line.quantity);
    expect(line).toMatchObject({ discountMinor: 600, netMinor: 0, taxMicros: '0' });
    expect(line.discounts[0]).toMatchObject({ value: 700, amountMinor: 600 });
  });

  it.each([1.5, NaN, Infinity, -1])('setUnitPrice refuses an invalid price: %s', (amountMinor) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct(productDoc, traits);
    const before = builder.getSnapshot();
    expect(() => builder.setUnitPrice(lineId, amountMinor))
      .toThrow(new RangeError(amountMinor === -1 ? 'Price must be >= 0' : 'Price must be integer minor units'));
    expect(builder.getSnapshot()).toEqual(before);
  });

  it('setUnitPrice refuses an unknown line', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    expect(() => builder.setUnitPrice('missing', 100)).toThrow(new Error('Unknown line missing'));
  });

  it('addLine at the catalogue price creates a second line after a price edit', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const input = { productId: 'p1', name: 'Espresso', unitPrice: { amount: 450, currency: 'USD' } };
    const editedId = builder.addLine(input);
    builder.setUnitPrice(editedId, 300);
    const scannedId = builder.addLine(input);
    expect(scannedId).not.toBe(editedId);
    expect(builder.getSnapshot().lineItems).toMatchObject([
      { id: editedId, unitPriceMinor: 300, quantity: 1 }, { id: scannedId, unitPriceMinor: 450, quantity: 1 },
    ]);
  });

  it('removes a line item', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct(productDoc, traits);
    builder.addProduct(productDoc2, traits);
    builder.removeItem(lineId);

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(1);
    expect(order.lineItems[0].name).toBe('Latte');
  });

  it('sets and clears customer', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.setCustomer({ id: 'c1', name: 'Alice', email: 'alice@example.com' });

    let order = await firstValueFrom(builder.order$);
    expect(order.customer?.name).toBe('Alice');

    builder.setCustomer(null);
    order = await firstValueFrom(builder.order$);
    expect(order.customer).toBeNull();
  });

  it('sets note', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.setNote('Extra hot');

    const order = await firstValueFrom(builder.order$);
    expect(order.note).toBe('Extra hot');
  });

  it('clears the order', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits);
    builder.setNote('Test');
    builder.clear();

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(0);
    expect(order.note).toBe('');
    expect(order.subtotalMinor).toBe(0);
  });

  it('handles tax-inclusive pricing', async () => {
    const inclTax: TaxContext = { getTaxRatePpm: () => 100000, pricesIncludeTax: true };
    const builder = createOrderBuilder({ currency: 'USD', taxContext: inclTax });
    builder.addProduct(productDoc, traits);

    const order = await firstValueFrom(builder.order$);
    const line = order.lineItems[0];
    expect(line.taxMicros).toBe('40909091');
    expect(order.taxMinor).toBe(41);
    expect(order.totalMinor).toBe(450);
    expect(order.subtotalMinor).toBe(409);
    expect(order.totalMinor).toBe(450);
  });

  it('adds product with specific quantity', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits, { quantity: 5 });

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems[0].quantity).toBe(5);
  });

  it('removes line item when quantity set to 0', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct(productDoc, traits);
    builder.updateQuantity(lineId, 0);

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(0);
    expect(order.subtotalMinor).toBe(0);
  });

  it('removes line item when quantity set to negative', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct(productDoc, traits);
    builder.updateQuantity(lineId, -1);

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(0);
  });

  it('getSnapshot() matches order$ emission', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits);

    const fromObservable = await firstValueFrom(builder.order$);
    const fromSnapshot = builder.getSnapshot();
    expect(fromSnapshot.id).toBe(fromObservable.id);
    expect(fromSnapshot.lineItems).toEqual(fromObservable.lineItems);
    expect(fromSnapshot.totalMinor).toBe(fromObservable.totalMinor);
  });

  it('clear() resets payments, customer, and discounts', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    const lineId = builder.addProduct(productDoc, traits);
    builder.setCustomer({ id: 'c1', name: 'Alice' });
    builder.addPayment({ method: 'cash', amountMinor: 500 });
    builder.applyLineDiscount(lineId, { type: 'fixed', value: 100 });
    builder.applyOrderDiscount({ type: 'percentage', value: 10 });
    builder.clear();

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(0);
    expect(order.payments).toHaveLength(0);
    expect(order.discounts).toHaveLength(0);
    expect(order.customer).toBeNull();
    expect(order.note).toBe('');
  });

  it('M8: clear() removes the order meta (ADR-092 6d)', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.setMeta([{ key: 'a', value: 'b' }]);
    expect(builder.getSnapshot().meta).toEqual([{ key: 'a', value: 'b' }]);
    builder.clear();
    expect('meta' in builder.getSnapshot()).toBe(false);
  });

  it('throws when there is no price in the order currency', () => {
    const noPriceTraits = { ...traits, getPrices: () => [{ amount: 450, currency: 'EUR', kind: 'base' as const }] };
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    expect(() => builder.addProduct(productDoc, noPriceTraits))
      .toThrow('No price in USD for product p1');
    expect(builder.getSnapshot().lineItems).toHaveLength(0);
  });

  it("refuses an unsellable product before looking up its price", () => {
    const unsellableTraits = { ...traits, isSellable: () => false };
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    expect(() => builder.addProduct(productDoc, unsellableTraits))
      .toThrow("addProduct: this product isn't sold in this store's channel");
    expect(builder.getSnapshot().lineItems).toHaveLength(0);
  });

  it('adds same product with different variantIds as separate lines', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits, { variantId: 'small' });
    builder.addProduct(productDoc, traits, { variantId: 'large' });

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(2);
  });

  it('merges same product+variant on second add', async () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(productDoc, traits, { variantId: 'small' });
    builder.addProduct(productDoc, traits, { variantId: 'small' });

    const order = await firstValueFrom(builder.order$);
    expect(order.lineItems).toHaveLength(1);
    expect(order.lineItems[0].quantity).toBe(2);
  });
});

describe('per-price tax mode', () => {
  const store = (pricesIncludeTax: boolean, ratePpm = 190000): TaxContext => ({ getTaxRatePpm: () => ratePpm, pricesIncludeTax });

  // The Front desk's cases: €10.00 in the price's own mode, in a store of the other mode.
  // Paid (total) = displayed price × quantity to the cent; tax is the exact remainder.
  it.each([
    { taxInclusive: true, ratePpm: 190000, quantity: 1, totalMinor: 1000, taxMinor: 160, subtotalMinor: 840, taxMicros: '159663866' },
    { taxInclusive: true, ratePpm: 190000, quantity: 3, totalMinor: 3000, taxMinor: 479, subtotalMinor: 2521, taxMicros: '478991597' },
    { taxInclusive: true, ratePpm: 83750, quantity: 1, totalMinor: 1000, taxMinor: 77, subtotalMinor: 923, taxMicros: '77277970' },
    { taxInclusive: true, ratePpm: 83750, quantity: 3, totalMinor: 3000, taxMinor: 232, subtotalMinor: 2768, taxMicros: '231833910' },
    { taxInclusive: false, ratePpm: 190000, quantity: 1, totalMinor: 1190, taxMinor: 190, subtotalMinor: 1000, taxMicros: '190000000' },
    { taxInclusive: false, ratePpm: 190000, quantity: 3, totalMinor: 3570, taxMinor: 570, subtotalMinor: 3000, taxMicros: '570000000' },
    { taxInclusive: false, ratePpm: 83750, quantity: 1, totalMinor: 1084, taxMinor: 84, subtotalMinor: 1000, taxMicros: '83750000' },
    { taxInclusive: false, ratePpm: 83750, quantity: 3, totalMinor: 3251, taxMinor: 251, subtotalMinor: 3000, taxMicros: '251250000' },
  ])('charges €10.00 (inclusive: $taxInclusive) at $ratePpm ppm × $quantity as displayed', (row) => {
    const { taxInclusive, ratePpm, quantity, totalMinor, taxMinor, subtotalMinor, taxMicros } = row;
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(!taxInclusive) });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive }, taxRates: [{ ratePpm }], quantity });
    const order = builder.getSnapshot();
    const line = order.lineItems[0];
    expect(order).toMatchObject({ totalMinor, taxMinor, subtotalMinor, pricesIncludeTax: !taxInclusive });
    expect(line).toMatchObject({
      taxInclusive, netMinor: 1000 * quantity, taxMicros,
      priceTaxModeConverted: taxInclusive ? 'inclusive-to-exclusive' : 'exclusive-to-inclusive',
    });
    // Inclusive: paid = €10.00 × qty. Exclusive: paid = €10.00 × qty + its exact exclusive tax.
    expect(totalMinor).toBe(1000 * quantity + (taxInclusive ? 0 : roundMicrosToMinor(BigInt(1000 * quantity * ratePpm))));
    expect(roundMicrosToMinor(BigInt(line.taxMicros))).toBe(order.taxMinor);
    expect(order.subtotalMinor + order.taxMinor).toBe(order.totalMinor);
  });

  it.each([
    { pricesIncludeTax: false, subtotalMinor: 3000, taxMinor: 251, totalMinor: 3251 },
    { pricesIncludeTax: true, subtotalMinor: 2768, taxMinor: 232, totalMinor: 3000 },
  ])('an agreeing or missing flag gives today\'s numbers, with no marker (inclusive store: $pricesIncludeTax)', (row) => {
    const { pricesIncludeTax, subtotalMinor, taxMinor, totalMinor } = row;
    for (const flag of [{}, { taxInclusive: pricesIncludeTax }]) {
      const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(pricesIncludeTax, 83750) });
      builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR', ...flag }, quantity: 3 });
      const order = builder.getSnapshot();
      expect(order).toMatchObject({ subtotalMinor, taxMinor, totalMinor });
      expect(order.lineItems[0].taxInclusive).toBe(pricesIncludeTax);
      expect('priceTaxModeConverted' in order.lineItems[0]).toBe(false);
    }
  });

  it.each([
    { amount: 1085, quantity: 1, totalMinor: 1085, taxMinor: 85, taxMicros: ['60000000', '25000000'] },
    { amount: 1000, quantity: 3, totalMinor: 3000, taxMinor: 235, taxMicros: ['165898617', '69124424'] },
  ])('an inclusive multi-rate line follows the rule on the combined rate: $amount × $quantity', (row) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: store(false) });
    builder.addLine({
      productId: 'p1', name: 'Item', unitPrice: { amount: row.amount, currency: 'USD', taxInclusive: true }, quantity: row.quantity,
      taxRates: [{ code: 'STATE', ratePpm: 60000 }, { code: 'CITY', ratePpm: 25000 }],
    });
    const order = builder.getSnapshot();
    expect(order).toMatchObject({ totalMinor: row.totalMinor, taxMinor: row.taxMinor, subtotalMinor: row.totalMinor - row.taxMinor });
    expect(order.lineItems[0].taxLines.map((tax) => tax.taxMicros)).toEqual(row.taxMicros);
    expect(order.lineItems[0].taxMicros).toBe(String(BigInt(row.taxMicros[0]) + BigInt(row.taxMicros[1])));
  });

  it('keeps each line in its own mode in a mixed order, with an order discount allocated before tax', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(false) });
    builder.addLine({ productId: 'a', name: 'Inclusive', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: true }, quantity: 3 });
    builder.addLine({ productId: 'b', name: 'Store mode', unitPrice: { amount: 1000, currency: 'EUR' } });
    const before = builder.getSnapshot();
    const [a, b] = before.lineItems;
    expect(a).toMatchObject({ netMinor: 3000, taxMicros: '478991597', taxInclusive: true, priceTaxModeConverted: 'inclusive-to-exclusive' });
    expect(b).toMatchObject({ netMinor: 1000, taxMicros: '190000000', taxInclusive: false });
    expect('priceTaxModeConverted' in b).toBe(false);
    // Line A pays €30.00 (its shelf price), line B €10.00 + €1.90; tax is rounded once for the order.
    expect(before).toMatchObject({ totalMinor: 4190, taxMinor: 669, subtotalMinor: 3521 });
    expect(before.taxMinor).toBe(roundMicrosToMinor(BigInt(a.taxMicros) + BigInt(b.taxMicros)));
    expect(before.subtotalMinor + before.taxMinor).toBe(before.totalMinor);

    // The €1.00 is shared 3:1 by the own-mode amounts (€30.00 gross, €10.00 net); each line is taxed after its share.
    builder.applyOrderDiscount({ type: 'fixed', value: 100 });
    const after = builder.getSnapshot();
    expect(after.lineItems.map((li) => [li.orderDiscountMinor, li.netMinor])).toEqual([[75, 2925], [25, 975]]);
    expect(after.lineItems[1].taxMicros).toBe('185250000');
    expect(after).toMatchObject({ totalMinor: 4085, taxMinor: 652, subtotalMinor: 3433, discountMinor: 100 });
  });

  it('does not merge a flagged price into an unflagged line', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(false) });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: true } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: true } });
    expect(builder.getSnapshot().lineItems.map((li) => [li.taxInclusive, li.quantity])).toEqual([[true, 2], [false, 1]]);
  });

  it('charges a Medusa inclusive sale price once in an exclusive store', () => {
    const doc = {
      id: 'prod_1', title: 'Mug', variants: [{
        id: 'variant_1', sku: 'MUG-1',
        calculated_price: {
          currency_code: 'eur', original_amount: 12, calculated_amount: 10,
          is_original_price_tax_inclusive: true, is_calculated_price_tax_inclusive: true,
          calculated_price: { price_list_type: 'sale' },
        },
      }],
    };
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(false) });
    builder.addProduct(doc, medusaProductTraits, { variantId: 'variant_1' });
    const order = builder.getSnapshot();
    expect(order.lineItems[0]).toMatchObject({
      unitPriceMinor: 1000, sku: 'MUG-1', taxInclusive: true, priceTaxModeConverted: 'inclusive-to-exclusive',
    });
    expect(order).toMatchObject({ totalMinor: 1000, taxMinor: 160, subtotalMinor: 840, pricesIncludeTax: false });
  });
});

describe('pre-tax discounts (ADR-062)', () => {
  const store = (pricesIncludeTax: boolean, ratePpm = 200000): TaxContext => ({ getTaxRatePpm: () => ratePpm, pricesIncludeTax });

  it('takes a 10% order discount off the taxed base: €100.00 at 20% exclusive pays €108.00, not €110.00', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(false) });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 10000, currency: 'EUR' } });
    builder.applyOrderDiscount({ type: 'percentage', value: 10 });
    const order = builder.getSnapshot();
    expect(order).toMatchObject({ subtotalMinor: 9000, taxMinor: 1800, totalMinor: 10800, discountMinor: 1000 });
    expect(order.lineItems[0]).toMatchObject({ discountMinor: 1000, orderDiscountMinor: 1000, netMinor: 9000, taxMicros: '1800000000' });
    expect(order.discounts[0].amountMinor).toBe(1000);
  });

  it('pays €108.00 for a €120.00 line at 20% inclusive with €12.00 off, tax €18.00 the exact remainder', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(true) });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 12000, currency: 'EUR' } });
    builder.applyOrderDiscount({ type: 'fixed', value: 1200 });
    expect(builder.getSnapshot()).toMatchObject({ totalMinor: 10800, taxMinor: 1800, subtotalMinor: 9000, discountMinor: 1200 });
  });

  it.each([
    { discount: { type: 'percentage' as const, value: 10 }, shares: [300, 100], totalMinor: 3771, taxMinor: 602 },
    { discount: { type: 'fixed' as const, value: 100 }, shares: [75, 25], totalMinor: 4085, taxMinor: 652 },
    // A fixed discount caps at the sum of the own-mode amounts: €30.00 gross + €10.00 net.
    { discount: { type: 'fixed' as const, value: 999999 }, shares: [3000, 1000], totalMinor: 0, taxMinor: 0 },
  ])('discounts a mixed order on each line\'s own-mode amount: $discount.type $discount.value', (row) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(false, 190000) });
    builder.addLine({ productId: 'a', name: 'Inclusive', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: true }, quantity: 3 });
    builder.addLine({ productId: 'b', name: 'Exclusive', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.applyOrderDiscount(row.discount);
    const order = builder.getSnapshot();
    const [a, b] = order.lineItems;
    // A 10% share reduces the inclusive line's gross and the exclusive line's net by 10% each.
    expect([a.orderDiscountMinor, b.orderDiscountMinor]).toEqual(row.shares);
    expect([a.netMinor, b.netMinor]).toEqual([3000 - row.shares[0], 1000 - row.shares[1]]);
    expect(order).toMatchObject({ totalMinor: row.totalMinor, taxMinor: row.taxMinor, discountMinor: row.shares[0] + row.shares[1] });
    expect(order.discounts[0].amountMinor).toBe(row.shares[0] + row.shares[1]);
    // Paid = Σ post-discount gross, to the cent: the inclusive line's total, the exclusive line's net plus its tax.
    expect(order.totalMinor).toBe(a.netMinor + b.netMinor + roundMicrosToMinor(BigInt(b.taxMicros)));
    expect(order.taxMinor).toBe(roundMicrosToMinor(BigInt(a.taxMicros) + BigInt(b.taxMicros)));
    expect(order.subtotalMinor + order.taxMinor).toBe(order.totalMinor);
  });

  it('stacks line and order discounts on one line, and taxes what both leave', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: store(false, 100000) });
    const lineId = builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'USD' } });
    builder.applyLineDiscount(lineId, { type: 'percentage', value: 10 });
    builder.applyOrderDiscount({ type: 'fixed', value: 100 });
    let order = builder.getSnapshot();
    expect(order.lineItems[0]).toMatchObject({ discountMinor: 200, orderDiscountMinor: 100, netMinor: 800, taxMicros: '80000000' });
    expect(order).toMatchObject({ subtotalMinor: 800, taxMinor: 80, totalMinor: 880, discountMinor: 200 });
    // An order percentage applies to what the line discount leaves: 10% of €9.00.
    builder.removeDiscount(order.discounts[0].id);
    builder.applyOrderDiscount({ type: 'percentage', value: 10 });
    order = builder.getSnapshot();
    expect(order.lineItems[0]).toMatchObject({ discountMinor: 190, orderDiscountMinor: 90, netMinor: 810 });
    expect(order).toMatchObject({ taxMinor: 81, totalMinor: 891 });
  });

  it('reallocates order discounts when the lines change', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: store(false, 100000) });
    const first = builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'USD' } });
    builder.addLine({ productId: 'p2', name: 'Other', unitPrice: { amount: 1000, currency: 'USD' } });
    builder.applyOrderDiscount({ type: 'fixed', value: 101 });
    expect(builder.getSnapshot().lineItems.map((li) => li.orderDiscountMinor)).toEqual([51, 50]);
    builder.updateQuantity(first, 3);
    expect(builder.getSnapshot().lineItems.map((li) => li.orderDiscountMinor)).toEqual([76, 25]);
    builder.removeItem(first);
    expect(builder.getSnapshot()).toMatchObject({ totalMinor: 989, discountMinor: 101 });
  });

  it('adds two order-discount percentages instead of compounding them: 10% and 20% of €10.00 give €1.00 and €2.00', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(false) });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.applyOrderDiscount({ type: 'percentage', value: 10 });
    builder.applyOrderDiscount({ type: 'percentage', value: 20 });
    const order = builder.getSnapshot();
    // Before this change, the second discount compounded on what the first left: 100 then 180.
    expect(order.discounts.map((d) => d.amountMinor)).toEqual([100, 200]);
    expect(order.discountMinor).toBe(300);
  });

  it('caps the second of two 60% order discounts at what remains: 600 then 400, not 600 then 240', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(false) });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.applyOrderDiscount({ type: 'percentage', value: 60 });
    builder.applyOrderDiscount({ type: 'percentage', value: 60 });
    const order = builder.getSnapshot();
    expect(order.discounts.map((d) => d.amountMinor)).toEqual([600, 400]);
    expect(order.discountMinor).toBe(1000);
  });

  it('clamps a negative line discount so it cannot inflate the order (Front desk review of #115)', () => {
    // A €10.00 line, 20% exclusive, with a −€5.00 fixed line discount and a 10% order discount.
    // Unclamped, the line discount subtracted a negative amount and the order paid 1620 (€16.20) — the bug.
    // Clamped, the line discount is 0, the order discount is 100, and the total is 900 + 180 tax = 1080.
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: store(false) });
    const lineId = builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.applyLineDiscount(lineId, { type: 'fixed', value: -500 });
    builder.applyOrderDiscount({ type: 'percentage', value: 10 });
    const order = builder.getSnapshot();
    expect(order.lineItems[0]).toMatchObject({ discountMinor: 100, orderDiscountMinor: 100, netMinor: 900 });
    expect(order.discounts[0].amountMinor).toBe(100);
    expect(order).toMatchObject({ discountMinor: 100, taxMinor: 180, totalMinor: 1080 });
    expect(order.discountMinor).toBeGreaterThanOrEqual(0);
    expect(() => finalizeOrder(order)).toThrow('finalize: discounts are not supported by the server yet (order.create v2)');
  });
});
