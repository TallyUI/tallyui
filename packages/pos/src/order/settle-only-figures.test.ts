import { describe, expect, it } from 'vitest';
import type { TaxContext } from '../tax/types';
import { couponPricingBasis, createOrderBuilder } from './order-builder';
import { draftKeeps, paidDraftMoved, restoreOrderDraft, restoreSettleOnly } from './order-drafts';
import type { Order } from './types';

/** The till's tax settings a sale is parked under, and the ones it is opened under. */
const plain = (rounding?: TaxContext['rounding']) => (pricesIncludeTax: boolean, bump: number): TaxContext => ({ pricesIncludeTax, ...(rounding ? { rounding } : {}),
  getTaxRatePpm: (taxClass) => (taxClass === 'reduced' ? 70_000 : 190_000) + bump, getTaxRateCode: (taxClass) => (taxClass === 'reduced' ? 'R' : 'S') });
const settings: Record<string, (pricesIncludeTax: boolean, bump: number) => TaxContext> = { none: plain(), custom: plain({ granularity: 'custom' } as TaxContext['rounding']) };
for (const granularity of ['per_order', 'per_line_items', 'per_rate_group_items'] as const) for (const mode of ['half_up', 'half_away_from_zero'] as const) {
  settings[`${granularity}/${mode}`] = plain({ granularity, mode } as TaxContext['rounding']);
}
for (const roundAtSubtotal of [false, true]) settings[`woo/${roundAtSubtotal}`] = (pricesIncludeTax, bump) => ({ ...plain({ granularity: 'woocommerce', roundAtSubtotal })(pricesIncludeTax, bump),
  getTaxRates: (taxClass?: string) => [{ id: taxClass === 'reduced' ? 2 : 1, code: 'x', label: 'x', rate: String((taxClass === 'reduced' ? 7 : 19) + bump / 10000), priority: 1, compound: false, shipping: true }] });

const figures = ({ totalMinor, taxMinor, subtotalMinor, discountMinor, pricesIncludeTax, taxRounding, display, coupons, discounts, lineItems, fees, shipping }: Order) => JSON.parse(JSON.stringify(
  { totalMinor, taxMinor, subtotalMinor, discountMinor, pricesIncludeTax, taxRounding, display, coupons, discounts, lineItems, fees, shipping }));

let seed = 5;
const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
/** One random sale with a pending card for a part of it, as it is read back from its draft; undefined for a sale too small to part pay. */
function parked(from: TaxContext): Order | undefined {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: from });
  for (let k = 0, lines = 1 + rnd(5); k < lines; k++) {
    const id = builder.addLine({ productId: `p${k}`, variantId: `v${k}`, name: 'x', quantity: 1 + rnd(5), unitPrice: { amount: 1 + rnd(3000), currency: 'EUR' }, taxClass: rnd(2) ? 'reduced' : 'standard' });
    if (rnd(5) === 0) builder.applyLineDiscount(id, { type: 'percentage', value: 1 + rnd(40) });
  }
  if (rnd(4) === 0) builder.addFee({ name: 'f', amountMinor: 1 + rnd(900) });
  if (rnd(4) === 0) builder.addShipping({ name: 's', amountMinor: 1 + rnd(900) });
  if (rnd(4) === 0) builder.applyOrderDiscount({ type: 'percentage', value: 1 + rnd(40) });
  const coupon = ['no', 'no', 'kept', 'carried'][rnd(4)], now = builder.getSnapshot();
  if (coupon !== 'no') builder.setCoupons(['save'], { kind: 'store-priced', ...(coupon === 'carried' ? { carried: true as const } : {}), basis: couponPricingBasis(now),
    priced: new Map([['save', { couponId: 'c1', lines: now.lineItems.map((line) => ({ lineId: line.id, amountMinor: Math.max(0, Math.min(line.netMinor - 1, rnd(200))) })) }]]) });
  if (!from.pricesIncludeTax && rnd(3) === 0) builder.setTaxExempt(true);
  const { totalMinor } = builder.getSnapshot();
  if (totalMinor < 2) return undefined;
  builder.addPayment({ method: 'external', methodId: 'card', status: 'pending', amountMinor: 1 + rnd(totalMinor - 1) });
  return JSON.parse(JSON.stringify({ ...builder.getSnapshot(), cashRoundingParts: builder.getCashRoundingParts() }));
}
const pick = () => settings[Object.keys(settings)[rnd(Object.keys(settings).length)]];

describe('the figures of a sale opened settle only', () => {
  it('stand at the parked ones, with its payment pending and once that is voided', () => {
    let checked = 0, moved = 0;
    for (let i = 0; i < 420; i++) {
      const saved = parked(pick()(!!rnd(2), 0)), today = pick()(!!rnd(2), rnd(3) ? 0 : 20_000);
      if (!saved) continue;
      const { rounding: _today, ...rest } = today, own: TaxContext = { ...rest, pricesIncludeTax: saved.pricesIncludeTax, ...(saved.taxRounding ? { rounding: saved.taxRounding } : {}),
        ...(saved.taxRounding?.granularity === 'woocommerce' && !rest.getTaxRates ? { getTaxRates: () => [] } : {}) };
      for (const builder of [restoreOrderDraft(saved, { currency: 'EUR', taxContext: own, ...draftKeeps(saved), holdFigures: true }), restoreSettleOnly(saved, 'EUR', today)!]) {
        expect(figures(builder.getSnapshot()), `sale ${i}, payment pending`).toEqual(figures(saved));
        builder.setPaymentStatus(saved.payments[0].id, 'voided');
        expect(figures(builder.getSnapshot()), `sale ${i}, payment voided`).toEqual(figures(saved));
      }
      checked++;
      const plainly = restoreOrderDraft(saved, { currency: 'EUR', taxContext: own, ...draftKeeps(saved) });
      plainly.setPaymentStatus(saved.payments[0].id, 'voided');
      if (JSON.stringify(figures(plainly.getSnapshot())) !== JSON.stringify(figures(saved))) moved++;
    }
    expect(checked).toBeGreaterThan(390);
    expect(moved).toBeGreaterThan(20); // without holdFigures the sample does move, so it can tell
  });

  it('are refused when the parked total or tax cannot be reached', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: plain()(false, 0) });
    builder.addLine({ productId: 'p', name: 'x', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addPayment({ method: 'external', status: 'pending', amountMinor: 1190 });
    const saved = builder.getSnapshot(), today = plain()(false, 20_000);
    expect(restoreSettleOnly(saved, 'EUR', today)?.getSnapshot()).toMatchObject({ totalMinor: 1190, taxMinor: 190 });
    for (const wrong of [{ ...saved, totalMinor: 1200 }, { ...saved, taxMinor: 200 }]) {
      expect(paidDraftMoved(wrong, saved)).toBe(true);
      expect(restoreSettleOnly(wrong, 'EUR', today)).toBeNull();
    }
    expect(restoreSettleOnly({ ...saved, lineItems: null } as unknown as Order, 'EUR', today)).toBeNull();
  });
});
