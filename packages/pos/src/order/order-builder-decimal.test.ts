import { describe, expect, it } from 'vitest';
import type { TaxContext, WooRate } from '../tax/types';
import { createOrderBuilder, SPLIT_PART_QUANTITY } from './order-builder';

function make(ratePpm = 0, pricesIncludeTax = false) {
  return createOrderBuilder({ currency: 'GBP', allowDecimalQuantity: true,
    taxContext: { pricesIncludeTax, getTaxRatePpm: () => ratePpm } });
}
function add(builder: ReturnType<typeof make>, amount: number, quantity: number) {
  return builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount, currency: 'GBP' }, quantity });
}
const gridError = new RangeError('Quantity must be on the 10^-6 grid and > 0');

describe('decimal line gross', () => {
  it('DQ1 rounds before totaling an untaxed order', () => {
    const builder = make();
    add(builder, 333, 1.5);
    expect(builder.getSnapshot()).toMatchObject({ lineItems: [{ netMinor: 500 }], totalMinor: 500 });
  });

  it('DQ2 keeps an exact fractional product', () => {
    const builder = make();
    add(builder, 1000, 0.125);
    expect(builder.getSnapshot().lineItems[0].netMinor).toBe(125);
  });

  it('DQ3 adds exclusive tax on the rounded gross', () => {
    const builder = make(100000);
    add(builder, 333, 1.5);
    expect(builder.getSnapshot()).toMatchObject({ lineItems: [{ netMinor: 500, taxMicros: '50000000' }], taxMinor: 50, totalMinor: 550 });
  });

  it('DQ4 extracts inclusive tax from the rounded gross', () => {
    const builder = make(100000, true);
    add(builder, 333, 1.5);
    expect(builder.getSnapshot()).toMatchObject({ lineItems: [{ taxMicros: '45454545' }], taxMinor: 45, totalMinor: 500 });
  });

  it('DQ5 applies a percentage discount before tax', () => {
    const builder = make(100000);
    builder.applyLineDiscount(add(builder, 333, 1.5), { type: 'percentage', value: 10 });
    expect(builder.getSnapshot()).toMatchObject({ lineItems: [{ discounts: [{ amountMinor: 50 }], netMinor: 450 }], taxMinor: 45 });
  });

  it('DQ5b rounds the line before rounding its percentage discount', () => {
    const builder = make();
    builder.applyLineDiscount(add(builder, 100, 1.005), { type: 'percentage', value: 50 });
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({ discounts: [{ amountMinor: 51 }], netMinor: 50 });
  });

  it('DQ6 applies a fixed discount before tax', () => {
    const builder = make(100000);
    builder.applyLineDiscount(add(builder, 333, 1.5), { type: 'fixed', value: 100 });
    expect(builder.getSnapshot()).toMatchObject({ lineItems: [{ netMinor: 400 }], taxMinor: 40 });
  });

  it('DQ7 rounds an exact decimal half up', () => {
    const builder = make();
    add(builder, 100, 1.005);
    expect(builder.getSnapshot().lineItems[0].netMinor).toBe(101);
  });

  it.each([
    ['DQ9', 333, 1.5, 1.5, 3, 999],
    ['DQ10', 1000, 0.1, 0.2, 0.3, 300],
  ] as const)('%s merges quantities before calculating gross', (_id, unit, first, second, quantity, netMinor) => {
    const builder = make();
    add(builder, unit, first);
    add(builder, unit, second);
    expect(builder.getSnapshot().lineItems).toMatchObject([{ quantity, netMinor }]);
  });

  it('DQ11 rejects invalid additions without changing the order', () => {
    const builder = make(), before = builder.getSnapshot();
    for (const quantity of [0, -1, NaN, Infinity, 1.0000001]) {
      expect(() => add(builder, 333, quantity)).toThrow(gridError);
      expect(builder.getSnapshot()).toBe(before);
    }
  });

  it('DQ12 refuses invalid updates but accepts a new part quantity', () => {
    const builder = make(), id = add(builder, 333, 1), before = builder.getSnapshot();
    for (const quantity of [NaN, Infinity, 1.0000001]) {
      expect(() => builder.updateQuantity(id, quantity)).toThrow(gridError);
      expect(builder.getSnapshot()).toBe(before);
    }
    builder.updateQuantity(id, 2.5);
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({ quantity: 2.5, netMinor: 833 });
  });

  it('DQ13 rejects part quantities by default', () => {
    const builder = createOrderBuilder({ currency: 'GBP', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    const id = add(builder, 333, 1), error = new RangeError('Quantity must be an integer >= 1');
    expect(() => add(builder, 333, 1.5)).toThrow(error);
    expect(() => builder.updateQuantity(id, 1.5)).toThrow(error);
  });

  it('DQ14 refuses to split a part quantity without changing the order', () => {
    const builder = make(), id = add(builder, 333, 1.5), before = builder.getSnapshot();
    expect(() => builder.splitLine(id)).toThrow(new RangeError(SPLIT_PART_QUANTITY));
    expect(builder.getSnapshot()).toBe(before);
  });

  it.each([['DQ15', false], ['DQ16', true]] as const)('%s matches WooCommerce figures for the equivalent whole line', (_id, pricesIncludeTax) => {
    const rate: WooRate = { id: 1, code: 'rate-1', label: 'Rate 1', rate: '10.0000', priority: 1, compound: false, shipping: true };
    const taxContext: TaxContext = { pricesIncludeTax, rounding: { granularity: 'woocommerce', roundAtSubtotal: false },
      getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); }, getTaxRates: () => [rate] };
    const part = createOrderBuilder({ currency: 'GBP', taxContext, allowDecimalQuantity: true });
    const whole = createOrderBuilder({ currency: 'GBP', taxContext });
    add(part, 333, 1.5);
    add(whole, 500, 1);
    const { netMinor, taxMicros, totalMinor, taxLines } = whole.getSnapshot().lineItems[0];
    expect(part.getSnapshot().lineItems[0]).toMatchObject({ netMinor, taxMicros, totalMinor, taxLines });
  });

  it('DQ17 displays the rounded gross on an untaxed exclusive line', () => {
    const builder = make(), lineId = add(builder, 333, 1.5);
    expect(builder.getSnapshot().display.lines).toMatchObject([{ lineId, amountMinor: 500 }]);
  });
});
