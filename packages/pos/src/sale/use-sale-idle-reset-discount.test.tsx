// #3614 items 1 and 2: new store settings make an empty sale again; its discounts, coupons, note and custom fields stay.
import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings, woocommerceTax } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { orderDraftSchema, type Discount } from '../order';
import { taxProviderProps } from '../store-settings';
import { saleTaxContexts, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import type { SaleDiscountCodes } from './discount-codes';
import { useSale } from './use-sale';

const entries = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency: 'AUD' });
const wooRate = (rate: string): woocommerceTax.WooTaxRate => ({
  id: 1, country: 'AU', state: '', postcode: '', city: '', postcodes: [], cities: [], rate, name: 'GST',
  priority: 1, compound: false, shipping: true, order: 1, class: 'standard',
});
const settings: StoreSettings = {
  currency: 'AUD', pricesIncludeTax: false, taxRatesPpm: { default: 100000 },
  taxRates: { standard: [{ id: 1, code: 'AU-GST-1', label: 'GST', rate: '10.0000', priority: 1, compound: false, shipping: true }] },
  taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, taxClassSlugs: ['standard'], shippingTaxClass: 'inherit',
  taxBasedOn: 'shipping', baseTaxAddress: { country: 'AU', state: 'NSW', city: 'Sydney', postcode: '2000' },
  taxRateTable: [wooRate('10.0000')],
};
const newRates: StoreSettings = { ...settings, taxRateTable: [wooRate('15.0000')] };
const newCurrency: StoreSettings = { ...settings, currency: 'NZD' };
const tenPercent: Discount = { type: 'percentage', value: 10, label: 'Staff' };
const threeOff: Discount = { type: 'fixed', value: 300, label: 'Three off' };
type SaleOptions = Parameters<typeof useSale>[1];
type Codes = SaleDiscountCodes<{ label: string }>;

/** Discount codes that take 10% off the order for each code, as an order discount. */
function tenPercentCodes() {
  return {
    supports: vi.fn<Codes['supports']>(() => true),
    find: vi.fn<Codes['find']>(async (code) => ({ found: { label: code } })),
    check: vi.fn<Codes['check']>(() => null),
    apply: vi.fn<Codes['apply']>((builder, sale) => {
      for (const { id, couponCode } of builder.getSnapshot().discounts) if (couponCode !== undefined) builder.removeDiscount(id);
      for (const code of sale.accepted.keys()) builder.applyOrderDiscount({ type: 'percentage', value: 10, couponCode: code });
    }),
  } satisfies Codes;
}

describe('new store settings while a sale with a discount has no products (#3614)', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `saleidlediscount${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  });
  afterEach(async () => { cleanup(); await db.remove(); });

  function open(overrides: Partial<SaleOptions> = {}) {
    let pricing = settings;
    function Wrapper({ children }: { children: ReactNode }) {
      return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
    }
    const taxFor = (next: StoreSettings) => saleTaxContexts(next, { orderCreateVersion: 8 });
    const options: SaleOptions = { registerId: 'register-1', cashierRef: 'cashier@store.test', drafts: db.pos_drafts,
      capabilities: { orderCreate: 13, coupons: true }, taxContextFor: taxFor(settings), ...overrides };
    const { result, rerender } = renderHook((opts: SaleOptions) => useSale(pricing, opts), { wrapper: Wrapper, initialProps: options });
    return {
      result,
      add: () => act(() => { result.current.add(entries[0], traits); }),
      empty: () => act(() => { result.current.remove(result.current.order.lineItems[0].id); }),
      discount: (discount: Discount) => act(() => { expect(result.current.applyDiscount(null, discount)).toBeNull(); }),
      coupon: (code: string) => act(async () => { expect(await result.current.applyCoupon(code)).toBeNull(); }),
      settings(next: StoreSettings, changed: Partial<SaleOptions> = {}) {
        pricing = next;
        rerender({ ...options, taxContextFor: taxFor(next), ...changed });
      },
    };
  }

  it('DK1 10% set on the empty sale: new tax rates leave it, and a product added then is 10% cheaper', () => {
    const till = open(), { id } = till.result.current.order;
    till.discount(tenPercent);
    till.settings(newRates);
    expect(till.result.current.order.id).not.toBe(id); // the empty sale was made again
    expect(till.result.current.discountsRemoved).toBeNull();
    till.add();
    expect(till.result.current.order).toMatchObject({ discountMinor: 100, taxMinor: 135, totalMinor: 1035 });
    expect(till.result.current.order.discounts).toMatchObject([{ ...tenPercent, amountMinor: 100 }]);
  });

  it('DK2 a fixed discount left after the last product was removed stays', () => {
    const till = open();
    till.add();
    till.discount(threeOff);
    till.empty();
    till.settings(newRates);
    expect(till.result.current.discountsRemoved).toBeNull();
    till.add();
    expect(till.result.current.order).toMatchObject({ discountMinor: 300, totalMinor: 805 });
  });

  it('DK3 a change that waited for the last product to be removed leaves the discount too', () => {
    const till = open(), { id } = till.result.current.order;
    till.add();
    till.discount(tenPercent);
    till.settings(newRates);
    expect(till.result.current.order.id).toBe(id); // a sale with a product keeps its settings
    till.empty();
    expect(till.result.current.order.id).not.toBe(id);
    till.add();
    expect(till.result.current.order).toMatchObject({ discountMinor: 100, totalMinor: 1035 });
  });

  it('DK4 a coupon left on an empty sale is put on again', async () => {
    const codes = tenPercentCodes(), till = open({ discountCodes: codes });
    till.add();
    await till.coupon('spring');
    till.empty();
    till.settings(newRates);
    expect(till.result.current.discountsRemoved).toBeNull();
    till.add();
    expect(till.result.current.order).toMatchObject({ discountMinor: 100, totalMinor: 1035 });
    act(() => { expect(till.result.current.removeCoupon('spring')).toBeNull(); });
    expect(till.result.current.order).toMatchObject({ discountMinor: 0, totalMinor: 1150 });
  });

  it('DK5 the note and the custom fields stay', () => {
    const till = open();
    act(() => { till.result.current.setNote('Call when ready'); expect(till.result.current.setMeta('table', '7')).toBe(true); });
    till.settings(newRates);
    expect(till.result.current.order).toMatchObject({ note: 'Call when ready', meta: [{ key: 'table', value: '7' }] });
  });

  it('DK6 a new currency leaves a percentage', () => {
    const till = open();
    till.discount(tenPercent);
    till.settings(newCurrency);
    expect(till.result.current.order).toMatchObject({ currency: 'NZD', discounts: [{ ...tenPercent }] });
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  it('DK7 a new currency takes a fixed discount off, and says so', () => {
    const till = open();
    till.add();
    till.discount(threeOff);
    till.empty();
    till.settings(newCurrency);
    expect(till.result.current.order).toMatchObject({ currency: 'NZD', discounts: [] });
    expect(till.result.current.discountsRemoved).toEqual({ discount: true, coupons: [] });
  });

  it('DK8 a sale without a discount says nothing', () => {
    const till = open();
    till.settings(newCurrency);
    expect(till.result.current.order).toMatchObject({ currency: 'NZD', discounts: [], note: '' });
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  it('DK9 a new default customer starts another sale, without the discount and the note', () => {
    const till = open();
    till.discount(tenPercent);
    act(() => { till.result.current.setNote('Call when ready'); });
    till.settings(settings, { defaultCustomer: { id: '5', name: 'Walk-in' } });
    expect(till.result.current.order).toMatchObject({ discounts: [], note: '', customer: { id: '5' } });
  });
});
