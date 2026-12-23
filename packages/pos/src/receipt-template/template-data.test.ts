import { formatMoney } from '@tallyui/core';
import { expect, it, vi } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { buildReceiptData } from '../receipt/build-receipt-data';
import type { ReceiptData } from '../receipt/types';
import { receiptTemplateData } from './template-data';

it('R7 replaces the tax rows with one formatted Tax exempt row', () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
  builder.addLine({ name: 'Item', productId: 'p', unitPrice: { amount: 1000, currency: 'EUR' } }); // 1 × €10
  builder.setTaxExempt(true);
  const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
  const data = receiptTemplateData(receipt);
  expect(data.taxes).toEqual([{ label: 'Tax exempt', amount: formatMoney({ amount: 0, currency: receipt.currency }) }]); // 1000 × 0%
});

it('G4 keeps the charged tax rows even when receipt totals say exempt', () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
  builder.addLine({ name: 'Item', productId: 'p', unitPrice: { amount: 1000, currency: 'EUR' } }); // 1 × €10, 1000 × 19% = 190 tax
  const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
  const { taxes } = receiptTemplateData({ ...receipt, totals: { ...receipt.totals, taxExempt: true as const } });
  expect(receipt.totals.taxLines.length).toBeGreaterThan(0);
  expect(taxes).toHaveLength(receipt.totals.taxLines.length);
  expect(taxes.map((tax) => tax.label)).not.toContain('Tax exempt');
});

function sale() {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
  builder.addLine({ name: 'Item', productId: 'p', unitPrice: { amount: 1000, currency: 'EUR' } });
  return buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
}
const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });

it('omits empty refund parts and formats owed methods before unconfirmed money', () => {
  expect(receiptTemplateData(sale())).not.toHaveProperty('refundParts');
  const refundsOwed = [{ method: 'card', amountMinor: 400, methodTitle: 'Card' }];
  const card = { label: 'Refund owed to Card', amount: eur(400) };
  expect(receiptTemplateData({ ...sale(), refundsOwed }).refundParts).toStrictEqual([card]);
  expect(receiptTemplateData({ ...sale(), refundsOwed, refundsUnconfirmedMinor: 600 }).refundParts)
    .toStrictEqual([card, { label: 'Refund not confirmed', amount: eur(600) }]);
  expect(receiptTemplateData({ ...sale(), refundsOwed: [{ method: 'gift', amountMinor: 200 }] }).refundParts)
    .toStrictEqual([{ label: 'Refund owed to this payment method', amount: eur(200) }]);
});

const withPayments = (payments: ReceiptData['payments']) => ({ ...sale(), payments });
const withTax = (totals: Partial<ReceiptData['totals']>) => { const receipt = sale(); return { ...receipt, totals: { ...receipt.totals, ...totals } }; };
const rate = (label: string, amountMinor: number) => ({ label, ratePpm: 100000, amountMinor });

it('K6: each template line carries its SKU or an empty string', () => {
  const receipt = sale();
  expect(receiptTemplateData(receipt).lines[0]!.sku).toBe('');
  const item = { ...receipt.lineItems[0]!, sku: 'ESP' };
  expect(receiptTemplateData({ ...receipt, lineItems: [item] }).lines[0]!.sku).toBe('ESP');
});

it('formats the date with the requested locale, the device fallback or a custom formatter', () => {
  const receipt = sale();
  const date = new Date(receipt.header.date);
  const styles = { dateStyle: 'medium', timeStyle: 'short' } as const;
  const french = receiptTemplateData(receipt, { locale: 'fr_FR' }).order.date;
  expect(french).toBe(new Intl.DateTimeFormat('fr-FR', styles).format(date));
  expect(french).not.toBe(new Intl.DateTimeFormat('en-US', styles).format(date));
  expect(receiptTemplateData(receipt, { locale: 'not a locale!!' }).order.date)
    .toBe(new Intl.DateTimeFormat(undefined, styles).format(date));
  expect(receiptTemplateData(receipt, { locale: 'fr_FR', formatDate: (iso) => iso }).order.date).toBe(receipt.header.date);
});

it('Cod title T1 labels the payment exactly as printed', () => {
  const data = receiptTemplateData(withPayments([{ method: 'Cash on delivery', amountMinor: 1000 }]));
  expect(data.payments.map((p) => p.method)).toStrictEqual(['Cash on delivery']);
});

it('TD-G2a: cash and external legs are Cash and Card terminal, even with a methodTitle', () => {
  const data = receiptTemplateData(withPayments([
    { method: 'cash', amountMinor: 1, methodTitle: 'Notes' }, { method: 'external', amountMinor: 1, methodTitle: 'Reader' },
  ]));
  expect(data.payments.map((p) => p.method)).toEqual(['Cash', 'Card terminal']);
});

it('TD-G2b: other legs print their title, Card, or the humanised method, never the raw id', () => {
  const methods = ['card', 'stripe', 'tally-pos', 'voucher'];
  const data = receiptTemplateData(withPayments(methods.map((method) => ({ method, amountMinor: 1, ...(method === 'voucher' ? { methodTitle: 'Gift card' } : {}) }))));
  const labels = data.payments.map((p) => p.method);
  expect(labels).toEqual(['Card', 'Stripe', 'Tally pos', 'Gift card']);
  for (const [index, label] of labels.entries()) expect(label).not.toBe(methods[index]);
  expect(receiptTemplateData(withPayments([{ method: ' my__store--pay ', amountMinor: 1 }, { method: '', amountMinor: 1 }])).payments.map((p) => p.method))
    .toEqual([' my__store--pay ', '']);
});

it('TD-G2d: only an id-shaped method is humanised; a title-shaped method prints exactly as given', () => {
  const asGiven = ['iDEAL', 'Pay-by-link', 'Klarna - Pay later', 'Cash on delivery', 'E-Gift Card'];
  const ids = ['tally-pos', 'gift_card', 'card', 'stripe'];
  const labels = receiptTemplateData(withPayments([...asGiven, ...ids].map((method) => ({ method, amountMinor: 1 })))).payments.map((p) => p.method);
  expect(labels).toEqual([...asGiven, 'Tally pos', 'Gift card', 'Card', 'Stripe']);
});

it("TD-G2c: a host paymentLabel is called with each leg's method and wins over methodTitle", () => {
  const paymentLabel = vi.fn((method: string) => `<${method}>`);
  const data = receiptTemplateData(withPayments([
    { method: 'cash', amountMinor: 1 }, { method: 'voucher', amountMinor: 1, methodTitle: 'Gift card' },
  ]), { paymentLabel });
  expect(paymentLabel.mock.calls.map(([method]) => method)).toEqual(['cash', 'voucher']);
  expect(data.payments.map((p) => p.method)).toEqual(['<cash>', '<voucher>']);
});

it('TD-G3a: one rate equal to taxMinor has no taxTotal; one rate that differs has one', () => {
  expect('taxTotal' in receiptTemplateData(withTax({ taxLines: [rate('VAT 10%', 150)], taxMinor: 150 }))).toBe(false);
  expect(receiptTemplateData(withTax({ taxLines: [rate('VAT 10%', 100)], taxMinor: 150 })).taxTotal).toEqual({ label: 'Total tax', amount: eur(150) });
});

it('TD-G3b: two rates print a Tax total, incl. Tax on inclusive prices, refunds included', () => {
  const lines = [rate('VAT 10%', 120), rate('VAT 5%', 30)];
  const exclusive = receiptTemplateData(withTax({ taxLines: lines, taxMinor: 150, taxInclusive: false }));
  expect(lines.reduce((sum, line) => sum + line.amountMinor, 0)).toBe(150);
  expect(exclusive.taxTotal).toEqual({ label: 'Total tax', amount: eur(150) });
  expect(exclusive.taxes.map((t) => t.label)).toEqual(['VAT 10%', 'VAT 5%']);
  const inclusive = receiptTemplateData(withTax({ taxLines: lines, taxMinor: 150, taxInclusive: true }));
  expect(inclusive.taxTotal).toEqual({ label: 'incl. Tax', amount: eur(150) });
  expect(inclusive.taxes.map((t) => t.label)).toEqual(['incl. VAT 10%', 'incl. VAT 5%']);
  const refund = receiptTemplateData(withTax({ taxLines: [rate('VAT 10%', -120), rate('VAT 5%', -30)], taxMinor: -150 }));
  expect(refund.taxTotal).toEqual({ label: 'Total tax', amount: eur(-150) });
});

it('TD-G3c: tax with no rate rows prints the total alone', () => {
  const data = receiptTemplateData(withTax({ taxLines: [], taxMinor: 250 }));
  expect(data.taxTotal).toEqual({ label: 'Total tax', amount: eur(250) });
  expect(data.taxes).toEqual([]);
});

it('TD-G3d: exempt keeps its one row and no total; no tax at all prints neither', () => {
  const exempt = receiptTemplateData(withTax({ taxExempt: true, taxLines: [], taxMinor: 0 }));
  expect(exempt.taxes).toEqual([{ label: 'Tax exempt', amount: eur(0) }]);
  expect('taxTotal' in exempt).toBe(false);
  const none = receiptTemplateData(withTax({ taxLines: [], taxMinor: 0 }));
  expect('taxTotal' in none).toBe(false);
  expect(none.taxes).toEqual([]);
});

it('TD-G3e: one charged rate equal to taxMinor plus a 0.00 rate row has no taxTotal', () => {
  const data = receiptTemplateData(withTax({ taxLines: [rate('VAT 20%', 190), rate('VAT 0%', 0)], taxMinor: 190 }));
  expect('taxTotal' in data).toBe(false);
  expect(data.taxes).toEqual([{ label: 'VAT 20%', amount: eur(190) }, { label: 'VAT 0%', amount: eur(0) }]);
});

it('TD-G3f: two charged rates and a 0.00 rate row print a taxTotal', () => {
  const data = receiptTemplateData(withTax({ taxLines: [rate('VAT 20%', 190), rate('VAT 10%', 0), rate('VAT 5%', 60)], taxMinor: 250 }));
  expect(data.taxTotal).toEqual({ label: 'Total tax', amount: eur(250) });
});

it('TD-G3g: only a 0.00 rate row with non-zero taxMinor prints a taxTotal', () => {
  const data = receiptTemplateData(withTax({ taxLines: [rate('VAT 0%', 0)], taxMinor: 150 }));
  expect(data.taxTotal).toEqual({ label: 'Total tax', amount: eur(150) });
});

it('#2055: cashierLabel is Cashier without a cashierKind and Till on a till receipt', () => {
  const receipt = sale();
  expect(receiptTemplateData(receipt).cashierLabel).toBe('Cashier');
  expect(receiptTemplateData({ ...receipt, header: { ...receipt.header, cashierKind: 'till' } }).cashierLabel).toBe('Till');
});
