import { expect, it } from 'vitest';
import { extrasNotSent } from './extras-delivery';
import type { PosOrder, PosOrderLine } from './types';

type Order = Pick<PosOrder, 'customer' | 'meta' | 'lines' | 'sentVersion' | 'downgradedFrom'>;
const line = (overrides: Partial<PosOrderLine> = {}): PosOrderLine => ({
  id: 'l1', productId: 'shirt', variantId: 'blue', name: 'Blue shirt', sku: 'BLUE-EDIT', quantity: 1,
  unitPriceMinor: 600, discountMinor: 0, netMinor: 600, taxLines: [], ...overrides,
});
const taxIds = { customer: { taxIds: [{ type: 'eu_vat', value: 'DE123456789' }] } };
const meta = { meta: [{ key: 'gift', value: 'yes' }] };
const sku = { lines: [line({ catalogueSku: 'BLUE' })] };
const all = { ...taxIds, ...meta, ...sku };
const customLine = (id: string, custom: Partial<NonNullable<PosOrderLine['custom']>>) => line({ id, productId: `custom:${id}`, variantId: undefined,
  sku: undefined, custom: { name: `Custom ${id}`, taxStatus: 'taxable', ...custom } });
const virtualLine = customLine('c1', { virtual: true });
const downloadableLine = customLine('c2', { downloadable: true });
const order = (overrides: Partial<Order>): Order => ({ customer: null, lines: [line()], ...overrides });
const noFacts = { taxIdsRemoval: false, virtualLineIds: [], downloadableLineIds: [] };
const none = { taxIds: false, meta: false, skuLineIds: [], ...noFacts };

it.each<[string, Order, ReturnType<typeof extrasNotSent>]>([
  ['E1 tax ids at 11', order({ ...taxIds, sentVersion: 11 }), { taxIds: true, meta: false, skuLineIds: [], ...noFacts }],
  ['E1 tax ids at 11 downgraded from 12', order({ ...taxIds, sentVersion: 11, downgradedFrom: 12 }), { taxIds: true, meta: false, skuLineIds: [], ...noFacts }],
  ['E2 meta at 11', order({ ...meta, sentVersion: 11 }), { taxIds: false, meta: true, skuLineIds: [], ...noFacts }],
  ['E3 an edited catalogue SKU at 11', order({ ...sku, sentVersion: 11 }), { taxIds: false, meta: false, skuLineIds: ['l1'], ...noFacts }],
  ['E4 all three at 6', order({ ...all, sentVersion: 6 }), { taxIds: true, meta: true, skuLineIds: ['l1'], ...noFacts }],
  ['E5 all three at 12', order({ ...all, sentVersion: 12 }), none],
  ['E6 all three not sent yet', order({ ...all }), none],
  ['E7 a line edited back', order({ lines: [line({ sku: 'BLUE', catalogueSku: 'BLUE' })], sentVersion: 11 }), none],
  ['E7 a line with no catalogueSku', order({ lines: [line()], sentVersion: 11 }), none],
  ['E8 only _-keyed meta at 11', order({ meta: [{ key: '_internal', value: 'x' }], sentVersion: 11 }), none],
  ['E9 a custom line with custom.sku at 11', order({ lines: [line({ productId: 'custom', variantId: undefined,
    custom: { name: 'Gift wrap', sku: 'WRAP', taxStatus: 'taxable' }, sku: 'WRAP', catalogueSku: 'OTHER' })], sentVersion: 11 }), none],
  ['X1 a virtual custom line at 13 (ADR-099)', order({ lines: [virtualLine], sentVersion: 13 }), { ...none, virtualLineIds: ['c1'] }],
  ['X2 virtual and downloadable custom lines at 14', order({ lines: [virtualLine, downloadableLine], sentVersion: 14 }), none],
  ['X3 virtual and downloadable custom lines not sent yet', order({ lines: [virtualLine, downloadableLine] }), none],
  ['X4 a downloadable line, tax ids and meta at 11', order({ ...taxIds, ...meta, lines: [line({ catalogueSku: 'BLUE' }), downloadableLine], sentVersion: 11 }),
    { ...noFacts, taxIds: true, meta: true, skuLineIds: ['l1'], downloadableLineIds: ['c2'] }],
  ['X5 tax ids, meta and an edited SKU at 13 stay sent beside a virtual line', order({ ...all, lines: [...all.lines, virtualLine], sentVersion: 13 }),
    { ...none, virtualLineIds: ['c1'] }],
  ['X6 part-quantity virtual and downloadable custom lines at 16 (ADR-091)', order({ lines: [{ ...virtualLine, quantity: 1.5 }, { ...downloadableLine, quantity: 0.25 }], sentVersion: 16 }), none],
])('%s', (_name, input, expected) => {
  expect(extrasNotSent(input)).toEqual(expected);
});

// Tax ids at a store that copies its customer's own (#3317): the mark counts only with a customer id the envelope carries.
const own = { ...taxIds.customer, id: '42', taxIdSource: 'customer' as const }, removed = { id: '42', taxIdSource: 'sale' as const };
it.each<[string, Order, ReturnType<typeof extrasNotSent>]>([
  ["the customer's own ids at 11", order({ customer: own, sentVersion: 11 }), none],
  ["the sale's own list at 11", order({ customer: { ...own, taxIdSource: 'sale' }, sentVersion: 11 }), { ...none, taxIds: true }],
  ['the ids removed at 11', order({ customer: removed, sentVersion: 11 }), { ...none, taxIdsRemoval: true }],
  ['the ids removed at 12', order({ customer: removed, sentVersion: 12 }), none],
  ['the ids removed, not sent yet', order({ customer: removed }), none],
])('TI-E1 %s', (_name, input, expected) => {
  expect(extrasNotSent(input)).toEqual(expected);
});
