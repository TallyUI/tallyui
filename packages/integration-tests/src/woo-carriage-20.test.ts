// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toWooOrderPayload } from '@tallyui/connector-woocommerce';
import { toOrderCreateEnvelope, type PosOrder } from '@tallyui/pos';

const mugId = '019f8a10-0000-7000-8000-000000000002', teaId = '019f8a10-0000-7000-8000-000000000003';
const sale = {
  id: '019f8a10-0000-7000-8000-000000000001', commandId: '019f8a10-0000-7000-8000-000000000006', saleId: '1794966933999-1',
  createdAt: '2026-11-18T09:00:00.000Z', updatedAt: '2026-11-18T09:00:00.000Z', syncStatus: 'pending',
  currency: 'GBP', pricesIncludeTax: false, customer: null,
  lines: [
    { id: mugId, productId: '101', name: 'Mug', sku: 'MUG', quantity: 2, unitPriceMinor: 1000, discountMinor: 0,
      netMinor: 2000, netMicros: '2000000000', taxLines: [{ code: 'VAT', ratePpm: 200000, taxMicros: '400000000' }] },
    { id: teaId, productId: '102', name: 'Tea', sku: 'TEA', quantity: 1, unitPriceMinor: 500, discountMinor: 0,
      netMinor: 500, netMicros: '500000000', taxLines: [{ code: 'VAT', ratePpm: 200000, taxMicros: '100000000' }] },
  ],
  payments: [{ id: '019f8a10-0000-7000-8000-000000000005', method: 'cash', methodId: 'pos_cash', amountMinor: 3000, tenderedMinor: 3000 }],
  subtotalMinor: 2500, discountMinor: 0, taxMinor: 500, totalMinor: 3000,
  taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  display: { currency: 'GBP', exponent: 2, taxInclusive: false, subtotalMinor: 2500, discountMinor: 0, taxMinor: 500, totalMinor: 3000,
    lines: [{ lineId: mugId, amountMinor: 2000, discounts: [] }, { lineId: teaId, amountMinor: 500, discounts: [] }], orderDiscountMinor: 0 },
  taxByRate: [{ code: 'VAT', ratePpm: 200000, netMinor: 2500, amountMinor: 500, grossMinor: 3000 }],
} satisfies PosOrder;

const note: PosOrder = { ...sale, note: 'Leave at the counter' };
const taxAddress: PosOrder = { ...sale, taxAddress: 'billing', customer: {
  billing: { firstName: 'Ann', address1: '1 State St', city: 'Albany', state: 'NY', postcode: '12207', country: 'US' },
} };
const coupon: PosOrder = { ...sale,
  coupons: [{ code: 'TEN', couponId: '303', discountMinor: 250, discountTaxMinor: 50 }],
  lines: [
    { ...sale.lines[0], netMinor: 1800, netMicros: '1800000000', taxLines: [{ code: 'VAT', ratePpm: 200000, taxMicros: '360000000' }] },
    { ...sale.lines[1], netMinor: 450, netMicros: '450000000', taxLines: [{ code: 'VAT', ratePpm: 200000, taxMicros: '90000000' }] },
  ],
  subtotalMinor: 2250, taxMinor: 450, totalMinor: 2700, payments: [{ ...sale.payments[0], amountMinor: 2700, tenderedMinor: 2700 }],
  display: { ...sale.display, discountMinor: 250, taxMinor: 450, totalMinor: 2700, coupons: [{ code: 'TEN', amountMinor: 250 }] },
  taxByRate: [{ code: 'VAT', ratePpm: 200000, netMinor: 2250, amountMinor: 450, grossMinor: 2700 }],
};

const envelope = (order: PosOrder, cap: number) => toOrderCreateEnvelope(order, 'device-golden', 1, { maxVersion: cap });
const outcome = (make: () => unknown) => {
  try { return JSON.stringify(make()); } catch (error) { return `throws ${String(error)}`; }
};
const outcomes: Record<string, string> = {};
for (const [name, order] of Object.entries({ note, taxAddress, coupon })) {
  for (const cap of [6, 8, 9]) {
    outcomes[`woo20:${name}:${cap}`] = outcome(() => toWooOrderPayload(envelope(order, cap), undefined, { paymentsList: true, ledger: true }));
  }
}

describe('stock WooCommerce POS 2.0 ledger carriage', () => {
  it('matches the nine mapped outcomes', () => {
    const golden = JSON.parse(readFileSync(new URL('./__fixtures__/woo-carriage-20/woocommerce.json', import.meta.url), 'utf8'));
    expect(outcomes).toStrictEqual(golden);
  });

  it('adds no bytes for a Woo coupon at cap 9', () => {
    expect(envelope(coupon, 9).version).toBeLessThanOrEqual(8);
    expect(outcomes['woo20:coupon:9']).toBe(outcomes['woo20:coupon:8']);
    expect(JSON.parse(outcomes['woo20:coupon:9']).payload.coupon_lines).toEqual([{ code: 'TEN' }]);
  });

  it('sends the sale note at cap 9 but omits it at 6', () => {
    expect(JSON.parse(outcomes['woo20:note:9']).payload.customer_note).toBe('Leave at the counter');
    expect(JSON.parse(outcomes['woo20:note:6']).payload).not.toHaveProperty('customer_note');
  });

  it('sends the billing tax address at cap 9 and refuses the sale at 6', () => {
    const { meta_data, billing } = JSON.parse(outcomes['woo20:taxAddress:9']).payload;
    expect(meta_data).toContainEqual({ key: '_woocommerce_pos_tax_based_on', value: 'billing' });
    expect(billing.state).toBe('NY');
    expect(outcomes['woo20:taxAddress:6']).toBe('throws UnsupportedOrderVersionError: This sale needs order.create version 8; the server supports up to 6.');
  });
});
