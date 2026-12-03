import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { toWooOrderPayload } from '../index';

const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
type Payload = OrderCreateEnvelope['payload'];
type Custom = NonNullable<Payload['lines'][number]['custom']>;
// A sale built by hand: one custom line (with the given facts), an optional catalogue line, one cash payment, no tax.
function order(version: 13 | 14, facts: Pick<Custom, 'virtual' | 'downloadable'> = {}, catalogue = false): OrderCreateEnvelope {
  const lines: Payload['lines'] = [{ clientLineId: uuid(4), quantity: 1, unitPriceMinor: 500,
    custom: { name: 'Gift card', taxStatus: 'taxable', ...facts } }];
  if (catalogue) lines.push({ clientLineId: uuid(6), variantId: '80', quantity: 1, unitPriceMinor: 300 });
  const totalMinor = catalogue ? 800 : 500;
  return { id: uuid(1), type: 'order.create', version, createdAt: '2026-12-03T10:00:00.000Z', deviceId: uuid(2), attempt: 1,
    payload: { clientOrderId: uuid(3), createdAt: '2026-12-03T10:00:00.000Z', currency: 'EUR', pricesIncludeTax: false,
      subtotalMinor: totalMinor, taxMinor: 0, totalMinor,
      payments: [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: totalMinor, tenderedMinor: totalMinor }], lines } };
}
const payload = (envelope: OrderCreateEnvelope) => {
  const result = toWooOrderPayload(envelope);
  if ('error' in result) throw new Error(result.error.message);
  return result.payload as { line_items: Array<Record<string, unknown> & { meta_data?: Array<{ key: string; value: string }> }> };
};
const both = { virtual: true, downloadable: true } as const;

// The custom line's item as WCPOS stock 2.0.7 takes it, before ADR-099.
const CUSTOM_LINE_KEYS = ['product_id', 'name', 'quantity', 'subtotal', 'total', 'tax_class', 'meta_data'];
// The bytes of this sale at version 13, as the transport mapped it before ADR-099 d7.
const V13_GOLDEN = '{"status":"completed","set_paid":true,"currency":"EUR","payment_method":"pos_cash","payment_method_title":"Cash",'
  + '"line_items":[{"product_id":0,"name":"Gift card","quantity":1,"subtotal":"5.00","total":"5.00","tax_class":"",'
  + '"meta_data":[{"key":"_woocommerce_pos_data","value":"{\\"price\\":\\"5.00\\",\\"regular_price\\":\\"5.00\\",\\"tax_status\\":\\"taxable\\"}"}]}],'
  + '"meta_data":[{"key":"_woocommerce_pos_uuid","value":"019965af-0000-7000-8000-000000000003"}]}';

describe('toWooOrderPayload order.create 14 custom-line facts (ADR-099 d7)', () => {
  it('W1: writes virtual and downloadable inside the custom line\'s _woocommerce_pos_data, after its three keys', () => {
    const [line] = payload(order(14, both)).line_items;
    const value = line.meta_data![0].value;
    expect(value).toBe('{"price":"5.00","regular_price":"5.00","tax_status":"taxable","virtual":true,"downloadable":true}');
    expect(JSON.parse(value)).toStrictEqual({ price: '5.00', regular_price: '5.00', tax_status: 'taxable', virtual: true, downloadable: true });
  });

  it('W2: keeps the custom line item\'s keys and its single meta entry; no fact at the top level', () => {
    const [line] = payload(order(14, both)).line_items;
    expect(Object.keys(line)).toStrictEqual(CUSTOM_LINE_KEYS);
    expect(line).not.toHaveProperty('virtual');
    expect(line).not.toHaveProperty('downloadable');
    expect(line.meta_data).toHaveLength(1);
    expect(line.meta_data![0].key).toBe('_woocommerce_pos_data');
  });

  it('W3: the payload carries "virtual" exactly once, inside the escaped pos-data string', () => {
    const json = JSON.stringify(payload(order(14, both)));
    expect(json.split('"virtual"')).toHaveLength(1);
    expect(json.split('\\"virtual\\"')).toHaveLength(2);
    expect(json.split('virtual')).toHaveLength(2);
    expect(json.split('downloadable')).toHaveLength(2);
  });

  it('W4: a version-13 envelope with no facts maps to the bytes it mapped to before', () => {
    expect(JSON.stringify(payload(order(13)))).toBe(V13_GOLDEN);
  });

  it('W5: a catalogue line beside the custom line carries no fact', () => {
    const json = JSON.stringify(payload(order(14, both, true)));
    const [, catalogue] = payload(order(14, both, true)).line_items;
    expect(catalogue).toStrictEqual({ product_id: 80, quantity: 1, subtotal: '3.00', total: '3.00' });
    expect(json.split('virtual')).toHaveLength(2);
    expect(json.split('downloadable')).toHaveLength(2);
  });
});
