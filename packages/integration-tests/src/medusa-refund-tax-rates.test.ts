import { expect, it } from 'vitest';
import { toMedusaStoreOrder } from '@tallyui/connector-medusa';
import { refundTaxOf } from '@tallyui/pos';
import fixture from '../../../connectors/medusa/src/orders.fixture.json';

it('C9 assigns all tax from a full Medusa item and shipping refund to their two rates', () => {
  const raw = fixture.list.body.orders[0];
  const amounts = { total: 2.414475, tax_total: 0.314475, tax_lines: [
    { code: 'GST', rate: 5, total: 0.105 }, { code: 'QST', rate: 9.975, total: 0.209475 },
  ] };
  const order = toMedusaStoreOrder({ ...raw, items: [{ ...raw.items[0], ...amounts, quantity: 1 }],
    shipping_methods: [{ ...raw.shipping_methods[0], ...amounts }] });
  const charge = order.shipping[0]!;
  const gross = charge.totalMinor + charge.taxMinor;
  const refund = refundTaxOf({ lines: order.lines, refunds: [], orderTaxLines: order.taxLines,
    request: [{ orderLineId: order.lines[0]!.id, quantity: 1, restock: false }],
    shipping: { lines: order.shipping, refundableMinor: gross, amountMinor: gross } });
  expect(refund?.rates).toStrictEqual([
    { code: 'GST', ratePpm: 50000, netMinor: 420, taxMinor: 20 },
    { code: 'QST', ratePpm: 99750, netMinor: 420, taxMinor: 42 },
  ]);
  expect(refund?.taxMinor).toBe(62);
  expect(refund?.rates?.reduce((sum, row) => sum + row.taxMinor, 0)).toBe(refund?.taxMinor);
});
