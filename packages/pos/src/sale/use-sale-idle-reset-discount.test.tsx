// #3614 items 1 and 2: new store settings make an empty sale again; its discounts, coupons, note and custom fields stay.
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings, woocommerceTax } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { couponPricingBasis, createOrderBuilder, orderDraftSchema, type Discount } from '../order';
import { finalizeOrder, posOrderCollection, reopenRefusedOrder } from '../pos-order';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, saleTaxContexts, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import type { SaleDiscountCodes } from './discount-codes';
import { createStorePricedDiscountCodes } from './store-priced-discount-codes';
import { META_INVALID, TAX_EXEMPT_REASON_REMOVED, TAX_EXEMPT_REMOVED, useSale } from './use-sale';
import { createDiscountCodes } from './woocommerce/discount-codes';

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
/** A store that prices its own coupons does not round as WooCommerce does. */
const perOrder: StoreSettings = { ...settings, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' } };
const perOrderNewRates: StoreSettings = { ...perOrder, taxRateTable: newRates.taxRateTable };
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
    const { result, rerender, unmount } = renderHook((opts: SaleOptions) => useSale(pricing, opts), { wrapper: Wrapper, initialProps: options });
    return {
      result,
      unmount,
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

  it('DK10 a coupon goes when the store takes none any more, and says so', async () => {
    const codes = tenPercentCodes(), till = open({ discountCodes: codes });
    await till.coupon('spring');
    codes.supports.mockReturnValue(false);
    till.settings(newRates);
    expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: ['spring'] });
    till.add();
    expect(till.result.current.order).toMatchObject({ discounts: [], discountMinor: 0, totalMinor: 1150 });
  });

  it.each([true, false])('DK11 a coupon on an exempt sale, with coupons on exempt sales %s after the change', async (taxExemptCoupons) => {
    const capabilities = { orderCreate: 13, coupons: true, taxExempt: true, taxExemptCoupons: true } as const;
    const till = open({ discountCodes: tenPercentCodes(), capabilities });
    act(() => { expect(till.result.current.setTaxExempt(true)).toBe(true); });
    await till.coupon('spring');
    till.settings(newRates, { capabilities: { ...capabilities, taxExemptCoupons } });
    expect(till.result.current.taxExempt).toBe(true);
    expect(till.result.current.error).toBeNull();
    expect(till.result.current.discountsRemoved).toEqual(taxExemptCoupons ? null : { discount: false, coupons: ['spring'] });
    till.add();
    expect(till.result.current.order).toMatchObject({ taxMinor: 0, totalMinor: taxExemptCoupons ? 900 : 1000 });
  });

  it('DK12 a coupon that fails half way leaves nothing of itself, and the rest of the sale stays', async () => {
    const codes = tenPercentCodes(), till = open({ discountCodes: codes });
    till.discount(tenPercent);
    act(() => { till.result.current.setNote('Call when ready'); expect(till.result.current.setMeta('table', '7')).toBe(true); });
    await till.coupon('spring');
    codes.apply.mockImplementation((builder) => {
      builder.applyOrderDiscount({ type: 'percentage', value: 50, couponCode: 'spring' });
      throw new Error('half way');
    });
    till.settings(newRates);
    expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: ['spring'] });
    expect(till.result.current.order).toMatchObject({ note: 'Call when ready', meta: [{ key: 'table', value: '7' }] });
    till.add();
    expect(till.result.current.order.discounts).toMatchObject([{ ...tenPercent, amountMinor: 100 }]);
    expect(till.result.current.order.discounts).toHaveLength(1);
    expect(till.result.current.order).toMatchObject({ discountMinor: 100, totalMinor: 1035 });
    act(() => { expect(till.result.current.removeCoupon('spring')).toBeNull(); }); // no longer on the sale
    expect(till.result.current.order.discountMinor).toBe(100);
  });

  it.each([[2, null], [1, { discount: true, coupons: [] }]] as const)('DK13 a discount with order.create %i after the change', (orderCreate, told) => {
    const till = open();
    till.discount(tenPercent);
    till.settings(newRates, { capabilities: { orderCreate } });
    expect(till.result.current.order.discounts).toHaveLength(told ? 0 : 1);
    expect(till.result.current.discountsRemoved).toEqual(told);
  });

  it('DK14 a new currency leaves the percentage and takes the fixed discount next to it', () => {
    const till = open();
    till.add();
    till.discount(tenPercent);
    till.discount(threeOff);
    till.empty();
    till.settings(newCurrency);
    expect(till.result.current.order.discounts).toHaveLength(1);
    expect(till.result.current.order.discounts).toMatchObject([tenPercent]);
    expect(till.result.current.discountsRemoved).toEqual({ discount: true, coupons: [] });
  });

  it.each([
    ['mark', { orderCreate: 13 }, TAX_EXEMPT_REMOVED],
    ['reason', { orderCreate: 13, taxExempt: true }, TAX_EXEMPT_REASON_REMOVED],
  ] as const)('DK15 the exempt %s and a discount go at once: both are told', (_, capabilities, sentence) => {
    const till = open({ capabilities: { orderCreate: 13, taxExempt: true, taxExemptReason: 'optional' } });
    till.add();
    act(() => {
      expect(till.result.current.setTaxExempt(true)).toBe(true);
      expect(till.result.current.setTaxExemptReason({ text: 'Diplomatic mission' })).toBe(true);
    });
    till.discount(threeOff);
    till.empty();
    till.settings(newCurrency, { capabilities });
    expect(till.result.current.error).toBe(sentence);
    expect(till.result.current.discountsRemoved).toEqual({ discount: true, coupons: [] });
  });

  it('DK16 a new currency takes a coupon off, and says so', async () => {
    const codes = tenPercentCodes(), till = open({ discountCodes: codes });
    await till.coupon('spring');
    codes.apply.mockClear();
    till.settings(newCurrency);
    expect(codes.apply).not.toHaveBeenCalled();
    expect(till.result.current.order).toMatchObject({ currency: 'NZD', discounts: [] });
    expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: ['spring'] });
  });

  it('DK17 a second change keeps the notice, and what it removes joins it', async () => {
    const till = open({ discountCodes: tenPercentCodes() });
    till.add();
    till.discount(threeOff);
    till.empty();
    till.settings(newCurrency);
    till.settings({ ...newRates, currency: 'NZD' });
    expect(till.result.current.discountsRemoved).toEqual({ discount: true, coupons: [] });
    await till.coupon('spring');
    till.settings(settings);
    expect(till.result.current.discountsRemoved).toEqual({ discount: true, coupons: ['spring'] });
    await till.coupon('summer');
    await till.coupon('spring');
    till.settings(newCurrency);
    expect(till.result.current.discountsRemoved).toEqual({ discount: true, coupons: ['spring', 'summer'] });
  });

  it('DK18 two coupons come back in their order, and one can be removed', async () => {
    const till = open({ discountCodes: tenPercentCodes() });
    const onSale = () => till.result.current.order.discounts.map(({ couponCode }) => couponCode);
    await till.coupon('summer');
    await till.coupon('spring');
    till.settings(newRates);
    expect(onSale()).toEqual(['summer', 'spring']);
    expect(till.result.current.discountsRemoved).toBeNull();
    act(() => { expect(till.result.current.removeCoupon('summer')).toBeNull(); });
    expect(onSale()).toEqual(['spring']);
  });

  /** A till whose sale lost the coupon `spring` to new tax rates; `lose` does it again on the sale it has then. */
  async function told(overrides: Partial<SaleOptions> = {}) {
    const codes = tenPercentCodes(), till = open({ discountCodes: codes, onSaleCompleted: async () => {}, ...overrides });
    const lose = async (code = 'spring') => {
      codes.supports.mockReturnValue(true);
      await till.coupon(code);
      codes.supports.mockReturnValue(false);
      till.settings(newRates);
      expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: [code] });
    };
    await lose();
    return { ...till, lose };
  }

  it('DK19 the notice stays while the sale goes on, until it is dismissed', async () => {
    const till = await told();
    till.add();
    act(() => { expect(till.result.current.setQuantity(till.result.current.order.lineItems[0].id, 3)).toBeNull(); });
    act(() => { expect(till.result.current.setMeta('', 'x')).toBe(false); });
    expect(till.result.current.error).toBe(META_INVALID);
    till.add();
    expect(till.result.current.error).toBeNull();
    expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: ['spring'] });
    act(() => { till.result.current.dismissDiscountsRemoved(); });
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  it('DK20 a new sale does not have the notice', async () => {
    const till = await told();
    act(() => { till.result.current.newSale(); });
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  it('DK21 the receipt does not have the notice', async () => {
    const till = await told();
    till.add();
    act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 1150 })).not.toBeNull(); });
    expect(till.result.current.discountsRemoved).not.toBeNull();
    await act(async () => { await till.result.current.complete(); });
    expect(till.result.current.stage.kind).toBe('receipt');
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  const spring = { discount: false, coupons: ['spring'] };
  type Till = Pick<ReturnType<typeof open>, 'result'>;
  /** Parks the sale and answers its id. */
  async function park({ result }: Till) {
    const { id } = result.current.order;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    expect(result.current.discountsRemoved).toBeNull();
    return id;
  }
  async function resume({ result }: Till, id: string) {
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.order.id).toBe(id);
  }
  const stored = async (id: string) => JSON.parse((await db.pos_drafts.findOne(id).exec())?.toJSON().data ?? '{}');

  it('DK22 a parked sale comes back with its own notice, not with the one of the sale before it', async () => {
    const till = await told();
    till.add();
    const id = await park(till);
    await till.lose('summer');
    await resume(till, id);
    expect(till.result.current.discountsRemoved).toEqual(spring);
    act(() => { till.result.current.dismissDiscountsRemoved(); });
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  it('DK31 a notice dismissed before the sale was parked does not come back', async () => {
    const till = await told();
    till.add();
    act(() => { till.result.current.dismissDiscountsRemoved(); });
    const id = await park(till);
    expect(await stored(id)).not.toHaveProperty('discountsRemoved');
    await resume(till, id);
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  it('DK32 a sale parked without a notice does not take the one that shows when it is resumed', async () => {
    const till = await told();
    act(() => { expect(till.result.current.newSale()).toBeNull(); });
    till.add();
    const id = await park(till);
    expect(await stored(id)).not.toHaveProperty('discountsRemoved');
    await till.lose();
    await resume(till, id);
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  it('DK33 another cashier who resumes the sale is told, also after it was parked once more', async () => {
    const till = await told();
    till.add();
    const id = await park(till);
    till.unmount();
    const other = open({ cashierRef: 'other@store.test' });
    await resume(other, id);
    expect(other.result.current.discountsRemoved).toEqual(spring);
    await park(other);
    await resume(other, id);
    expect(other.result.current.discountsRemoved).toEqual(spring);
  });

  /** A till in an open session, which keeps a stored copy of the sale on the screen. */
  async function inSession() {
    await db.addCollections({ pos_orders: posOrderCollection() });
    const options: Partial<SaleOptions> = { orders: db.pos_orders, session: { id: 's1', sessions: {} as RegisterSessionCollection } };
    const till = await told(options);
    till.add();
    const { id } = till.result.current.order;
    await waitFor(async () => { expect(await stored(id)).toMatchObject({ live: { sessionId: 's1' }, discountsRemoved: spring }); });
    return { ...till, id, again: () => open(options) };
  }

  it('DK34 the notice is there again when the till is opened again on the same sale', async () => {
    const till = await inSession();
    till.unmount();
    const { result } = till.again();
    await waitFor(() => { expect(result.current.order.id).toBe(till.id); });
    expect(result.current.discountsRemoved).toEqual(spring);
  });

  it('DK35 a notice dismissed on the sale on the screen leaves its stored copy', async () => {
    const till = await inSession();
    act(() => { till.result.current.dismissDiscountsRemoved(); });
    await waitFor(async () => { expect(await stored(till.id)).not.toHaveProperty('discountsRemoved'); });
    expect(await stored(till.id)).toMatchObject({ live: { sessionId: 's1' } });
    till.unmount();
    const { result } = till.again();
    await waitFor(() => { expect(result.current.order.id).toBe(till.id); });
    expect(result.current.discountsRemoved).toBeNull();
  });

  it.each<[string, unknown]>([
    ['a text', 'spring'],
    ['null', null],
    ['no coupons field', { discount: true }],
    ['a discount that is not true or false', { discount: 'yes', coupons: ['spring'] }],
    ['a coupon that is not a text', { discount: true, coupons: [1] }],
    ['nothing named', { discount: false, coupons: [] }],
  ])('DK36 a stored notice that cannot be read is left out and the sale resumes: %s', async (_name, discountsRemoved) => {
    const till = await told();
    till.add();
    const id = await park(till), draft = await db.pos_drafts.findOne(id).exec(true);
    await draft.incrementalPatch({ data: JSON.stringify({ ...await stored(id), discountsRemoved }) });
    await resume(till, id);
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  /** A till that edits the store order 41, which has one shirt on it. */
  function openOrder(overrides: Partial<SaleOptions> = {}) {
    const till = open(overrides);
    till.add();
    const { order } = till.result.current;
    act(() => {
      expect(till.result.current.newSale()).toBeNull();
      expect(till.result.current.openStoreOrder({ ...order, storeOrder: { id: '41', revision: '1' } })).toBeNull();
    });
    expect(till.result.current.order).toMatchObject({ storeOrder: { id: '41' }, totalMinor: 1100 });
    return till;
  }

  it('DK23 the discount of an emptied store order does not go on the sale made then, and is told', () => {
    const till = openOrder();
    till.discount(threeOff);
    till.empty();
    expect(till.result.current.order.discounts).toHaveLength(1);
    till.settings(newRates);
    expect(till.result.current.order.storeOrder).toBeUndefined();
    expect(till.result.current.order.discounts).toEqual([]);
    expect(till.result.current.discountsRemoved).toEqual({ discount: true, coupons: [] });
    till.add();
    expect(till.result.current.order).toMatchObject({ discountMinor: 0, totalMinor: 1150 });
  });

  it('DK24 the coupon of an emptied store order does not go on the sale made then, and is told', async () => {
    const codes = tenPercentCodes(), till = openOrder({ discountCodes: codes });
    await till.coupon('spring');
    till.empty();
    codes.apply.mockClear();
    till.settings(newRates);
    expect(codes.apply).not.toHaveBeenCalled();
    expect(till.result.current.order.storeOrder).toBeUndefined();
    expect(till.result.current.order.discounts).toEqual([]);
    expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: ['spring'] });
  });

  it('DK25 the note and the custom fields of an emptied store order go without a notice', () => {
    const till = openOrder();
    act(() => { till.result.current.setNote('Call when ready'); expect(till.result.current.setMeta('table', '7')).toBe(true); });
    till.empty();
    till.settings(newRates);
    expect(till.result.current.order.storeOrder).toBeUndefined();
    expect(till.result.current.order.note).toBe('');
    expect(till.result.current.order.meta).toBeUndefined();
    expect(till.result.current.discountsRemoved).toBeNull();
  });

  it('DK26 the coupon a reopened refused sale carries goes with it, and is told', async () => {
    // The coupon covers the whole sale: a payment that came with a refused sale stays on it, and the reset would wait for it.
    const taxContext = createTaxContext({ pricesIncludeTax: false, ratesPpm: { default: 100000 } });
    const capabilities = { orderCreate: 13, coupons: true } as const;
    const builder = createOrderBuilder({ currency: 'AUD', taxContext });
    const lineId = builder.addLine({ productId: '10', name: 'Shirt', taxClass: 'standard', unitPrice: { amount: 1000, currency: 'AUD' } });
    builder.setCoupons(['gift'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([['gift', { couponId: 'promo_1', lines: [{ lineId, amountMinor: 1000 }] }]]) });
    const refused = finalizeOrder(builder.getSnapshot(), { capabilities });
    await db.addCollections({ pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
    await db.pos_orders.insert({ ...refused, syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } });
    const id = await reopenRefusedOrder(refused.id, { orders: db.pos_orders, drafts: db.pos_drafts, sessions: db.register_sessions, taxContext, capabilities });

    const till = open();
    till.settings(perOrder);
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    expect(till.result.current.order).toMatchObject({ id, totalMinor: 0, coupons: [{ code: 'gift', carried: true }] });
    till.empty();
    till.settings(perOrderNewRates);
    expect(till.result.current.order.id).not.toBe(id);
    expect(till.result.current.order.coupons).toBeUndefined();
    expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: ['gift'] });
  });

  it('DK27 a coupon still waiting for its price after a paid resume is not put on again, and is told', async () => {
    const settle = () => act(async () => { for (let k = 0; k < 4; k++) await new Promise((resolve) => setTimeout(resolve, 0)); });
    const codes = createStorePricedDiscountCodes({ price: async (_codes, sale) => ({
      priced: new Map([['spring', { couponId: 'promo_1', lines: [{ lineId: sale.order.lineItems[0].id, amountMinor: 100 }] }]]) }) });
    const find = vi.spyOn(codes, 'find'), apply = vi.spyOn(codes, 'apply');
    const till = open({ discountCodes: codes });
    till.settings(perOrder);
    till.add();
    await till.coupon('spring');
    act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 500 })).toEqual(expect.any(String)); });
    const { id, payments: [leg] } = till.result.current.order;
    await act(async () => { expect(await till.result.current.park()).toBeNull(); });
    await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    find.mockClear();
    find.mockResolvedValue({ refusal: 'No connection', transient: true });
    act(() => { expect(till.result.current.voidTender(leg.id)).toBe(true); });
    await settle();
    expect(find).toHaveBeenCalled(); // the price was asked for, and the coupon still waits for it
    expect(till.result.current.error).toContain('No connection');
    till.empty();
    await settle();
    apply.mockClear();
    till.settings(perOrderNewRates);
    expect(till.result.current.order.id).not.toBe(id);
    expect(apply).not.toHaveBeenCalled();
    expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: ['spring'] });
  });

  it('DK28 a store-priced coupon goes, and is told, when the change waited for the last product to be removed', async () => {
    const codes = createStorePricedDiscountCodes({ price: async (_codes, sale) => ({
      priced: new Map([['spring', { couponId: 'promo_1', lines: sale.order.lineItems.map(({ id }) => ({ lineId: id, amountMinor: 100 })) }]]) }) });
    const till = open({ discountCodes: codes });
    till.settings(perOrder);
    till.add();
    await till.coupon('spring');
    const { id } = till.result.current.order;
    till.settings(perOrderNewRates);
    expect(till.result.current.order).toMatchObject({ id, coupons: [{ code: 'spring', discountMinor: 100 }] }); // the change waits
    till.empty();
    expect(till.result.current.order.id).not.toBe(id);
    // The store's price names the removed line, so it cannot be put on the new sale.
    expect(till.result.current.discountsRemoved).toEqual({ discount: false, coupons: ['spring'] });
    till.add();
    expect(till.result.current.order.coupons ?? []).toEqual([]);
    expect(till.result.current.order.totalMinor).toBe(1150);
  });

  it('DK29 a WooCommerce coupon with a minimum spend stays when the change waited for the last product to be removed', async () => {
    const till = open({ discountCodes: createDiscountCodes({ productCategories: async () => new Map(),
      find: async (code) => ({ id: 101, code, discount_type: 'percent', amount: '10', minimum_amount: '5.00' }) }) });
    till.add();
    await till.coupon('spring');
    const { id, totalMinor } = till.result.current.order;
    expect(totalMinor).toBe(990);
    till.settings(newRates);
    expect(till.result.current.order.id).toBe(id); // the change waits
    till.empty();
    expect(till.result.current.order.id).not.toBe(id);
    expect(till.result.current.discountsRemoved).toBeNull();
    till.add();
    expect(till.result.current.order).toMatchObject({ taxMinor: 135, totalMinor: 1035, coupons: [{ code: 'spring', discountMinor: 100 }] });
    act(() => { till.result.current.removeCoupon('spring'); });
    expect(till.result.current.order.totalMinor).toBe(1150);
  });

  it('DK30 one new currency that removes a fixed discount and a coupon names both', async () => {
    const till = open({ discountCodes: tenPercentCodes() });
    till.add();
    till.discount(threeOff);
    await till.coupon('spring');
    till.empty();
    till.settings(newCurrency);
    expect(till.result.current.order).toMatchObject({ currency: 'NZD', discounts: [] });
    expect(till.result.current.discountsRemoved).toEqual({ discount: true, coupons: ['spring'] });
  });
});
