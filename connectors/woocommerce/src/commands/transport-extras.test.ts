import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { toWooOrderPayload } from '../index';

const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
type Payload = OrderCreateEnvelope['payload'];
// A version-12 sale built by hand: one catalogue line, one cash payment, no tax.
function order(extra: Partial<Payload> = {}, line: Partial<Payload['lines'][number]> = {}): OrderCreateEnvelope {
  return { id: uuid(1), type: 'order.create', version: 12, createdAt: '2026-12-03T10:00:00.000Z', deviceId: uuid(2), attempt: 1,
    payload: { clientOrderId: uuid(3), createdAt: '2026-12-03T10:00:00.000Z', currency: 'EUR', pricesIncludeTax: false,
      subtotalMinor: 300, taxMinor: 0, totalMinor: 300,
      payments: [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 300, tenderedMinor: 300 }],
      lines: [{ clientLineId: uuid(4), variantId: '80', quantity: 1, unitPriceMinor: 300, ...line }], ...extra } };
}
const payload = (envelope: OrderCreateEnvelope) => {
  const result = toWooOrderPayload(envelope);
  if ('error' in result) throw new Error(result.error.message);
  return result.payload as { tax_ids?: unknown; meta_data: Array<{ key: string; value: string }>; line_items: Array<Record<string, unknown>> };
};
const meta = [{ key: 'gift', value: 'yes' }, { key: 'Is_Vat_Exempt', value: 'no' }];
const vatExempt = (entries: Array<{ key: string }>) => entries.filter(({ key }) => key.toLowerCase() === 'is_vat_exempt');

describe('toWooOrderPayload order.create 12 extras', () => {
  it('x1: sends known tax ids as they are, without a label', () => {
    const { tax_ids } = payload(order({ customer: { taxIds: [{ type: 'eu_vat', value: 'DE123456789', country: 'DE' }, { type: 'us_ein', value: '12-3456789' }] } }));
    expect(tax_ids).toStrictEqual([{ type: 'eu_vat', value: 'DE123456789', country: 'DE' }, { type: 'us_ein', value: '12-3456789' }]);
  });

  it('W1: sends no tax_ids without a list, an empty list as [], and a list as it is (#3317)', () => {
    expect(payload(order({ customer: { customerId: '3' } }))).not.toHaveProperty('tax_ids');
    expect(payload(order({ customer: { customerId: '3', taxIds: [] } })).tax_ids).toStrictEqual([]);
    expect(payload(order({ customer: { customerId: '3', taxIds: [{ type: 'eu_vat', value: 'DE1' }] } })).tax_ids).toStrictEqual([{ type: 'eu_vat', value: 'DE1' }]);
  });

  it('x2: sends a type stock 2.0.7 does not know as other, labelled with that type, keeping its country', () => {
    const { tax_ids } = payload(order({ customer: { taxIds: [{ type: 'xx_new', value: 'X1', country: 'FR' }] } }));
    expect(tax_ids).toStrictEqual([{ type: 'other', value: 'X1', country: 'FR', label: 'xx_new' }]);
  });

  // WCPOS 2.0.7 `Tax_Id_Types::all_types()`; a type outside it fails the whole push with 400.
  it.each(['eu_vat', 'gb_vat', 'au_abn', 'br_cpf', 'br_cnpj', 'in_gst', 'it_cf', 'it_piva', 'es_nif', 'ar_cuit', 'sa_vat',
    'ca_gst_hst', 'us_ein', 'de_ust_id', 'de_steuernummer', 'de_hrb', 'nl_kvk', 'fr_siret', 'fr_siren', 'gb_company', 'ch_uid',
    'other',
  ])('x8: sends the stock 2.0.7 type %s as it is, without a label', (type) => {
    const { tax_ids } = payload(order({ customer: { taxIds: [{ type, value: 'V1' }] } }));
    expect(tax_ids).toStrictEqual([{ type, value: 'V1' }]);
  });

  it.each([
    'no_vat', 'ch_vat', 'jp_cn', 'EU_VAT', 'eu-vat',
  ])('x8: sends %s, outside the stock 2.0.7 types, as other labelled with it', (t) => {
    const { tax_ids } = payload(order({ customer: { taxIds: [{ type: t, value: 'V1' }] } }));
    expect(tax_ids).toStrictEqual([{ type: 'other', value: 'V1', label: t }]);
  });

  it('x3: sends order meta but drops an is_vat_exempt key in any case', () => {
    const { meta_data } = payload(order({ meta }));
    expect(meta_data).toContainEqual({ key: 'gift', value: 'yes' });
    expect(vatExempt(meta_data)).toStrictEqual([]);
  });

  it("x4: keeps the till's own is_vat_exempt as the only one when the sale is tax exempt", () => {
    const { meta_data } = payload(order({ meta, taxExempt: true }));
    expect(vatExempt(meta_data)).toStrictEqual([{ key: 'is_vat_exempt', value: 'yes' }]);
  });

  it("x5: sends an edited catalogue SKU as the line's _sku meta, never a top-level sku", () => {
    const [line] = payload(order({}, { sku: 'MUG-RED' })).line_items;
    expect(line.meta_data).toStrictEqual([{ key: '_sku', value: 'MUG-RED' }]);
    expect(line).not.toHaveProperty('sku');
  });

  it('x6: sends no line meta for a catalogue line without an edited SKU', () => {
    const [line] = payload(order()).line_items;
    expect(line).not.toHaveProperty('meta_data');
  });

  it('x7: sends no tax_ids and only the uuid meta without tax ids or meta', () => {
    const result = payload(order());
    expect(result).not.toHaveProperty('tax_ids');
    expect(result.meta_data).toStrictEqual([{ key: '_woocommerce_pos_uuid', value: uuid(3) }]);
  });

  // Desk ruling, 3 Dec 2026: Woo carries no exemption reason, so a version-13 envelope's bytes are version 12's.
  it("x9: sends no tax-exempt reason at version 13; the payload is version 12's", () => {
    const v13 = { ...order({ taxExempt: true, taxExemptReason: { text: 'Diplomatic mission', certificateId: 'CERT-9' } }), version: 13 as const };
    const result = toWooOrderPayload(v13);
    expect(result).toHaveProperty('payload');
    expect(JSON.stringify(result)).not.toMatch(/Diplomatic mission|CERT-9|taxExemptReason/);
    expect(result).toStrictEqual(toWooOrderPayload(order({ taxExempt: true })));
  });
});
