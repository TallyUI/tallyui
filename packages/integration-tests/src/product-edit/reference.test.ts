import { decideProductEdit, type ProductEditSnapshot } from '@tallyui/core';
import { describeProductEditConformance, type ProductEditHarness } from './conformance';

/** The one meta key the reference store holds a value for. */
const metaKey = 'colour';
const statuses = [
  { value: 'publish', label: 'Published', leavesTill: false }, { value: 'draft', label: 'Draft', leavesTill: true },
  { value: 'private', label: 'Private', leavesTill: true }, { value: 'pending', label: 'Pending review', leavesTill: false },
];
const categories = [{ id: 'cat_a', name: 'Mugs' }, { id: 'cat_b', name: 'Kitchen' }, { id: 'cat_c', name: 'Gifts' }];

const reference: ProductEditHarness = {
  setup(field, initial) {
    let value: unknown = initial;
    let writes = 0;
    const price = { currency: 'EUR', taxInclusive: true };
    function snapshot(): ProductEditSnapshot {
      switch (field) {
        case 'basePrice': return { basePrice: { ...price, amount: value as number } };
        case 'salePrice': return { salePrice: { ...price, amount: value as number | null } };
        case 'stockOnHand': return { stockOnHand: { quantity: value as number | null, location: { id: 'loc_1', name: 'Shop' } } };
        case 'manageStock': return { manageStock: { value: value as 'on' | 'off' | 'inherit' } };
        case 'name': return { name: { value: value as string } };
        case 'sku': return { sku: { value: value as string | null } };
        case 'barcode': return { barcode: { value: value as string | null } };
        case 'status': return { status: { value: value as string, options: statuses } };
        case 'categories': return { categories: { ids: value as string[], options: categories, label: 'Categories' } };
        case 'meta': return { meta: { values: value === null ? {} : { [metaKey]: value as string }, locked: ['_dup', 'tags'], lockedPrefixes: ['_'] } };
      }
    }
    return {
      edit: {
        async read() { return snapshot(); },
        async update(_context, _target, change) {
          const result = decideProductEdit(change, snapshot());
          if ('status' in result) return result;
          value = change.to;
          writes++;
          return { status: 'saved', snapshot: snapshot() };
        },
      },
      context: { connectorId: 'reference', baseUrl: 'https://reference.test', headers: {} },
      target: { productId: '1', variantId: '2' },
      stored: () => value,
      writes: () => writes,
      changeBehindTheTill(next) { value = next; },
    };
  },
};

describeProductEditConformance('reference', reference, [
  { field: 'basePrice', from: 150, to: 125, other: 100, basis: { currency: 'EUR', taxInclusive: true } },
  { field: 'salePrice', from: null, to: 90, other: 80, basis: { currency: 'EUR', taxInclusive: true } },
  { field: 'stockOnHand', from: null, to: -1, other: 12, locationId: 'loc_1' },
  { field: 'manageStock', from: 'inherit', to: 'on', other: 'off' },
  { field: 'name', from: 'Mug', to: 'Big mug', other: 'Cup' },
  { field: 'sku', from: 'MUG-1', to: null, other: 'MUG-2' },
  { field: 'barcode', from: null, to: '4006381333931', other: '012345678905' },
  { field: 'status', from: 'publish', to: 'draft', other: 'private' },
  { field: 'categories', from: ['cat_a', 'cat_b'], to: ['cat_b', 'cat_c'], other: ['cat_a'] },
  { field: 'meta', key: metaKey, from: null, to: 'blue', other: 'red', lockedKey: 'tags', prefixedKey: '_new_key' },
]);
