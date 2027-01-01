// @vitest-environment node
import type { ProductTraits } from '@tallyui/core';
import { describe, expect, it } from 'vitest';
import { addEntryToCart } from '../sale/cart';
import { catalogueEntries } from '../sale/catalogue';
import type { TaxContext, WooRate } from '../tax/types';
import { roundedRemainder } from '../tender/cash-rounding';
import { splitUnitLines } from '../tender/split-units';
import { createOrderBuilder, DisplayFiguresError, displayLineOriginalMinor, type OrderBuilder } from './order-builder';
import { restoreOrderDraft, restoreSettleOnly } from './order-drafts';
import type { Order } from './types';

const rate = (id: number, percent: string): WooRate => ({ id, code: `rate-${id}`, label: `Rate ${id}`, rate: percent, priority: 1, compound: false, shipping: true });
/** Tax as a WooCommerce store has it: `rates` by tax class, '' the standard one. */
const woo = (rates: Record<string, string> = {}, pricesIncludeTax = false): TaxContext => ({
  pricesIncludeTax, rounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); },
  getTaxRates: (taxClass) => rates[taxClass ?? ''] ? [rate(taxClass ? 2 : 1, rates[taxClass ?? ''])] : [],
});
const make = (taxContext = woo(), currency = 'EUR', allowReturnLines: boolean | undefined = true) => createOrderBuilder({ currency, taxContext, allowReturnLines });
const add = (builder: OrderBuilder, amount: number, quantity: number, extra: { taxClass?: string; productId?: string } = {}) =>
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount, currency: builder.getSnapshot().currency }, quantity, ...extra });
/** `sold` and `back` are [quantity, unit price]. */
function sale(taxContext: TaxContext, sold: [number, number] | null, back: [number, number], currency?: string) {
  const builder = make(taxContext, currency);
  if (sold) add(builder, sold[1], sold[0]);
  add(builder, back[1], -back[0]);
  return builder;
}
const order = (builder: OrderBuilder): Order => builder.getSnapshot();
/** The displayed rows add up to the total, and no returned line shows money off. */
function displayAdds(o: Order) {
  const d = o.display;
  expect(d.lines.reduce((sum, line) => sum + line.amountMinor, 0)).toBe(d.subtotalMinor);
  expect(d.subtotalMinor - d.discountMinor + [...(d.fees ?? []), ...(d.shipping ?? [])].reduce((sum, row) => sum + row.amountMinor, 0)
    + (d.taxInclusive ? 0 : d.taxMinor)).toBe(o.totalMinor);
  for (const [index, line] of o.lineItems.entries()) if (line.quantity < 0) {
    expect(d.lines[index].amountMinor).toBeLessThanOrEqual(0);
    expect(d.lines[index].discounts).toEqual([]);
  }
}

describe('RL1 a returned line takes money off the sale', () => {
  const none = woo(), onTop = woo({ '': '10.0000' }), within = woo({ '': '10.0000' }, true);
  it.each<[number, string, () => OrderBuilder, number, number]>([
    [1, 'no tax', () => sale(none, [2, 1200], [1, 1200]), 1200, 0],
    [2, '10% on top', () => sale(onTop, [2, 10000], [1, 10000]), 11000, 1000],
    [3, '10% in the price', () => sale(within, [2, 10000], [1, 10000]), 10000, 909],
    [4, '10% in the price, odd cents', () => sale(within, [3, 333], [1, 499]), 500, 46],
    [5, 'even exchange', () => sale(none, [1, 1200], [1, 1200]), 0, 0],
    [9, 'only a return', () => sale(none, null, [1, 1200]), -1200, 0],
    [11, 'JPY, 10% in the price', () => sale(within, [2, 1200], [1, 1200], 'JPY'), 1200, 109],
    [12, 'KWD, 5% on top', () => sale(woo({ '': '5.0000' }), [2, 1260], [1, 1260], 'KWD'), 1323, 63],
  ])('row %i: %s', (_row, _name, build, totalMinor, taxMinor) => {
    const o = order(build());
    expect(o).toMatchObject({ totalMinor, taxMinor });
    displayAdds(o);
  });

  it.each([
    [6, { type: 'percentage', value: 10 }, 960, 240],
    [7, { type: 'fixed', value: 300 }, 900, 300],
    [8, { type: 'fixed', value: 3000 }, -1200, 2400],
  ] as const)('row %i: an order discount comes off the sold lines alone', (_row, discount, totalMinor, offMinor) => {
    const builder = sale(none, [2, 1200], [1, 1200]);
    builder.applyOrderDiscount({ id: 'd', ...discount });
    const o = order(builder);
    expect(o).toMatchObject({ totalMinor, taxMinor: 0 });
    expect(o.lineItems.map((line) => line.discountMinor)).toEqual([offMinor, 0]);
    expect(o.display.discountMinor).toBe(offMinor);
    displayAdds(o);
  });

  it('row 10: the line\'s own discount counts 0 while it is returned, and again when it is sold', () => {
    const builder = make();
    const id = add(builder, 1200, 1);
    builder.applyLineDiscount(id, { id: 'd', type: 'percentage', value: 10 });
    expect(order(builder).totalMinor).toBe(1080);
    builder.updateQuantity(id, -1);
    const back = order(builder);
    expect(back).toMatchObject({ totalMinor: -1200, taxMinor: 0 });
    expect(back.lineItems[0]).toMatchObject({ quantity: -1, unitPriceMinor: 1200, discountMinor: 0, discounts: [{ id: 'd', value: 10, amountMinor: 0 }] });
    expect(displayLineOriginalMinor(back, id)).toBeUndefined();
    displayAdds(back);
    builder.updateQuantity(id, 2);
    expect(order(builder).totalMinor).toBe(2160);
  });

  it('row 13: a tax-exempt customer', () => {
    const builder = sale(onTop, [2, 10000], [1, 10000]);
    builder.setTaxExempt(true);
    expect(order(builder)).toMatchObject({ totalMinor: 10000, taxMinor: 0 });
    displayAdds(order(builder));
  });

  it('row 14: with a fee and shipping', () => {
    const builder = sale(none, [2, 1200], [1, 1200]);
    builder.addFee({ name: 'Bag', amountMinor: 100 });
    builder.addShipping({ name: 'Post', amountMinor: 500 });
    expect(order(builder)).toMatchObject({ totalMinor: 1800, taxMinor: 0 });
    displayAdds(order(builder));
  });

  it('row 15: each line is taxed at its own rate', () => {
    const builder = make(woo({ '': '20.0000', reduced: '10.0000' }));
    add(builder, 10000, 1);
    add(builder, 5000, -1, { taxClass: 'reduced' });
    const o = order(builder);
    expect(o).toMatchObject({ totalMinor: 6500, taxMinor: 1500 });
    expect(o.lineItems.map((line) => Number(line.taxMicros) / 1e6)).toEqual([2000, -500]);
    displayAdds(o);
  });

  it('row 16: cash rounding rounds what is left', () => {
    const o = order(sale(none, [1, 1202], [1, 1200]));
    expect(o).toMatchObject({ totalMinor: 2, taxMinor: 0 });
    expect(roundedRemainder(o.totalMinor, 0, { incrementMinor: 5, mode: 'nearest' })).toBe(0);
  });

  it.each(['per_order', 'per_line_items', 'per_rate_group_items'] as const)('keeps a total below zero under %s rounding too', (granularity) => {
    const context: TaxContext = { pricesIncludeTax: false, rounding: { granularity, mode: 'half_up' }, getTaxRatePpm: () => 100000 };
    const o = order(sale(context, [1, 1000], [2, 1000]));
    expect(o).toMatchObject({ totalMinor: -1100, taxMinor: -100 });
    displayAdds(o);
  });

  it('takes off two returned lines', () => {
    const builder = sale(none, [3, 1200], [1, 1200]);
    add(builder, 500, -1);
    expect(order(builder)).toMatchObject({ totalMinor: 1900, taxMinor: 0 });
    displayAdds(order(builder));
  });

  it('takes off three of one item with odd cents and the tax in the price', () => {
    const o = order(sale(within, [1, 2000], [3, 333]));
    expect(o).toMatchObject({ totalMinor: 1001, taxMinor: 91 });
    displayAdds(o);
  });

  it('charges a percent fee on what is left after the return', () => {
    const builder = sale(none, [2, 1200], [1, 1200]);
    builder.addFee({ name: 'Service', percent: 10, amountMinor: 0 });
    expect(order(builder)).toMatchObject({ totalMinor: 1320, fees: [{ amountMinor: 120 }] });
    displayAdds(order(builder));
  });

  it('takes a line discount and an order discount off the sold line only', () => {
    const builder = make();
    const sold = add(builder, 1200, 2);
    builder.applyLineDiscount(sold, { id: 'line', type: 'percentage', value: 10 });
    builder.applyOrderDiscount({ id: 'order', type: 'percentage', value: 10 });
    expect(order(builder).totalMinor).toBe(1944);
    add(builder, 1200, -1);
    const o = order(builder);
    expect(o).toMatchObject({ totalMinor: 744, taxMinor: 0 });
    expect(o.lineItems[1]).toMatchObject({ quantity: -1, netMinor: -1200 });
    displayAdds(o);
  });

  it('charges no percent fee when more is returned than sold', () => {
    const builder = sale(none, [1, 1000], [2, 1000]);
    builder.addFee({ name: 'Service', percent: 10, amountMinor: 0 });
    expect(order(builder)).toMatchObject({ totalMinor: -1000, fees: [{ amountMinor: 0 }] });
  });
});

describe('RL2 a returned line stays its own line', () => {
  it.each([[1, -1], [-1, 1], [-1, -1]])('%i then %i of one product are two lines', (first, second) => {
    const builder = make();
    add(builder, 1200, first);
    add(builder, 1200, second);
    expect(order(builder).lineItems.map((line) => line.quantity)).toEqual([first, second]);
  });

  it('leaves the lines to split empty', () => {
    expect(splitUnitLines(order(sale(woo(), [2, 1200], [1, 1200])))).toEqual([]);
    expect(splitUnitLines(order(sale(woo(), [2, 1200], [1, 0])))).toEqual([]);
  });
});

describe('RL3 what a returned line refuses', () => {
  it('a negative unit price, new or edited', () => {
    const builder = make();
    expect(() => add(builder, -1200, -1)).toThrow('Price must be >= 0');
    const negative = add(builder, -1200, 1);
    expect(() => builder.updateQuantity(negative, -1)).toThrow('Price must be >= 0');
    const back = add(builder, 1200, -1);
    expect(() => builder.setUnitPrice(back, -1)).toThrow(RangeError);
    expect(order(builder).lineItems.map((line) => [line.quantity, line.unitPriceMinor])).toEqual([[1, -1200], [-1, 1200]]);
    builder.setUnitPrice(back, 900);
    expect(order(builder).lineItems[1]).toMatchObject({ quantity: -1, netMinor: -900 });
  });

  it('a part quantity, on a store with part quantities too', () => {
    for (const allowDecimalQuantity of [false, true]) {
      const builder = createOrderBuilder({ currency: 'EUR', taxContext: woo(), allowReturnLines: true, allowDecimalQuantity });
      const id = add(builder, 1200, 1);
      expect(() => add(builder, 1200, -0.5)).toThrow(/^Quantity must be/);
      expect(() => builder.updateQuantity(id, -1.5)).toThrow(/^Quantity must be/);
      expect(order(builder).lineItems.map((line) => line.quantity)).toEqual([1]);
      builder.updateQuantity(id, 0);
      expect(order(builder).lineItems).toEqual([]);
    }
  });

  it.each([undefined, false])('everything when the option is %s, as before', (allowReturnLines) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: woo(), allowReturnLines });
    expect(() => add(builder, 1200, -1)).toThrow('Quantity must be an integer >= 1');
    const id = add(builder, 1200, 1);
    builder.updateQuantity(id, -1);
    expect(order(builder).lineItems).toEqual([]);
  });
});

describe('RL4 a parked sale with a returned line', () => {
  const context = woo({ '': '10.0000' });
  const parked = (exempt = false) => {
    const builder = sale(context, [2, 10000], [1, 10000]);
    builder.applyLineDiscount(order(builder).lineItems[1].id, { id: 'own', type: 'percentage', value: 10 });
    builder.applyOrderDiscount({ id: 'd', type: 'percentage', value: 10 });
    if (exempt) builder.setTaxExempt(true);
    return order(builder);
  };

  it.each([false, true])('comes back with the same figures (tax exempt: %s)', (exempt) => {
    const saved = parked(exempt);
    const back = order(restoreOrderDraft(JSON.parse(JSON.stringify(saved)), { currency: 'EUR', taxContext: context, allowReturnLines: true }));
    expect(back).toMatchObject({ totalMinor: saved.totalMinor, taxMinor: saved.taxMinor, display: saved.display });
    expect(back.lineItems.map((line) => line.quantity)).toEqual([2, -1]);
  });

  it.each([false, true])('is not opened when the store takes none, except settle only (tax exempt: %s)', (exempt) => {
    const saved = parked(exempt);
    expect(() => restoreOrderDraft(saved, { currency: 'EUR', taxContext: context })).toThrow(DisplayFiguresError);
    expect(() => restoreOrderDraft(saved, { currency: 'EUR', taxContext: context, allowReturnLines: () => false })).toThrow(DisplayFiguresError);
    const settle = restoreSettleOnly(saved, 'EUR', context)?.getSnapshot();
    expect([settle?.totalMinor, settle?.lineItems.map((line) => line.quantity)]).toEqual([saved.totalMinor, [2, -1]]);
  });
});

describe('a scan never raises a returned line', () => {
  type Doc = { id: string };
  const prices = [{ amount: 1200, currency: 'EUR', kind: 'base' as const }];
  const traits = {
    getId: (doc: Doc) => doc.id, getName: () => 'Item', getSku: () => undefined, getImageUrl: () => undefined,
    isSellable: () => true, getVariantCount: () => 1, getPrices: () => prices,
    getVariants: (doc: Doc) => [{ id: `${doc.id}-v`, prices, stock: { status: 'in_stock' as const } }],
  } as unknown as ProductTraits<Doc>;
  const [entry] = catalogueEntries([{ id: 'p' }], traits);
  const scan = (builder: OrderBuilder, options?: { separate?: boolean }) => addEntryToCart(builder, entry, traits, 'EUR', undefined, options);
  const lines = (builder: OrderBuilder) => order(builder).lineItems.map((line) => [line.id, line.quantity]);

  it('RL5 a returned line alone: the first scan makes a sold line, the second raises it', () => {
    const builder = make();
    const back = scan(builder);
    builder.updateQuantity(back, -1);
    const sold = scan(builder);
    expect(scan(builder)).toBe(sold);
    expect(lines(builder)).toEqual([[back, -1], [sold, 2]]);
  });

  it('RL6 a returned and a sold line: the scan raises the sold one', () => {
    const builder = make();
    const back = scan(builder);
    const sold = scan(builder, { separate: true });
    builder.updateQuantity(back, -1);
    builder.updateQuantity(sold, 2);
    expect(scan(builder)).toBe(sold);
    expect(lines(builder)).toEqual([[back, -1], [sold, 3]]);
  });
});
