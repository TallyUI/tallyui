// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toWooOrderPayload } from '@tallyui/connector-woocommerce';
import { payloadShapeErrors } from '@tallyui/core/server';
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
const addresses: PosOrder = { ...sale, customer: {
  email: 'ann@example.com', billing: taxAddress.customer!.billing,
  shipping: { ...taxAddress.customer!.billing, address1: '2 Pine St' },
} };
const extras: PosOrder = { ...sale,
  lines: [{ ...sale.lines[0], catalogueSku: 'MUG', sku: 'MUG-RED' }, sale.lines[1]],
  customer: { email: 'ann@example.com', taxIds: [{ type: 'eu_vat', value: 'DE123456789', country: 'DE' }, { type: 'xx_new', value: 'X1' }] },
  meta: [{ key: 'gift', value: 'yes' }, { key: 'is_vat_exempt', value: 'no' }],
};
// An exempt sale as finalizeOrder stores it: no tax anywhere, and a staff-only reason restored with it (pos_orders v25).
const exemptReason: PosOrder = { ...extras, taxExempt: true, taxExemptReason: { text: 'Diplomatic mission', certificateId: 'CERT-9' },
  lines: extras.lines.map((line) => ({ ...line, taxLines: [] })), taxMinor: 0, totalMinor: 2500,
  payments: [{ ...sale.payments[0], amountMinor: 2500, tenderedMinor: 2500 }],
  display: { ...sale.display, taxMinor: 0, totalMinor: 2500 }, taxByRate: [{ ratePpm: 0, netMinor: 2500, amountMinor: 0, grossMinor: 2500 }],
};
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
// ADR-099: the tea line as a custom line that is both virtual and downloadable.
const facts: PosOrder = { ...sale, lines: [sale.lines[0], { ...sale.lines[1], productId: 'custom:gift', name: 'Gift card', sku: '',
  custom: { name: 'Gift card', taxStatus: 'taxable', virtual: true, downloadable: true } }] };
// Two legs in mixed tenders, used by g11 only (no golden keys of its own).
const twoLeg: PosOrder = { ...sale, payments: [{ id: '019f8a10-0000-7000-8000-000000000007', method: 'external', methodId: 'pos_card', amountMinor: 1000 },
  { ...sale.payments[0], amountMinor: 2000, tenderedMinor: 2000 }] };

const envelope = (order: PosOrder, cap: number, customLineFacts = cap >= 14 ? { virtual: true, downloadable: true } as const : undefined) =>
  toOrderCreateEnvelope(order, 'device-golden', 1, { maxVersion: cap, customLineFacts });
const woo = (sent: ReturnType<typeof envelope>) => toWooOrderPayload(sent, undefined, { paymentsList: true, ledger: true });
const outcome = (make: () => unknown) => {
  try { return JSON.stringify(make()); } catch (error) { return `throws ${String(error)}`; }
};
const outcomes: Record<string, string> = {};
for (const [name, order] of Object.entries({ note, taxAddress, coupon, addresses, extras, facts })) {
  for (const cap of name === 'addresses' ? [10, 11, 12, 13] : name === 'extras' ? [11, 12, 13] : name === 'facts' ? [13, 14] : [6, 8, 9, 11, 12, 13]) {
    outcomes[`woo20:${name}:${cap}`] = outcome(() => woo(envelope(order, cap)));
  }
}

describe('stock WooCommerce POS 2.0 ledger carriage', () => {
  it('matches the twenty-seven mapped outcomes', () => {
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

  it('g1: sends both informational addresses and the email without tax meta at cap 11', () => {
    const { billing, shipping, meta_data } = JSON.parse(outcomes['woo20:addresses:11']).payload;
    expect(billing).toMatchObject({ email: 'ann@example.com', state: 'NY', address_1: '1 State St' });
    expect(shipping).toMatchObject({ state: 'NY', address_1: '2 Pine St' });
    expect(meta_data).not.toContainEqual(expect.objectContaining({ key: '_woocommerce_pos_tax_based_on' }));
  });

  it('g2: sends only the billing email at cap 10', () => {
    const { payload } = JSON.parse(outcomes['woo20:addresses:10']);
    expect(payload).not.toHaveProperty('shipping');
    expect(payload.billing).toStrictEqual({ email: 'ann@example.com' });
  });

  it('g3: maps the taxed sale identically at caps 9 and 11', () => {
    expect(outcomes['woo20:taxAddress:11']).toBe(outcomes['woo20:taxAddress:9']);
  });

  it('g4: uses version 11 for informational addresses only when the cap allows it', () => {
    expect(envelope(addresses, 11).version).toBe(11);
    expect(envelope(addresses, 10).version).toBeLessThanOrEqual(10);
  });

  it('g5: sends tax ids, order meta without is_vat_exempt and the edited SKU at cap 12', () => {
    const { tax_ids, meta_data, line_items } = JSON.parse(outcomes['woo20:extras:12']).payload;
    expect(tax_ids).toStrictEqual([{ type: 'eu_vat', value: 'DE123456789', country: 'DE' }, { type: 'other', value: 'X1', label: 'xx_new' }]);
    expect(meta_data).toContainEqual({ key: 'gift', value: 'yes' });
    expect(meta_data).not.toContainEqual(expect.objectContaining({ key: 'is_vat_exempt' }));
    expect(line_items[0].meta_data).toStrictEqual([{ key: '_sku', value: 'MUG-RED' }]);
    expect(line_items[0]).not.toHaveProperty('sku');
  });

  it('g6: sends no tax ids, order meta or SKU at cap 11', () => {
    const { payload } = JSON.parse(outcomes['woo20:extras:11']);
    expect(payload).not.toHaveProperty('tax_ids');
    expect(payload.meta_data).not.toContainEqual(expect.objectContaining({ key: 'gift' }));
    expect(payload.line_items[0]).not.toHaveProperty('meta_data');
  });

  it('g7: maps the note, tax address, coupon and address sales identically at caps 11 and 12', () => {
    for (const name of ['note', 'taxAddress', 'coupon', 'addresses']) expect(outcomes[`woo20:${name}:12`]).toBe(outcomes[`woo20:${name}:11`]);
  });

  it('g8: uses version 12 for the extras only when the cap allows it', () => {
    expect(envelope(extras, 12).version).toBe(12);
    expect(envelope(extras, 11).version).toBeLessThanOrEqual(11);
  });

  // Desk ruling, 3 Dec 2026: Woo declares no taxExemptReason, so cap 13 adds no bytes.
  it('g9: maps every sale identically at caps 12 and 13', () => {
    for (const name of ['note', 'taxAddress', 'coupon', 'addresses', 'extras']) expect(outcomes[`woo20:${name}:13`]).toBe(outcomes[`woo20:${name}:12`]);
  });

  // Backstop for a reason restored from a draft: the till's own path refuses to store one on Woo (use-sale-tax-exempt w13).
  it('g10: sends no tax-exempt reason to Woo for an exempt sale that stores one, at cap 13', () => {
    const sent = envelope(exemptReason, 13);
    expect(sent.payload.taxExemptReason).toStrictEqual({ text: 'Diplomatic mission', certificateId: 'CERT-9' });
    expect(payloadShapeErrors(sent.payload)).toStrictEqual([]);
    const woo = JSON.stringify(toWooOrderPayload(sent, undefined, { paymentsList: true, ledger: true }));
    expect(JSON.parse(woo).payload.meta_data).toContainEqual({ key: 'is_vat_exempt', value: 'yes' });
    expect(woo).not.toMatch(/Diplomatic mission|CERT-9|taxExemptReason/);
  });

  // ADR-099 d7: the facts are informational, so no sale without them changes, split and mixed tenders included.
  it('g11: maps every sale without facts identically at caps 13 and 14', () => {
    for (const order of [note, taxAddress, coupon, addresses, extras, twoLeg]) {
      expect(outcome(() => woo(envelope(order, 14)))).toBe(outcome(() => woo(envelope(order, 13))));
    }
    expect(JSON.parse(outcome(() => woo(envelope(twoLeg, 14)))).money).toHaveLength(2);
  });

  it('g12: sends both facts at cap 14 inside the custom line\'s _woocommerce_pos_data only, and neither at 13', () => {
    expect(envelope(facts, 14).version).toBe(14);
    const { line_items } = JSON.parse(outcomes['woo20:facts:14']).payload;
    expect(line_items[1]).not.toHaveProperty('virtual');
    expect(line_items[1]).not.toHaveProperty('downloadable');
    expect(line_items[1].meta_data).toHaveLength(1);
    expect(JSON.parse(line_items[1].meta_data[0].value)).toStrictEqual({ price: '5.00', regular_price: '5.00', tax_status: 'taxable', virtual: true, downloadable: true });
    expect(outcomes['woo20:facts:14'].match(/virtual/g)).toHaveLength(1);
    expect(outcomes['woo20:facts:14'].match(/downloadable/g)).toHaveLength(1);
    expect(outcomes['woo20:facts:13']).not.toMatch(/virtual|downloadable/);
  });

  it('g13: builds version 13 and its bytes for the facts sale at cap 14 without customLineFacts', () => {
    const sent = toOrderCreateEnvelope(facts, 'device-golden', 1, { maxVersion: 14 });
    expect(sent.version).toBeLessThanOrEqual(13);
    expect(outcome(() => woo(sent))).toBe(outcomes['woo20:facts:13']);
  });
});
