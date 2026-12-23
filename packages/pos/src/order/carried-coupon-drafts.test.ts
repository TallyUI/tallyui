// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { finalizeOrder } from '../pos-order/finalize';
import { capturedMinor } from '../tender/payment-legs';
import { DEFAULT_TAX_ROUNDING } from '../tax/exact';
import type { TaxContext, WooRate } from '../tax/types';
import { couponPricingBasis, createOrderBuilder } from './order-builder';
import { orderDraftSchema, restoreOrderDraft, writeOrderDraft } from './order-drafts';
import type { Order } from './types';

const currency = 'EUR', code = 'refused-save';
const taxContext: TaxContext = { pricesIncludeTax: true, getTaxRatePpm: () => 190000 };
function sale() {
  const builder = createOrderBuilder({ currency, taxContext });
  const first = builder.addLine({ productId: 'p1', name: 'Inclusive', taxClass: 'standard',
    unitPrice: { amount: 1190, currency, taxInclusive: true } });
  const second = builder.addLine({ productId: 'p2', name: 'Exclusive',
    unitPrice: { amount: 500, currency, taxInclusive: false } });
  builder.setCoupons([code], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([[code, { couponId: 'promo_1', lines: [{ lineId: first, amountMinor: 100 }, { lineId: second, amountMinor: 50 }] }]]) });
  builder.addPayment({ method: 'cash', status: 'captured', amountMinor: builder.getSnapshot().totalMinor });
  return builder;
}
const figures = ({ subtotalMinor, taxMinor, totalMinor }: Order) => ({ subtotalMinor, taxMinor, totalMinor });

describe('carried coupon drafts', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `carrieddrafts${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  });
  afterEach(async () => { await db.remove(); });

  it('D1: restores carried coupons and their figures through JSON without keepCoupons', () => {
    const saved = sale().getSnapshot();
    const restored = restoreOrderDraft(JSON.parse(JSON.stringify(saved)), { currency, taxContext }).getSnapshot();
    expect(saved.coupons?.[0]).toMatchObject({ carried: true, lines: [
      { lineId: saved.lineItems[0].id, amountMinor: 100 }, { lineId: saved.lineItems[1].id, amountMinor: 50 },
    ] });
    expect(restored.coupons).toEqual(saved.coupons);
    expect(figures(restored)).toEqual(figures(saved));
    expect(restored.display.coupons).toEqual(saved.display.coupons);
    expect(restored.payments).toEqual(saved.payments);
    expect(restored.couponPricesStale).toBeUndefined();
  });

  it('D2: keeps an explicitly stale carried draft stale', () => {
    const saved = { ...sale().getSnapshot(), couponPricesStale: true as const };
    expect(restoreOrderDraft(saved, { currency, taxContext }).getSnapshot().couponPricesStale).toBe(true);
  });

  it('D2: a class-taxed line restored on a different rate makes the saved carried basis stale', () => {
    const saved = sale().getSnapshot();
    expect(saved.lineItems[0].taxFromClass).toBe(true);
    const restored = restoreOrderDraft(saved, { currency,
      taxContext: { ...taxContext, getTaxRatePpm: () => 200000 } }).getSnapshot();
    expect(restored.lineItems[0].taxLines[0].ratePpm).toBe(200000);
    expect(restored.couponPricesStale).toBe(true);
  });

  it('D4: refuses a draft mixing carried and redeemable coupons', () => {
    const saved = sale().getSnapshot();
    const mixed = { ...saved, coupons: [...saved.coupons!,
      { code: 'redeemable', couponId: 'promo_2', discountMinor: 0, discountTaxMinor: 0 }] };
    expect(() => restoreOrderDraft(mixed, { currency, taxContext }))
      .toThrow('restoreOrderDraft: a draft cannot mix carried and redeemable coupons');
  });

  it('D3: a quantity edit stays stale through write and restore, and finalize refuses it', async () => {
    const builder = sale();
    builder.updateQuantity(builder.getSnapshot().lineItems[0].id, 2);
    const edited = builder.getSnapshot();
    expect(edited.couponPricesStale).toBe(true);
    const id = await writeOrderDraft(db.pos_drafts, edited);
    const doc = await db.pos_drafts.findOne(id).exec();
    const saved: Order = JSON.parse(doc!.toJSON().data);
    const restored = restoreOrderDraft(saved, { currency, taxContext }).getSnapshot();
    expect(restored.coupons).toEqual(edited.coupons);
    expect(restored.couponPricesStale).toBe(true);
    expect(() => finalizeOrder(restored, { capabilities: { orderCreate: 12 } }))
      .toThrow("finalize: the coupons' prices are out of date; price the coupons again before finalizing");
  });
});

// TallyUI#3184: a line rebuilt from its parked rates loses its class; that alone never makes the carried amounts stale.
describe('carried coupon drafts with a named tax class (#3184)', () => {
  type Line = Partial<Parameters<ReturnType<typeof createOrderBuilder>['addLine']>[0]>;
  const net = (ratePpm = 190000, extra: Partial<TaxContext> = {}): TaxContext => ({ pricesIncludeTax: false,
    getTaxRatePpm: (taxClass) => taxClass === 'standard' ? ratePpm : 70000, ...extra });
  const woo = (rate = '19.0000'): TaxContext => ({ pricesIncludeTax: false,
    rounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); },
    getTaxRates: (taxClass) => taxClass === 'standard'
      ? [{ id: 1, code: 'rate-1', label: 'Rate 1', rate, priority: 1, compound: false, shipping: true } satisfies WooRate] : [] });

  /** A class line of 1000 and a plain line of 500 with 100 and 50 carried off them, parked through JSON. */
  function parked(context: TaxContext, captured: 'none' | 'part' | 'all', line: Line = {}, exempt = false): Order {
    const builder = createOrderBuilder({ currency, taxContext: context });
    const first = builder.addLine({ productId: 'p1', name: 'Tea', taxClass: 'standard', unitPrice: { amount: 1000, currency }, ...line });
    const second = builder.addLine({ productId: 'p2', name: 'Cup', unitPrice: { amount: 500, currency } });
    builder.setCoupons([code], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([[code, { couponId: 'promo_1', lines: [{ lineId: first, amountMinor: 100 }, { lineId: second, amountMinor: 50 }] }]]) });
    if (exempt) builder.setTaxExempt(true);
    if (captured !== 'none') builder.addPayment({ method: 'cash', status: 'captured',
      amountMinor: captured === 'all' ? builder.getSnapshot().totalMinor : 400 });
    const saved = JSON.parse(JSON.stringify(builder.getSnapshot())) as Order;
    expect(saved.couponPricesStale).toBeUndefined();
    expect((saved.exemptedFrom ?? saved).lineItems[0].taxClass).toBe('standard');
    return saved;
  }
  /** Restores as useSale and OrderManager do: captured money keeps the parked rates. */
  const restore = (saved: Order, context: TaxContext) =>
    restoreOrderDraft(saved, { currency, taxContext: context, keepTaxRates: capturedMinor(saved.payments) !== 0 });
  const totals = ({ subtotalMinor, discountMinor, taxMinor, totalMinor, display, coupons }: Order) => ({ subtotalMinor, discountMinor,
    taxMinor, totalMinor, coupons, shown: [display.subtotalMinor, display.discountMinor, display.taxMinor, display.totalMinor] });
  function expectSame(restored: Order, saved: Order) {
    expect(totals(restored)).toEqual(totals(saved));
    expect(restored.couponPricesStale).toBeUndefined();
  }

  it.each(['part', 'all'] as const)('B1/B2: a class line with captured money (%s) is not stale and finalizes', (captured) => {
    const saved = parked(net(), captured);
    const builder = restore(saved, net());
    expectSame(builder.getSnapshot(), saved);
    const { balanceDueMinor } = builder.getSnapshot();
    expect(balanceDueMinor > 0).toBe(captured === 'part');
    if (balanceDueMinor) builder.addPayment({ method: 'cash', status: 'captured', amountMinor: balanceDueMinor });
    expect(finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 } }).totalMinor).toBe(saved.totalMinor);
  });

  it('B3: a part-paid class line keeps its parked rate when the rate changed, so it is not stale', () => {
    const saved = parked(net(), 'part');
    const restored = restore(saved, net(200000)).getSnapshot();
    expect(restored.lineItems[0].taxLines[0].ratePpm).toBe(190000);
    expectSame(restored, saved);
  });

  it('B4: a part-paid untaxed class line that loses its mapped rate code is not stale', () => {
    const context = net(190000, { getTaxRateCode: (taxClass) => taxClass === 'standard' ? 'STD' : undefined });
    const saved = parked(context, 'part', { taxStatus: 'none' });
    expect(saved.lineItems[0].taxLines).toEqual([{ code: 'STD', ratePpm: 0, taxMicros: '0' }]);
    expectSame(restore(saved, context).getSnapshot(), saved);
  });

  it('B5: a part-paid custom class line is not stale', () => {
    const saved = parked(net(), 'part', { custom: true });
    expectSame(restore(saved, net()).getSnapshot(), saved);
  });

  it('B6: an unpaid class line on the same rate is not stale', () => {
    const saved = parked(net(), 'none');
    expectSame(restore(saved, net()).getSnapshot(), saved);
  });

  it('B7: an unpaid class line on a changed rate is stale', () => {
    const restored = restore(parked(net(), 'none'), net(200000)).getSnapshot();
    expect(restored.lineItems[0].taxLines[0].ratePpm).toBe(200000);
    expect(restored.couponPricesStale).toBe(true);
  });

  it('B8: an unpaid custom line with given rates and a class is not stale', () => {
    const saved = parked(net(), 'none', { custom: true, taxRates: [{ code: 'GIVEN', ratePpm: 190000 }] });
    expect(saved.lineItems[0].taxFromClass).toBeUndefined();
    expectSame(restore(saved, net()).getSnapshot(), saved);
  });

  it('B9: a part-paid class draft parked stale stays stale', () => {
    const saved = { ...parked(net(), 'part'), couponPricesStale: true as const };
    expect(restore(saved, net()).getSnapshot().couponPricesStale).toBe(true);
  });

  it('B10: a part-paid tax-exempt sale with a class line is not stale', () => {
    const saved = parked(net(), 'part', {}, true);
    expect(saved.taxExempt).toBe(true);
    const restored = restore(saved, net()).getSnapshot();
    expectSame(restored, saved);
    expectSame(restored.exemptedFrom!, saved.exemptedFrom!);
  });

  it('B11: a part-paid woo class line on the same rate is not stale', () => {
    const saved = parked(woo(), 'part');
    expectSame(restore(saved, woo()).getSnapshot(), saved);
  });

  it('B12: an unpaid woo class line on a changed rate is stale', () => {
    const restored = restore(parked(woo(), 'none'), woo('20.0000')).getSnapshot();
    expect(restored.lineItems[0].taxLines[0].ratePpm).toBe(200000);
    expect(restored.couponPricesStale).toBe(true);
  });

  it('B13: a quantity edit after a part-paid restore makes the carried amounts stale', () => {
    const builder = restore(parked(net(), 'part'), net());
    expect(builder.getSnapshot().couponPricesStale).toBeUndefined();
    builder.updateQuantity(builder.getSnapshot().lineItems[0].id, 2);
    expect(builder.getSnapshot().couponPricesStale).toBe(true);
  });

  // Another rounding strategy can move the total, so a class line parked under it is refused as before #3184.
  const compound: TaxContext = { ...woo(), getTaxRates: (taxClass) => taxClass === 'standard' ? [1, 2].map((id) => (
    { id, code: `rate-${id}`, label: `Rate ${id}`, rate: '10.0000', priority: id, compound: id === 2, shipping: true } satisfies WooRate)) : [] };

  it('B14: a part-paid class line parked under woo and resumed per order moves its total and is stale', () => {
    const saved = parked(compound, 'part');
    const restored = restore(saved, net(190000, { rounding: DEFAULT_TAX_ROUNDING })).getSnapshot();
    expect([saved.totalMinor, restored.totalMinor]).toEqual([1539, 1530]); // the parked rates no longer compound
    expect(restored.couponPricesStale).toBe(true);
  });

  it('B15: a part-paid class line parked per order and resumed per line items moves its total and is stale', () => {
    const saved = parked(net(190000, { rounding: DEFAULT_TAX_ROUNDING }), 'part', { unitPrice: { amount: 1003, currency } });
    const restored = restore(saved, net(190000, { rounding: { granularity: 'per_line_items', mode: 'half_away_from_zero' } })).getSnapshot();
    expect([saved.totalMinor, restored.totalMinor]).toEqual([1556, 1557]);
    expect(restored.couponPricesStale).toBe(true);
  });

  it('B16: a part-paid class line parked with no strategy and resumed under the default one is not stale', () => {
    const saved = parked(net(), 'part');
    expect(saved.taxRounding).toBeUndefined();
    expectSame(restore(saved, net(190000, { rounding: DEFAULT_TAX_ROUNDING })).getSnapshot(), saved);
  });

  it('B17: a part-paid class line resumed per order in the other rounding mode is stale', () => {
    const saved = parked(net(190000, { rounding: DEFAULT_TAX_ROUNDING }), 'part');
    const restored = restore(saved, net(190000, { rounding: { granularity: 'per_order', mode: 'half_up' } })).getSnapshot();
    expect(restored.couponPricesStale).toBe(true);
  });
});
