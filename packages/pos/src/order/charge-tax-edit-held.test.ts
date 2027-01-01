import { describe, expect, it } from 'vitest';
import type { TaxContext, WooRate } from '../tax/types';
import { createOrderBuilder, type OrderBuilder } from './order-builder';
import { draftKeeps, restoreOrderDraft } from './order-drafts';
import type { ChargeInput, Order } from './types';

// #3575: a fee or shipping charge whose tax is edited on a sale held on its saved rates takes today's rate, as a custom line does.
interface Rates { standard: number; reduced: number }
const OLD: Rates = { standard: 10, reduced: 5 }, TODAY: Rates = { standard: 20, reduced: 8 }, LATER: Rates = { standard: 30, reduced: 9 };
const wooRate = (id: number, percent: number): WooRate =>
  ({ id, code: `rate-${id}`, label: `Rate ${id}`, rate: percent.toFixed(4), priority: 1, compound: false, shipping: true });
const classOf = (taxClass?: string) => taxClass === 'reduced' ? 'reduced' as const : 'standard' as const;
const woo = (rates: Rates, pricesIncludeTax = false): TaxContext => ({
  pricesIncludeTax, rounding: { granularity: 'woocommerce', roundAtSubtotal: false }, shippingTaxClass: 'standard',
  getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); },
  getTaxRates: (taxClass) => [wooRate(classOf(taxClass) === 'reduced' ? 2 : 1, rates[classOf(taxClass)])],
});
const generic = (rates: Rates, pricesIncludeTax = false): TaxContext => ({ pricesIncludeTax, getTaxRatePpm: (taxClass) => rates[classOf(taxClass)] * 10000 });
type Make = typeof woo;
const stores: { store: string; make: Make }[] = [{ store: 'WooCommerce', make: woo }, { store: 'generic', make: generic }];

interface Charges { fee?: Partial<ChargeInput>; post?: Partial<ChargeInput> }
/** A line of 20.00, a fee of 10.00 and shipping of 5.00, parked at `OLD` with 5.00 the store took, and restored at `today`. */
function held(make: Make, { fee, post }: Charges = {}, today = TODAY, inclusive = false): OrderBuilder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: make(OLD, inclusive) });
  builder.addLine({ productId: 'p1', name: 'Tea', unitPrice: { amount: 2000, currency: 'EUR' } });
  builder.addFee({ id: 'fee', name: 'Fee', amountMinor: 1000, ...fee });
  builder.addShipping({ id: 'post', name: 'Post', amountMinor: 500, ...post });
  builder.addPayment({ method: 'external', amountMinor: 500, reference: 'Cash', storePaymentId: 's1', status: 'captured', locked: true });
  return again(builder, make, today, inclusive);
}
function again(builder: OrderBuilder, make: Make, today: Rates, inclusive = false) {
  const saved = JSON.parse(JSON.stringify(builder.getSnapshot())) as Order;
  return restoreOrderDraft(saved, { currency: 'EUR', taxContext: make(today, inclusive), ...draftKeeps(saved) });
}
/** The percent each item is taxed at, and the sale's tax and total. */
function shown(builder: OrderBuilder) {
  const order = builder.getSnapshot();
  const percent = (items: readonly { taxLines: readonly { ratePpm: number }[] }[] = []) =>
    items.map(({ taxLines }) => taxLines.reduce((sum, { ratePpm }) => sum + ratePpm / 10000, 0))[0];
  return { line: percent(order.lineItems), fee: percent(order.fees), post: percent(order.shipping), tax: order.taxMinor, total: order.totalMinor };
}

describe.each(stores)('the tax of a charge edited on a sale held on its saved rates, $store (#3575)', ({ make }) => {
  it('CTE0: the sale opens at the rates it was parked with', () => {
    expect(shown(held(make))).toEqual({ line: 10, fee: 10, post: 10, tax: 350, total: 3850 });
  });

  it('CTE1: a fee moved to another tax class takes that class\'s rate of today, the rest keeps its saved rate', () => {
    const builder = held(make);
    builder.updateFee('fee', { taxClass: 'reduced' });
    expect(shown(builder)).toEqual({ line: 10, fee: 8, post: 10, tax: 330, total: 3830 });
    expect(builder.getSnapshot().fees![0].taxClass).toBe('reduced');
  });

  it('CTE2: a fee without tax made taxable takes the rate of today', () => {
    const builder = held(make, { fee: { taxStatus: 'none' } });
    expect(shown(builder)).toMatchObject({ fee: 0, tax: 250, total: 3750 });
    builder.updateFee('fee', { taxStatus: 'taxable' });
    expect(shown(builder)).toEqual({ line: 10, fee: 20, post: 10, tax: 450, total: 3950 });
  });

  it('CTE3: shipping without tax made taxable takes the rate of today', () => {
    const builder = held(make, { post: { taxStatus: 'none' } });
    expect(shown(builder)).toMatchObject({ post: 0, tax: 300, total: 3800 });
    builder.updateShipping('post', { taxStatus: 'taxable' });
    expect(shown(builder)).toEqual({ line: 10, fee: 10, post: 20, tax: 400, total: 3900 });
  });

  it('CTE4: a fee and shipping set to No tax pay none', () => {
    const builder = held(make);
    builder.updateFee('fee', { taxStatus: 'none' });
    builder.updateShipping('post', { taxStatus: 'none' });
    expect(shown(builder)).toEqual({ line: 10, fee: 0, post: 0, tax: 200, total: 3700 });
  });

  it('CTE5: a tax edited and put back takes the rate of today, as on a custom line', () => {
    const builder = held(make);
    builder.updateFee('fee', { taxClass: 'reduced' });
    builder.updateFee('fee', { taxClass: undefined });
    builder.updateShipping('post', { taxStatus: 'none' });
    builder.updateShipping('post', { taxStatus: 'taxable' });
    expect(shown(builder)).toEqual({ line: 10, fee: 20, post: 20, tax: 500, total: 4000 });
  });

  it.each<[string, Partial<ChargeInput>, number]>([
    ['the name', { name: 'Wrapping' }, 350],
    ['the amount', { amountMinor: 3000 }, 550],
    ['the same tax status', { taxStatus: 'taxable' }, 350],
    ['the tax status, to none given', { taxStatus: undefined }, 350],
    ['no class, written as an empty one', { taxClass: '' }, 350],
  ])('CTE6: a fee keeps its saved rate when the edit changes only %s', (_what, patch, tax) => {
    const builder = held(make);
    builder.updateFee('fee', patch);
    expect(shown(builder)).toMatchObject({ line: 10, fee: 10, post: 10, tax });
  });

  it('CTE7: shipping keeps its saved rate when the edit changes only its name or its amount', () => {
    const builder = held(make);
    builder.updateShipping('post', { name: 'Courier', taxStatus: 'taxable' });
    builder.updateShipping('post', { amountMinor: 1500 });
    expect(shown(builder)).toMatchObject({ line: 10, fee: 10, post: 10, tax: 450 });
  });

  it('CTE8: an edit that is refused changes nothing, now or at the next change', () => {
    const builder = held(make);
    expect(() => builder.updateFee('fee', { taxClass: 'reduced', amountMinor: -1 })).toThrow(RangeError);
    expect(() => builder.updateShipping('post', { taxStatus: 'none', amountMinor: -1 })).toThrow(RangeError);
    builder.setNote('Gift');
    expect(shown(builder)).toEqual({ line: 10, fee: 10, post: 10, tax: 350, total: 3850 });
  });

  it('CTE9: a percent fee moved to another class keeps that class\'s rate of today when the lines change', () => {
    const builder = held(make, { fee: { percent: 10 } });
    expect(shown(builder)).toMatchObject({ fee: 10, tax: 270 });
    builder.updateFee('fee', { taxClass: 'reduced' });
    builder.updateQuantity(builder.getSnapshot().lineItems[0].id, 2);
    // 40.00 at 10%, a fee of 4.00 at 8%, 5.00 at 10%.
    expect(shown(builder)).toEqual({ line: 10, fee: 8, post: 10, tax: 482, total: 5382 });
  });

  it('CTE10: parked again with the store\'s payment, the edited fee keeps the rate it was edited to', () => {
    const builder = held(make);
    builder.updateFee('fee', { taxClass: 'reduced' });
    expect(shown(again(builder, make, LATER))).toEqual({ line: 10, fee: 8, post: 10, tax: 330, total: 3830 });
  });

  it('CTE11: a removed fee that is put back keeps the rate it was edited to', () => {
    const builder = held(make);
    builder.updateFee('fee', { taxClass: 'reduced' });
    const [fee] = builder.getSnapshot().fees!;
    builder.removeFee('fee');
    builder.restoreItem('fee', fee, 0);
    expect(shown(builder)).toEqual({ line: 10, fee: 8, post: 10, tax: 330, total: 3830 });
  });

  it('CTE12: a fee moved to another class on a tax-exempt sale has that class\'s rate of today once the exemption goes', () => {
    const builder = held(make);
    builder.setTaxExempt(true);
    builder.updateFee('fee', { taxClass: 'reduced' });
    expect(builder.getSnapshot()).toMatchObject({ taxMinor: 0, totalMinor: 3500 });
    builder.setTaxExempt(false);
    expect(shown(builder)).toEqual({ line: 10, fee: 8, post: 10, tax: 330, total: 3830 });
  });

  it('CTE13: with prices that include tax the total stays and the tax follows the class of today', () => {
    const builder = held(make, {}, TODAY, true);
    expect(shown(builder)).toMatchObject({ fee: 10, total: 3500 });
    builder.updateFee('fee', { taxClass: 'reduced' });
    // 20.00 and 5.00 at 10% hold 2.27; 10.00 at 8% holds 0.74.
    expect(shown(builder)).toEqual({ line: 10, fee: 8, post: 10, tax: 301, total: 3500 });
  });
});

describe('the class of a shipping charge edited on a sale held on its saved rates (#3575)', () => {
  it('CTE14: WooCommerce sets the class of shipping itself, so a class in the edit does not move the rate', () => {
    const builder = held(woo, { post: { taxClass: 'reduced' } });
    builder.updateShipping('post', { name: 'Courier', taxClass: undefined });
    expect(shown(builder)).toEqual({ line: 10, fee: 10, post: 10, tax: 350, total: 3850 });
  });

  it('CTE15: elsewhere shipping moved to another class takes that class\'s rate of today', () => {
    const builder = held(generic);
    builder.updateShipping('post', { taxClass: 'reduced' });
    expect(shown(builder)).toEqual({ line: 10, fee: 10, post: 8, tax: 340, total: 3840 });
  });

  it('CTE16: on WooCommerce a class named standard is no class, so the fee keeps its saved rate', () => {
    const builder = held(woo);
    builder.updateFee('fee', { taxClass: 'standard' });
    expect(shown(builder)).toEqual({ line: 10, fee: 10, post: 10, tax: 350, total: 3850 });
  });
});
