import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { payloadShapeErrors } from '@tallyui/core/server';
import { toWooOrderPayload } from '../index';

const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
type Payload = OrderCreateEnvelope['payload'];
// A version-12 sale built by hand: one catalogue line, cash and external (card) payments (so `_woocommerce_pos_payments` is written), no tax.
function order(extra: Partial<Payload> = {}): OrderCreateEnvelope {
  return { id: uuid(1), type: 'order.create', version: 12, createdAt: '2026-12-03T10:00:00.000Z', deviceId: uuid(2), attempt: 1,
    payload: { clientOrderId: uuid(3), createdAt: '2026-12-03T10:00:00.000Z', currency: 'EUR', pricesIncludeTax: false,
      subtotalMinor: 300, taxMinor: 0, totalMinor: 300,
      payments: [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 100, tenderedMinor: 100 },
        { clientPaymentId: uuid(6), method: 'external', amountMinor: 200 }],
      lines: [{ clientLineId: uuid(4), variantId: '80', quantity: 1, unitPriceMinor: 300 }], ...extra } };
}
// Two payments need the payments-list option; without it the mapper refuses the sale.
const map = (envelope: OrderCreateEnvelope) => toWooOrderPayload(envelope, undefined, { paymentsList: true });
type WooPayload = { meta_data: Array<{ key: string; value: string }> } & Record<string, unknown>;
const payload = (envelope: OrderCreateEnvelope): WooPayload => {
  const result = map(envelope);
  if ('error' in result) throw new Error(result.error.message);
  return result.payload as WooPayload;
};
const KEYS = ['_order_total', '_woocommerce_pos_uuid', '_woocommerce_pos_data', '_wcpos_payments', '_billing_vat_number',
  ' _order_total', '\t_woocommerce_pos_uuid'];
const gift = { key: 'gift', value: 'yes' };

describe('toWooOrderPayload order.create 12 meta keys starting with _', () => {
  it.each(KEYS)('u1: drops the custom field %s and keeps the till uuid and other fields', (key) => {
    const { meta_data } = payload(order({ meta: [{ key, value: 'X' }, gift] }));
    expect(meta_data.filter(({ value }) => value === 'X')).toStrictEqual([]);
    expect(meta_data).toContainEqual(gift);
    expect(meta_data).toContainEqual({ key: '_woocommerce_pos_uuid', value: uuid(3) });
  });

  it.each(KEYS)('u2: a %s custom field changes nothing in the Woo payload', (key) => {
    const withKey = order({ meta: [{ key, value: 'X' }, gift] });
    const without = order({ meta: [gift] });
    expect(map(withKey)).toStrictEqual(map(without));
  });

  it('u3: the core shape check refuses a meta key starting with _', () => {
    const errors = payloadShapeErrors({ ...order().payload, meta: [{ key: '_order_total', value: 'X' }] });
    expect(errors).toContain('meta[0].key: expected a key not starting with _');
  });

  it.each([' is_vat_exempt', 'is_vat_exempt ', 'IS_VAT_EXEMPT'])('u4: a %s custom field changes nothing in the Woo payload', (key) => {
    const withKey = order({ meta: [{ key, value: 'yes' }, gift] });
    const without = order({ meta: [gift] });
    expect(map(withKey)).toStrictEqual(map(without));
  });
});
