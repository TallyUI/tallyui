import { describe, expect, it } from 'vitest';
import { decideProductEdit, type ProductEditChange, type ProductEditSnapshot } from './product-edit';

const price = { currency: 'EUR', taxInclusive: true };
const cases: {
  change: ProductEditChange; before: ProductEditSnapshot; after: ProductEditSnapshot; other: ProductEditSnapshot;
  invalid: readonly unknown[];
}[] = [
  { change: { field: 'basePrice', from: 125, to: 0, basis: price }, before: { basePrice: { ...price, amount: 125 } },
    after: { basePrice: { ...price, amount: 0 } }, other: { basePrice: { ...price, amount: 100 } },
    invalid: [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, null] },
  { change: { field: 'salePrice', from: 50, to: null, basis: price }, before: { salePrice: { ...price, amount: 50 } },
    after: { salePrice: { ...price, amount: null } }, other: { salePrice: { ...price, amount: 75 } },
    invalid: [-1, 1.5, Number.MAX_SAFE_INTEGER + 1] },
  { change: { field: 'stockOnHand', from: null, to: -2, locationId: null }, before: { stockOnHand: { quantity: null } },
    after: { stockOnHand: { quantity: -2 } }, other: { stockOnHand: { quantity: 0 } },
    invalid: [1.5, Number.MAX_SAFE_INTEGER + 1, null] },
  { change: { field: 'manageStock', from: 'inherit', to: 'on' }, before: { manageStock: { value: 'inherit' } },
    after: { manageStock: { value: 'on' } }, other: { manageStock: { value: 'off' } }, invalid: ['inherit'] },
];

describe.each(cases)('decideProductEdit: $change.field', ({ change, before, after, other, invalid }) => {
  if (change.field === 'basePrice' || change.field === 'salePrice') {
    const basis = { currency: 'USD', taxInclusive: false };
    it.each([
      { ...basis, taxInclusive: true, amount: change.from },
      { ...basis, currency: 'EUR', amount: change.from },
      { ...basis, taxInclusive: true, amount: change.to },
    ])('conflicts with a fresh price on another basis: %o', freshPrice => {
      const fresh = { [change.field]: freshPrice };
      expect(decideProductEdit({ ...change, basis }, fresh)).toEqual({ status: 'conflict', snapshot: fresh });
    });

    it.each([undefined, { ...basis, currency: 1 }, { ...basis, taxInclusive: 0 }])('refuses invalid basis %o before a missing target', invalidBasis => {
      const invalidChange = { ...change, basis: invalidBasis } as unknown as ProductEditChange;
      expect(decideProductEdit(invalidChange, null)).toEqual({ status: 'refused', code: 'invalid' });
    });
  }

  if (change.field === 'stockOnHand') {
    const location = { id: 'loc_a', name: 'Shop' };
    it('writes a count at the location it was opened on', () => {
      expect(decideProductEdit({ ...change, locationId: location.id }, { stockOnHand: { quantity: change.from, location } })).toEqual({ action: 'write' });
    });

    it.each([
      { locationId: 'loc_a', id: 'loc_b', quantity: change.from }, { locationId: 'loc_a', id: 'loc_b', quantity: change.to },
      { locationId: null, id: 'loc_a', quantity: change.from }, { locationId: 'loc_a', id: null, quantity: change.from },
    ])('conflicts when the location changes: %o', ({ locationId, id, quantity }) => {
      const fresh = { stockOnHand: { quantity, ...(id === null ? {} : { location: { id, name: 'Shop' } }) } };
      expect(decideProductEdit({ ...change, locationId }, fresh)).toEqual({ status: 'conflict', snapshot: fresh });
    });

    it.each([{}, { locationId: undefined }, { locationId: 1 }])('refuses invalid location %o before a missing target', invalidLocation => {
      const { field, from, to } = change;
      const invalidChange = { field, from, to, ...invalidLocation } as unknown as ProductEditChange;
      expect(decideProductEdit(invalidChange, null)).toEqual({ status: 'refused', code: 'invalid' });
    });
  }

  it.each(invalid)('refuses invalid to (%s), even before a missing target', (to) => {
    const invalidChange = { ...change, to } as ProductEditChange;
    expect(decideProductEdit(invalidChange, before)).toEqual({ status: 'refused', code: 'invalid' });
    expect(decideProductEdit(invalidChange, null)).toEqual({ status: 'refused', code: 'invalid' });
  });

  it('refuses a missing target', () => {
    expect(decideProductEdit(change, null)).toEqual({ status: 'refused', code: 'not_found' });
  });

  it('returns a conflict when the field is missing', () => {
    expect(decideProductEdit(change, {})).toEqual({ status: 'conflict', snapshot: {} });
  });

  it('returns already when the store holds to', () => {
    expect(decideProductEdit(change, after)).toEqual({ status: 'already', snapshot: after });
  });

  it('returns already before write when from equals to', () => {
    const unchanged = { ...change, from: change.to } as ProductEditChange;
    expect(decideProductEdit(unchanged, after)).toEqual({ status: 'already', snapshot: after });
  });

  it('writes when the store still holds from', () => {
    expect(decideProductEdit(change, before)).toEqual({ action: 'write' });
  });

  it('returns a conflict with the fresh snapshot when the store holds neither value', () => {
    expect(decideProductEdit(change, other)).toEqual({ status: 'conflict', snapshot: other });
  });
});

describe('decideProductEdit: catalogue fields', () => {
  const invalid = { status: 'refused', code: 'invalid' };
  const decide = (change: unknown, fresh: ProductEditSnapshot | null) => decideProductEdit(change as ProductEditChange, fresh);

  describe('name', () => {
    const change: ProductEditChange = { field: 'name', from: 'Mug', to: 'Big mug' };
    it('writes when the store holds from', () => {
      expect(decide(change, { name: { value: 'Mug' } })).toEqual({ action: 'write' });
    });
    it('returns already when the store holds to', () => {
      const fresh = { name: { value: 'Big mug' } };
      expect(decide(change, fresh)).toEqual({ status: 'already', snapshot: fresh });
    });
    it('returns a conflict with the fresh snapshot when the store holds a third value', () => {
      const fresh = { name: { value: 'Cup' } };
      expect(decide(change, fresh)).toEqual({ status: 'conflict', snapshot: fresh });
    });
    it('returns a conflict when name is missing', () => {
      expect(decide(change, {})).toEqual({ status: 'conflict', snapshot: {} });
    });
    it('returns a conflict when name is read-only with a reason', () => {
      const fresh: ProductEditSnapshot = { readOnly: { name: { reason: 'x' } } };
      expect(decide(change, fresh)).toEqual({ status: 'conflict', snapshot: fresh });
    });
    it('refuses a missing target', () => {
      expect(decide(change, null)).toEqual({ status: 'refused', code: 'not_found' });
    });
    it.each(['   ', 7])('refuses invalid to (%s), even before a missing target', (to) => {
      expect(decide({ ...change, to }, { name: { value: 'Mug' } })).toEqual(invalid);
      expect(decide({ ...change, to }, null)).toEqual(invalid);
    });
  });

  describe('sku', () => {
    it('writes a clear when the store holds from', () => {
      expect(decide({ field: 'sku', from: 'A-1', to: null }, { sku: { value: 'A-1' } })).toEqual({ action: 'write' });
    });
    it('refuses an empty sku, even before a missing target', () => {
      expect(decide({ field: 'sku', from: 'A-1', to: '' }, { sku: { value: 'A-1' } })).toEqual(invalid);
      expect(decide({ field: 'sku', from: 'A-1', to: '' }, null)).toEqual(invalid);
    });
    it('returns already when the store holds to', () => {
      const fresh = { sku: { value: null } };
      expect(decide({ field: 'sku', from: 'A-1', to: null }, fresh)).toEqual({ status: 'already', snapshot: fresh });
    });
    it('returns a conflict when the store holds a third value', () => {
      const fresh = { sku: { value: 'A-2' } };
      expect(decide({ field: 'sku', from: 'A-1', to: null }, fresh)).toEqual({ status: 'conflict', snapshot: fresh });
    });
  });

  describe('barcode', () => {
    const change: ProductEditChange = { field: 'barcode', from: '123', to: '456' };
    it('writes when the store holds from', () => {
      expect(decide(change, { barcode: { value: '123' } })).toEqual({ action: 'write' });
    });
    it('returns already when the store holds to', () => {
      const fresh = { barcode: { value: '456' } };
      expect(decide(change, fresh)).toEqual({ status: 'already', snapshot: fresh });
    });
    it('returns a conflict when the store holds a third value', () => {
      const fresh = { barcode: { value: '789' } };
      expect(decide(change, fresh)).toEqual({ status: 'conflict', snapshot: fresh });
    });
    it.each(['', ' 123'])('refuses invalid to (%s), even before a missing target', (to) => {
      expect(decide({ ...change, to }, { barcode: { value: '123' } })).toEqual(invalid);
      expect(decide({ ...change, to }, null)).toEqual(invalid);
    });
    it('writes a clear when the store holds from', () => {
      expect(decide({ ...change, to: null }, { barcode: { value: '123' } })).toEqual({ action: 'write' });
    });
  });

  describe('status', () => {
    const options = [
      { value: 'publish', label: 'Published', leavesTill: false },
      { value: 'draft', label: 'Draft', leavesTill: true },
      { value: 'private', label: 'Private', leavesTill: true },
    ];
    it('writes an offered status when the store holds from', () => {
      expect(decide({ field: 'status', from: 'publish', to: 'draft' }, { status: { value: 'publish', options } })).toEqual({ action: 'write' });
    });
    it('refuses a status the fresh read does not offer', () => {
      expect(decide({ field: 'status', from: 'publish', to: 'pending' }, { status: { value: 'publish', options } })).toEqual(invalid);
    });
    it('returns a conflict, not invalid, for an unoffered status when the store holds a third value', () => {
      const fresh = { status: { value: 'private', options } };
      expect(decide({ field: 'status', from: 'publish', to: 'pending' }, fresh)).toEqual({ status: 'conflict', snapshot: fresh });
    });
    it('returns already on a resend after the save', () => {
      const fresh = { status: { value: 'draft', options } };
      expect(decide({ field: 'status', from: 'publish', to: 'draft' }, fresh)).toEqual({ status: 'already', snapshot: fresh });
    });
    it('refuses a non-string status, even before a missing target', () => {
      expect(decide({ field: 'status', from: 'publish', to: 1 }, null)).toEqual(invalid);
    });
  });

  describe('categories', () => {
    const options = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
    const change: ProductEditChange = { field: 'categories', from: ['a', 'b'], to: ['b', 'c'] };
    const fresh = (ids: string[]): ProductEditSnapshot => ({ categories: { ids, options, label: 'Categories' } });
    it('writes when the store holds from in another order', () => {
      expect(decide(change, fresh(['b', 'a']))).toEqual({ action: 'write' });
    });
    it('returns already when the store holds to in another order', () => {
      const held = fresh(['c', 'b']);
      expect(decide(change, held)).toEqual({ status: 'already', snapshot: held });
    });
    it('returns a conflict when the store holds other ids', () => {
      const held = fresh(['a']);
      expect(decide(change, held)).toEqual({ status: 'conflict', snapshot: held });
    });
    it.each([[['b', 'b']], [['']], ['b']])('refuses invalid to %o, even before a missing target', (to) => {
      expect(decide({ ...change, to }, fresh(['a', 'b']))).toEqual(invalid);
      expect(decide({ ...change, to }, null)).toEqual(invalid);
    });
    it('refuses an id the fresh read cannot assign', () => {
      expect(decide({ ...change, to: ['b', 'z'] }, fresh(['a', 'b']))).toEqual(invalid);
    });
  });

  describe('meta', () => {
    const fresh: ProductEditSnapshot = { meta: { values: { colour: 'red' }, locked: ['_dup', 'tags'], lockedPrefixes: ['_'] } };
    it.each([
      { key: 'colour', from: 'red', to: 'blue' },
      { key: 'size', from: null, to: 'L' },
      { key: 'colour', from: 'red', to: null },
    ])('writes %o', (change) => {
      expect(decide({ field: 'meta', ...change }, fresh)).toEqual({ action: 'write' });
    });
    it('returns already when a missing key is cleared', () => {
      expect(decide({ field: 'meta', key: 'size', from: null, to: null }, fresh)).toEqual({ status: 'already', snapshot: fresh });
    });
    it('returns a conflict when the key holds a third value', () => {
      expect(decide({ field: 'meta', key: 'colour', from: 'green', to: 'blue' }, fresh)).toEqual({ status: 'conflict', snapshot: fresh });
    });
    it.each(['tags', '_new'])('refuses the locked or internal key %s', (key) => {
      expect(decide({ field: 'meta', key, from: null, to: 'x' }, fresh)).toEqual(invalid);
      // A locked key is not in `values`, so without the lock check first this would answer `already`.
      expect(decide({ field: 'meta', key, from: null, to: null }, fresh)).toEqual(invalid);
    });
    it.each([' colour', ''])('refuses the key %o, even before a missing target', (key) => {
      expect(decide({ field: 'meta', key, from: 'red', to: 'blue' }, fresh)).toEqual(invalid);
      expect(decide({ field: 'meta', key, from: 'red', to: 'blue' }, null)).toEqual(invalid);
    });
  });
});
