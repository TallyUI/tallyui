// @vitest-environment node
import { expect, it } from 'vitest';
import { toWooStoreOrder, wooRefundQuote } from '@tallyui/connector-woocommerce';
import { refundSelectionKey, refundTaxOf, type RefundQuote } from '@tallyui/pos';

const taxes = (total: string) => [{ id: 9, total, subtotal: total }];
const order = { id: 11, currency: 'USD', date_created_gmt: '2026-12-20T10:00:00', total: '18.000000', total_tax: '3.000000', discount_total: '0', discount_tax: '0',
  payment_method: 'pos_card', payment_method_title: 'Card', refunds: [{ id: 50, total: '-3.600000' }],
  tax_lines: [{ id: 1, rate_code: 'VAT', rate_id: 9, label: 'VAT', compound: false, tax_total: '3.000000', shipping_tax_total: '0', rate_percent: 20 }],
  line_items: [
    { id: 41, name: 'Mug', quantity: 1, subtotal: '10.000000', subtotal_tax: '2.000000', total: '10.000000', total_tax: '2.000000', taxes: taxes('2.000000') },
    { id: 42, name: 'Cup', quantity: 1, subtotal: '5.000000', subtotal_tax: '1.000000', total: '5.000000', total_tax: '1.000000', taxes: taxes('1.000000') },
  ] };
// The merchant gave 3.60 back for the mug, without a quantity.
const refund = { id: 50, parent_id: 11, amount: '3.600000', line_items: [{ id: 80, quantity: 0, total: '-3.000000', total_tax: '-0.600000',
  taxes: taxes('-0.600000'), meta_data: [{ key: '_refunded_item_id', value: '41' }] }] };
const context = { connectorId: 'woocommerce', baseUrl: 'https://shop.example/wp-json/wcpos/v2', headers: {},
  fetch: (async url => Response.json(String(url).includes('/refunds?') ? [refund] : [order])) as typeof fetch };

it('the connector\'s offer is a quote the refund form takes, and its lines give the tax to record', async () => {
  const lines = ['41', '42'].map(orderLineId => ({ orderLineId, quantity: 1, restock: true }));
  const selection = { orderId: '11', lines, shippingMinor: 0, adjustmentMinor: 0, cashRoundingMinor: 0 };
  const offer = await wooRefundQuote(context, selection, { currency: 'USD' });
  const { lines: sold, taxLines } = toWooStoreOrder(order);
  const tax = refundTaxOf({ lines: sold, refunds: [{ lines: [] }], request: lines, orderTaxLines: taxLines, figures: offer.lines });
  const quote: RefundQuote = { selectionKey: refundSelectionKey({ ...selection, destination: 'cash' }), status: 'ready', ...offer, tax };
  expect(quote.totalMinor).toBe(1440);
  expect(quote.lines!.reduce((sum, line) => sum + line.netMinor + line.taxMinor, 0)).toBe(1440);
  expect(quote.tax).toMatchObject({ taxMinor: 240, rates: [{ ratePpm: 200000, netMinor: 1200, taxMinor: 240 }] });
  // Without the offer's lines the record would hold the tax of the full shares.
  expect(refundTaxOf({ lines: sold, refunds: [{ lines: [] }], request: lines, orderTaxLines: taxLines })).toMatchObject({ taxMinor: 300 });
});

it('carries the reason and the earlier refund including tax into RefundQuote', async () => {
  const lines = ['41', '42'].map(orderLineId => ({ orderLineId, quantity: 1, restock: true }));
  const selection = { orderId: '11', lines, shippingMinor: 0, adjustmentMinor: 0, cashRoundingMinor: 0 };
  const offer = await wooRefundQuote(context, selection, { currency: 'USD' });
  const quote: RefundQuote = { selectionKey: refundSelectionKey({ ...selection, destination: 'cash' }), status: 'ready', ...offer };
  const mug = quote.lines?.find(line => line.orderLineId === '41');
  expect(mug?.loweredBy).toBe('line');
  expect(mug?.refundedMinor).toBe(360);
});
