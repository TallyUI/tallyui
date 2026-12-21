import { describe, expect, it } from 'vitest';
import type { ProductEdit, ProductEditChange, ProductEditField, ProductEditSnapshot, ProductEditTarget, SyncContext } from '@tallyui/core';

export interface ProductEditHarness {
  /** A fresh in-memory store whose target holds `value` for `field` (for `meta`, the value of the case's `key`; `null` = not held). */
  setup(field: ProductEditField, value: ProductEditChange['from']): {
    edit: ProductEdit; context: SyncContext; target: ProductEditTarget;
    /** What the store now holds for `field`. */
    stored(): unknown;
    /** How many writes reached the store. */
    writes(): number;
    /** Simulate another person's edit landing between the till's read and its write. */
    changeBehindTheTill(value: unknown): void;
  };
}

/** A meta case also names a key the harness holds in `locked`, and a key it does not hold that starts with one of its `lockedPrefixes`. */
type ProductEditCase = (Exclude<ProductEditChange, { field: 'meta' }> | (Extract<ProductEditChange, { field: 'meta' }> & { lockedKey: string; prefixedKey: string }))
  & { other: ProductEditChange['from'] };

export function describeProductEditConformance(name: string, harness: ProductEditHarness, cases: readonly ProductEditCase[]): void {
  describe(`${name} product edits`, () => {
    for (const { other, ...change } of cases) {
      const { field, from, to } = change;
      /** Asserts that `snapshot` holds `value` for this case's field (for `meta`, for its key). */
      const holds = (snapshot: ProductEditSnapshot | null | undefined, value: unknown) => {
        if (change.field === 'meta') {
          const values = snapshot?.meta?.values;
          expect(values).toBeDefined();
          if (value === null) expect(Object.hasOwn(values ?? {}, change.key)).toBe(false);
          else expect(values?.[change.key]).toBe(value);
          return;
        }
        const key = field === 'basePrice' || field === 'salePrice' ? 'amount' : field === 'stockOnHand' ? 'quantity' : field === 'categories' ? 'ids' : 'value';
        expect(snapshot).toMatchObject({ [field]: { [key]: value } });
      };

      describe(field, () => {
        it('reads the value the edit opens on', async () => {
          const { edit, context, target } = harness.setup(field, from);
          holds(await edit.read(context, target), from);
        });

        it('saves one write and returns the stored value', async () => {
          const { edit, context, target, stored, writes } = harness.setup(field, from);
          const result = await edit.update(context, target, change);
          expect(result.status).toBe('saved');
          holds('snapshot' in result ? result.snapshot : undefined, to);
          expect(stored()).toEqual(to);
          expect(writes()).toBe(1);
        });

        it('does not write the same update twice', async () => {
          const { edit, context, target, writes } = harness.setup(field, from);
          await edit.update(context, target, change);
          expect(writes()).toBe(1);
          const result = await edit.update(context, target, change);
          expect(result.status).toBe('already');
          holds('snapshot' in result ? result.snapshot : undefined, to);
          expect(writes()).toBe(1);
        });

        it('leaves another person’s edit intact and returns their value', async () => {
          const { edit, context, target, changeBehindTheTill, stored, writes } = harness.setup(field, from);
          await edit.read(context, target);
          changeBehindTheTill(other);
          const before = writes();
          const result = await edit.update(context, target, change);
          expect(result.status).toBe('conflict');
          const snapshot = 'snapshot' in result ? result.snapshot : undefined;
          holds(snapshot, other);
          expect(() => holds(snapshot, to)).toThrow();
          expect(stored()).toEqual(other);
          expect(writes()).toBe(before);
        });

        it('does not claim a save for a value already in the store', async () => {
          const { edit, context, target, writes } = harness.setup(field, to);
          const result = await edit.update(context, target, change);
          expect(result.status).toBe('already');
          holds('snapshot' in result ? result.snapshot : undefined, to);
          expect(writes()).toBe(0);
        });

        if (change.field === 'basePrice' || change.field === 'salePrice') {
          it('returns the fresh snapshot without writing on a different tax basis', async () => {
            const { edit, context, target, writes } = harness.setup(field, from);
            const fresh = await edit.read(context, target);
            const basis = { ...change.basis, taxInclusive: !change.basis.taxInclusive };
            expect(await edit.update(context, target, { ...change, basis })).toEqual({ status: 'conflict', snapshot: fresh });
            expect(writes()).toBe(0);
          });
        }

        if (change.field === 'stockOnHand') {
          it('returns the fresh snapshot without writing at another location', async () => {
            const { edit, context, target, writes } = harness.setup(field, from);
            const fresh = await edit.read(context, target);
            const locationId = change.locationId === null ? 'loc_other' : null;
            expect(await edit.update(context, target, { ...change, locationId })).toEqual({ status: 'conflict', snapshot: fresh });
            expect(writes()).toBe(0);
          });
        }

        if (field !== 'manageStock') {
          it('refuses an invalid value without writing', async () => {
            const { edit, context, target, writes } = harness.setup(field, from);
            const invalidTo: Record<string, unknown> = { basePrice: -1, salePrice: -1, stockOnHand: 1.5, name: '   ', sku: '', barcode: '', status: 'not-an-option' };
            const invalid = change.field === 'meta' ? { ...change, key: '' }
              : { ...change, to: change.field === 'categories' ? [change.to[0], change.to[0]] : invalidTo[field] };
            expect(await edit.update(context, target, invalid as ProductEditChange)).toMatchObject({ status: 'refused', code: 'invalid' });
            expect(writes()).toBe(0);
          });
        }

        if (change.field === 'categories') {
          it('compares ids as sets', async () => {
            const { edit, context, target, stored, writes } = harness.setup(field, Array.from(change.from).reverse());
            expect(await edit.update(context, target, change)).toMatchObject({ status: 'saved' });
            expect(stored()).toEqual(to);
            expect(writes()).toBe(1);
          });

          it('refuses an id it cannot assign', async () => {
            const { edit, context, target, writes } = harness.setup(field, from);
            const invalid = { ...change, to: change.to.concat('cat-not-an-option') };
            expect(await edit.update(context, target, invalid)).toMatchObject({ status: 'refused', code: 'invalid' });
            expect(writes()).toBe(0);
          });
        }

        if (change.field === 'status') {
          it('offers the current value', async () => {
            const { edit, context, target, stored, writes } = harness.setup(field, from);
            const fresh = await edit.read(context, target);
            expect(fresh?.status?.options.map((option) => option.value)).toContain(stored());
            expect(writes()).toBe(0);
          });
        }

        if (change.field === 'meta') {
          const { lockedKey, prefixedKey } = change;
          it('refuses a locked key', async () => {
            const { edit, context, target, writes } = harness.setup(field, from);
            const meta = (await edit.read(context, target))?.meta;
            expect(meta?.locked).toContain(lockedKey);
            expect(meta?.lockedPrefixes.some((prefix) => lockedKey.startsWith(prefix))).toBe(false);
            expect(await edit.update(context, target, { ...change, key: lockedKey })).toMatchObject({ status: 'refused', code: 'invalid' });
            expect(writes()).toBe(0);
          });

          it('refuses a new key with an internal prefix', async () => {
            const { edit, context, target, writes } = harness.setup(field, from);
            const meta = (await edit.read(context, target))?.meta;
            expect(Object.hasOwn(meta?.values ?? {}, prefixedKey)).toBe(false);
            expect(meta?.lockedPrefixes.some((prefix) => prefixedKey.startsWith(prefix))).toBe(true);
            expect(await edit.update(context, target, { ...change, key: prefixedKey, from: null })).toMatchObject({ status: 'refused', code: 'invalid' });
            expect(writes()).toBe(0);
          });
        }
      });
    }

    it('returns a conflict without writing a field missing from this target', async () => {
      const basis = { currency: 'USD', taxInclusive: false };
      const changes: ProductEditChange[] = [
        { field: 'basePrice', from: 1, to: 2, basis }, { field: 'salePrice', from: 1, to: 2, basis },
        { field: 'stockOnHand', from: 1, to: 2, locationId: null }, { field: 'manageStock', from: 'off', to: 'on' },
        { field: 'name', from: 'a', to: 'b' }, { field: 'sku', from: null, to: 'S' }, { field: 'barcode', from: null, to: 'B' },
        { field: 'status', from: 'publish', to: 'draft' },
        { field: 'categories', from: [], to: ['c'] }, { field: 'meta', key: 'k', from: null, to: 'v' },
      ];
      const absent = changes.find(({ field }) => !cases.some(change => change.field === field));
      const first = cases[0];
      const change = absent ?? changes.find(({ field }) => field === cases[1].field) as ProductEditChange;
      const { edit, context, target, writes } = absent ? harness.setup(absent.field, absent.from) : harness.setup(first.field, first.from);
      const fresh = await edit.read(context, target);
      expect(fresh).not.toBeNull();
      expect(fresh).not.toHaveProperty(change.field);
      expect(await edit.update(context, target, change)).toEqual({ status: 'conflict', snapshot: fresh });
      expect(writes()).toBe(0);
    });
  });
}
