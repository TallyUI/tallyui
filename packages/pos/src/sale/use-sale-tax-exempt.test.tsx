import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings, woocommerceTax } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { couponPricingBasis, createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order } from '../order';
import { patchSale } from '../order/tax-exempt';
import { posOrderCollection, toOrderCreateEnvelope, type PosOrder } from '../pos-order';
import { receiptRounding } from '../receipt/build-receipt-data';
import { taxProviderProps } from '../store-settings';
import { saleTaxContexts, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import { COUPONS_NEED_CONNECTION } from './discount-codes';
import { PARKED_SALE_SETTINGS_CHANGED, PAYMENT_IN_MOTION, SALE_FINISHED, SALE_SAVING, TAX_EXEMPT_CONVERTED_LINE, TAX_EXEMPT_COUPONS, TAX_EXEMPT_LOCKED, TAX_EXEMPT_PAYMENT_TAKEN, TAX_EXEMPT_REMOVED, TAX_EXEMPT_UNAVAILABLE, useSale } from './use-sale';
import { createDiscountCodes } from './woocommerce/discount-codes';
import { TAX_EXEMPT_REASON_LOCKED, TAX_EXEMPT_REASON_NEEDS_TEXT, TAX_EXEMPT_REASON_NOT_EXEMPT, TAX_EXEMPT_REASON_NOT_SENDABLE, TAX_EXEMPT_REASON_REMOVED, TAX_EXEMPT_REASON_REQUIRED, TAX_EXEMPT_REASON_UNAVAILABLE } from './use-sale';

const entries = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency: 'AUD' });
const wooRate = (id: number, country: string, rate: string): woocommerceTax.WooTaxRate => ({
  id, country, state: '', postcode: '', city: '', postcodes: [], cities: [], rate, name: 'GST',
  priority: 1, compound: false, shipping: true, order: id, class: 'standard',
});
const settings: StoreSettings = {
  currency: 'AUD', pricesIncludeTax: false, taxRatesPpm: { default: 100000 },
  taxRates: { standard: [{ id: 1, code: 'AU-GST-1', label: 'GST', rate: '10.0000', priority: 1, compound: false, shipping: true }] },
  taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, taxClassSlugs: ['standard'], shippingTaxClass: 'inherit',
  taxBasedOn: 'shipping', baseTaxAddress: { country: 'AU', state: 'NSW', city: 'Sydney', postcode: '2000' },
  taxRateTable: [wooRate(1, 'AU', '10.0000'), wooRate(2, 'NZ', '15.0000')],
};
type Sale = { current: ReturnType<typeof useSale> };
type SaleOptions = Parameters<typeof useSale>[1];
let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: `saleexempt${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
});
afterEach(async () => { cleanup(); await db.remove(); });

function renderSale(overrides: Partial<SaleOptions> = {}, pricing = settings) {
  function Wrapper({ children }: { children: ReactNode }) {
    return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
  }
  const options: SaleOptions = { registerId: 'register-1', cashierRef: 'cashier@store.test', drafts: db.pos_drafts,
    capabilities: { orderCreate: 12, taxExempt: true, coupons: true }, taxContextFor: saleTaxContexts(pricing, { orderCreateVersion: 8 }), ...overrides };
  return { ...renderHook((opts: SaleOptions) => useSale(pricing, opts), { wrapper: Wrapper, initialProps: options }), options };
}
function add(result: Sale, charges = false) {
  act(() => {
    result.current.add(entries[0], traits);
    if (charges) {
      result.current.addFee({ name: 'Bag', amountMinor: 200 });
      result.current.addShipping({ name: 'Post', amountMinor: 103 });
    }
  });
}
function toggle(result: Sale, on: boolean, accepted = true) {
  act(() => { expect(result.current.setTaxExempt(on)).toBe(accepted); });
}
function takeCash(result: Sale, amountMinor: number) {
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor })).not.toBeNull(); });
}
function money(order: Order) {
  return JSON.parse(JSON.stringify(order, (key, value) => ['id', 'lineId', 'discountId', 'createdAt', 'updatedAt'].includes(key) ? undefined : value));
}

it('S1 exempts every line and charge', () => {
  const { result } = renderSale();
  add(result, true);
  expect(result.current.taxExemptAvailable).toBe(true);
  toggle(result, true);
  expect(result.current.taxExempt).toBe(true);
  const { order } = result.current;
  expect(order.taxMinor).toBe(0);
  expect(order.totalMinor).toBe(1000 + 200 + 103);
  expect([...order.lineItems, ...order.fees!, ...order.shipping!].map(row => row.taxMicros)).toEqual(['0', '0', '0']);
});

it('S2 turning exemption off restores the never-exempt cart, including charges', () => {
  const { result } = renderSale(), plain = renderSale().result;
  add(result, true); add(plain, true);
  toggle(result, true); toggle(result, false);
  expect(result.current.taxExempt).toBe(false);
  expect(money(result.current.order)).toEqual(money(plain.current.order));
});

it('S3 refuses exemption without the capability and leaves the order alone', () => {
  const { result } = renderSale({ capabilities: { orderCreate: 12 } });
  add(result);
  const before = result.current.order;
  expect(result.current.taxExemptAvailable).toBe(false);
  toggle(result, true, false);
  expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
  expect(result.current.order).toBe(before);
});

it('S4 refuses exemption on a prices-include-tax store', () => {
  const { result } = renderSale({}, { ...settings, pricesIncludeTax: true });
  add(result);
  expect(result.current.taxExemptAvailable).toBe(false);
  toggle(result, true, false);
  expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
});

it('S5 captured cash prevents turning exemption on', () => {
  const { result } = renderSale();
  add(result); takeCash(result, 500);
  const total = result.current.order.totalMinor;
  toggle(result, true, false);
  expect(result.current.error).toBe(TAX_EXEMPT_PAYMENT_TAKEN);
  expect(result.current.order.totalMinor).toBe(total);
});

it('S6 turning exemption off after a cash leg raises the due and keeps the tender open', async () => {
  const { result } = renderSale();
  add(result, true);
  // Exempt: 1000 + 200 + 103 = 1303. GST: 100 + 20 + 10 = 130, so taxed = 1433.
  // After 500 cash the due is 1303 - 500 = 803 exempt, or 1433 - 500 = 933 taxed.
  expect(result.current.order.totalMinor).toBe(1433);
  toggle(result, true);
  act(() => result.current.startTender('cash'));
  takeCash(result, 500);
  expect(result.current.order.totalMinor).toBe(1303);
  expect(result.current.order.balanceDueMinor).toBe(803);
  toggle(result, false);
  expect(result.current.order.totalMinor).toBe(1433);
  expect(result.current.order.balanceDueMinor).toBe(933);
  await act(() => result.current.complete());
  expect(result.current.error).toBe('finalize: underpaid');
  expect(result.current.stage).toEqual({ kind: 'tender', method: 'cash' });
});

it('S7 a card leg in motion prevents turning exemption off', () => {
  const { result } = renderSale();
  add(result); toggle(result, true);
  act(() => { expect(result.current.addTender({ method: 'external', amountMinor: 500, status: 'pending' })).not.toBeNull(); });
  toggle(result, false, false);
  expect(result.current.error).toBe(PAYMENT_IN_MOTION);
  expect(result.current.taxExempt).toBe(true);
});

it('S8 refuses changes on the receipt', async () => {
  const { result } = renderSale();
  add(result); toggle(result, true); takeCash(result, 1000);
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('receipt');
  toggle(result, false, false);
  expect(result.current.error).toBe(SALE_FINISHED);
});

it('S9 a new sale does not inherit exemption', () => {
  const { result } = renderSale();
  add(result); toggle(result, true);
  act(() => result.current.newSale());
  expect(result.current.taxExempt).toBe(false);
});

it.each([['S10', true], ['S11', false]] as const)('%s resumes a partly paid exempt sale with capability = %s', async (_, available) => {
  const { result, rerender, options } = renderSale(), plain = renderSale().result;
  add(plain, true); takeCash(plain, 300);
  const controlId = plain.current.order.id;
  await act(async () => { expect(await plain.current.park()).toBeNull(); });
  await act(async () => { expect(await plain.current.resume(controlId)).toBeNull(); });
  add(result, true); toggle(result, true); takeCash(result, 300);
  const parked = result.current.order;
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  if (!available) rerender({ ...options, capabilities: { orderCreate: 12 } });
  await act(async () => { expect(await result.current.resume(parked.id)).toBe(available ? null : PARKED_SALE_SETTINGS_CHANGED); });
  if (!available) return expect(result.current.order).toMatchObject({ lineItems: [], payments: [] }); // #3203: it would be taxed, so it stays parked.
  expect(result.current.order.payments).toEqual(parked.payments);
  expect(result.current.taxExempt).toBe(true);
  expect(result.current.order.totalMinor).toBe(parked.totalMinor);
  toggle(result, false);
  expect(result.current.order.totalMinor).toBe(plain.current.order.totalMinor);
});

it('S12 a new customer re-taxes the twin at the NZ rate', () => {
  const { result } = renderSale();
  act(() => result.current.setCustomer({ id: '9', name: 'Matt', shipping: { country: 'AU' } }));
  add(result);
  expect(result.current.order.taxMinor).toBe(100);
  toggle(result, true);
  act(() => result.current.setCustomer({ id: '10', name: 'Ann', shipping: { country: 'NZ' } }));
  expect(result.current.taxExempt).toBe(true);
  expect(result.current.order.taxMinor).toBe(0);
  expect(result.current.order.exemptedFrom?.customer?.id).toBe('10');
  toggle(result, false);
  expect(result.current.order.taxMinor).toBe(150);
});

it('S13 Woo prices the code against the taxed twin and only hides its tax while exempt', async () => {
  const discountCodes = createDiscountCodes({ find: async code => ({ id: 101, code, discount_type: 'percent', amount: '10' }),
    productCategories: async () => new Map() });
  const apply = vi.spyOn(discountCodes, 'apply');
  const { result } = renderSale({ discountCodes, capabilities: { orderCreate: 12, taxExempt: true, coupons: true, taxExemptCoupons: true } }), plain = renderSale({ discountCodes }).result;
  add(result); add(plain); toggle(result, true);
  const twin = result.current.order.exemptedFrom;
  await act(async () => { expect(await result.current.applyCoupon('ten')).toBeNull(); });
  expect(apply.mock.calls[0][1].order).toBe(twin);
  expect(result.current.order.coupons?.map(coupon => coupon.discountTaxMinor)).toEqual([0]);
  await act(async () => { expect(await plain.current.applyCoupon('ten')).toBeNull(); });
  toggle(result, false);
  expect(result.current.order.coupons?.[0].discountTaxMinor).toBe(10);
  expect(money(result.current.order)).toEqual(money(plain.current.order));
});

it('S14 a reopened store order cannot take exemption', () => {
  const { result, options } = renderSale();
  const builder = createOrderBuilder({ currency: 'AUD', taxContext: options.taxContextFor!(null).taxContext, storeOrder: { id: '41', revision: '1' } });
  builder.addLine({ productId: '10', name: 'Shirt', storeLineId: '7', unitPrice: { amount: 1000, currency: 'AUD' } });
  act(() => { expect(result.current.openStoreOrder(builder.getSnapshot())).toBeNull(); });
  expect(result.current.taxExemptAvailable).toBe(false);
  toggle(result, true, false);
  expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
});

it('S15 patchSale patches both views without creating a twin on a plain sale', () => {
  const builder = createOrderBuilder({ currency: 'AUD', taxContext: saleTaxContexts(settings)(null).taxContext });
  const patch = { couponPricesStale: true } as const;
  const plain = patchSale(builder.getSnapshot(), patch);
  expect(plain).toMatchObject(patch);
  expect(plain).not.toHaveProperty('exemptedFrom');
  builder.setTaxExempt(true);
  expect(patchSale(builder.getSnapshot(), patch)).toMatchObject({ ...patch, exemptedFrom: patch });
});

it('S16 refuses exemption on an after-close sale with no payment', async () => {
  const { result, options } = renderSale();
  const builder = createOrderBuilder({ currency: 'AUD', taxContext: options.taxContextFor!(null).taxContext,
    afterClose: { sessionId: 'closed-session', createdAt: '2026-11-20T09:00:00.000Z', registerId: 'register-0', payments: [], taxMinor: 0, fees: [], shipping: [] } });
  builder.addLine({ productId: 'gift', variantId: 'free', name: 'Gift', unitPrice: { amount: 0, currency: 'AUD' } });
  await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  await act(async () => { expect(await result.current.resume(builder.getSnapshot().id)).toBeNull(); });
  toggle(result, true, false);
  expect(result.current.error).toBe(TAX_EXEMPT_LOCKED);
  expect(result.current.taxExempt).toBe(false);
});

it('S17 refuses exemption when an unpaid sale carries a coupon', async () => {
  const { result, options } = renderSale();
  const builder = createOrderBuilder({ currency: 'AUD', taxContext: options.taxContextFor!(null).taxContext });
  const lineId = builder.addLine({ productId: '10', name: 'Shirt', unitPrice: { amount: 1000, currency: 'AUD' } });
  const code = 'refused-save';
  builder.setCoupons([code], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([[code, { couponId: 'promo_1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  await act(async () => { expect(await result.current.resume(builder.getSnapshot().id)).toBeNull(); });
  toggle(result, true, false);
  expect(result.current.error).toBe(TAX_EXEMPT_LOCKED);
});

it('S18 keeps the exempt draft unchanged when an edit during resume without the capability is refused', async () => {
  const { result, rerender, options } = renderSale();
  add(result); toggle(result, true);
  const before = result.current.order;
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  rerender({ ...options, capabilities: { orderCreate: 12, coupons: true } });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const findOne = db.pos_drafts.findOne.bind(db.pos_drafts);
  vi.spyOn(db.pos_drafts, 'findOne').mockImplementationOnce(((id: string) => {
    const query = findOne(id);
    const exec = query.exec.bind(query);
    query.exec = (async () => { await gate; return exec(); }) as typeof query.exec;
    return query;
  }) as typeof findOne);
  let resuming!: Promise<string | null>;
  act(() => { resuming = result.current.resume(before.id); });
  const held = result.current.order;
  act(() => { expect(result.current.add(entries[0], traits)).toBe(SALE_SAVING); });
  expect(result.current.order).toBe(held);
  const [draft] = await db.pos_drafts.find().exec();
  expect(JSON.parse(draft!.toJSON().data)).toMatchObject({ taxExempt: true, exemptedFrom: expect.any(Object) });
  expect(JSON.parse(draft!.toJSON().data)).toEqual({ ...JSON.parse(JSON.stringify(before)), parkedBy: 'cashier@store.test' });
  await act(async () => { release(); expect(await resuming).toBeNull(); });
  expect(result.current.taxExempt).toBe(false);
  expect(await db.pos_drafts.findOne(before.id).exec()).toBeNull();
});

it('S19 restores the same coupon and order tax after a stale park as a never-exempt sale', async () => {
  const discountCodes = createDiscountCodes({ find: async code => ({ id: 101, code, discount_type: 'percent', amount: '10' }),
    productCategories: async () => new Map() });
  const figures = [];
  for (const exempt of [false, true]) {
    const { result } = renderSale({ discountCodes, ...(exempt ? { capabilities: { orderCreate: 12, taxExempt: true, coupons: true, taxExemptCoupons: true } } : {}) });
    add(result);
    if (exempt) toggle(result, true);
    await act(async () => { expect(await result.current.applyCoupon('ten')).toBeNull(); });
    takeCash(result, 500);
    const id = result.current.order.id;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    const find = vi.spyOn(discountCodes, 'find').mockResolvedValue({ refusal: COUPONS_NEED_CONNECTION, transient: true });
    await act(async () => { expect(result.current.voidTender(result.current.order.payments[0].id)).toBe(true); });
    expect(find).toHaveBeenCalled();
    expect(result.current.order.coupons?.length ?? 0).toBe(0);
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    const draft = await db.pos_drafts.findOne(id).exec();
    const parked: Order = JSON.parse(draft!.toJSON().data);
    expect(exempt ? parked.exemptedFrom : parked).toMatchObject({ couponPricesStale: true, coupons: [{ code: 'ten', discountTaxMinor: 10 }] });
    find.mockRestore();
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    if (exempt) toggle(result, false);
    figures.push([result.current.order.coupons![0].discountTaxMinor, result.current.order.taxMinor]);
  }
  expect(figures[1]).toEqual(figures[0]);
});

it.each(['C1', 'C2', 'C3', 'C4'])('%s gates coupons at the switch and before lookup', async row => {
  const supported = row === 'C2' || row === 'C4';
  const discountCodes = createDiscountCodes({ find: async code => ({ id: 101, code, discount_type: 'percent', amount: '10' }),
    productCategories: async () => new Map() });
  const find = vi.spyOn(discountCodes, 'find');
  const { result } = renderSale({ discountCodes, ...(supported ? { capabilities: { orderCreate: 12, taxExempt: true, coupons: true, taxExemptCoupons: true } } : {}) });
  add(result);
  if (row === 'C1' || row === 'C2') {
    await act(async () => { expect(await result.current.applyCoupon('ten')).toBeNull(); });
    toggle(result, true, supported);
    expect(result.current.taxExempt).toBe(supported);
    expect(result.current.error).toBe(supported ? null : TAX_EXEMPT_COUPONS);
  } else {
    toggle(result, true);
    await act(async () => { expect(await result.current.applyCoupon('ten')).toBe(supported ? null : TAX_EXEMPT_COUPONS); });
    if (!supported) {
      expect(find).not.toHaveBeenCalled();
      expect(result.current.order.coupons ?? []).toEqual([]);
    }
  }
  if (supported) expect(result.current.order.coupons).toMatchObject([{ code: 'ten', discountTaxMinor: 0 }]);
});

it.each(['C10', 'C11'])('%s checks exemption again after coupon lookup', async row => {
  const supported = row === 'C11';
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const discountCodes = createDiscountCodes({ find: async code => {
    await gate;
    return { id: 101, code, discount_type: 'percent', amount: '10' };
  }, productCategories: async () => new Map() });
  const { result } = renderSale({ discountCodes, ...(supported ? { capabilities: { orderCreate: 12, taxExempt: true, coupons: true, taxExemptCoupons: true } } : {}) });
  add(result);
  let applying!: Promise<string | null>;
  act(() => { applying = result.current.applyCoupon('ten'); });
  toggle(result, true);
  await act(async () => { release(); expect(await applying).toBe(supported ? null : TAX_EXEMPT_COUPONS); });
  expect(result.current.taxExempt).toBe(true);
  if (supported) expect(result.current.order.coupons).toMatchObject([{ code: 'ten', discountTaxMinor: 0 }]);
  else expect(result.current.order.coupons ?? []).toEqual([]);
});

it.each(['C5', 'C9'])('%s keeps the exempt coupon sale open if the capability drops', async row => {
  const discountCodes = createDiscountCodes({ find: async code => ({ id: 101, code, discount_type: 'percent', amount: '10' }),
    productCategories: async () => new Map() });
  const onSaleCompleted = vi.fn(), capabilities = { orderCreate: 12, taxExempt: true, coupons: true };
  const { result, rerender, options } = renderSale({ discountCodes, onSaleCompleted, capabilities: { ...capabilities, taxExemptCoupons: true } });
  add(result); toggle(result, true);
  await act(async () => { expect(await result.current.applyCoupon('ten')).toBeNull(); });
  const id = result.current.order.id;
  if (row === 'C9') await act(async () => { expect(await result.current.park()).toBeNull(); });
  rerender({ ...options, capabilities });
  if (row === 'C9') await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
  expect(result.current.taxExempt).toBe(true);
  expect(result.current.order.coupons).toMatchObject([{ code: 'ten', discountTaxMinor: 0 }]);
  takeCash(result, result.current.order.totalMinor);
  const order = result.current.order, stage = result.current.stage;
  await act(() => result.current.complete());
  expect(result.current.error).toBe('finalize: a tax-exempt sale with a coupon needs a store whose connector declares the taxExemptCoupons capability');
  expect(result.current.stage).toBe(stage);
  expect(result.current.order).toBe(order);
  expect(onSaleCompleted).not.toHaveBeenCalled();
});

it('S20 turning exemption off is a no-op on a non-exempt sale carrying a coupon', async () => {
  const { result, options } = renderSale();
  const builder = createOrderBuilder({ currency: 'AUD', taxContext: options.taxContextFor!(null).taxContext });
  const lineId = builder.addLine({ productId: '10', name: 'Shirt', unitPrice: { amount: 1000, currency: 'AUD' } });
  const code = 'refused-save';
  builder.setCoupons([code], { kind: 'store-priced', carried: true, basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([[code, { couponId: 'promo_1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  await act(async () => { expect(await result.current.resume(builder.getSnapshot().id)).toBeNull(); });
  const before = result.current.order;
  toggle(result, false);
  expect(result.current.error).toBeNull();
  expect(result.current.order).toBe(before);
});

it('S21 refuses to turn exemption off while a save is in flight', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { result } = renderSale({ onSaleCompleted: () => gate });
  add(result); toggle(result, true); takeCash(result, result.current.order.totalMinor);
  let completion!: Promise<void>;
  act(() => { completion = result.current.complete(); });
  toggle(result, false, false);
  expect(result.current.error).toBe(SALE_SAVING);
  expect(result.current.taxExempt).toBe(true);
  await act(async () => { release(); await completion; });
});

// Net 502 + 501 = 1003; line GST rounds to 50 + 50, so taxed total = 1103.
// Exempt pick: 502 rounds to 500; first entry = 500 - 502 = -2.
// After off: due = 1103 - 2 - 500 = 601; removing the prior entry gives 603 unrounded.
// Settle: 603 rounds to 605; second entry = 605 - 601 = +4.
// Receipt: -2 + 4 = +2; total = 1105, the same as rounding 1103 once.
it('S22 sums opposite per-leg roundings on the receipt after exemption is turned off', () => {
  const options = { capabilities: { orderCreate: 12, taxExempt: true, cashRounding: true } };
  const { result } = renderSale(options), plain = renderSale(options).result;
  const items = catalogueEntries([{ id: 1, name: 'First', price: '5.02' }, { id: 2, name: 'Second', price: '5.01' }], traits, { currency: 'AUD' });
  for (const sale of [result, plain]) act(() => { for (const item of items) sale.current.add(item, traits); });
  const rounding = { incrementMinor: 5, mode: 'nearest' } as const;
  expect(result.current.order.totalMinor).toBe(1103);
  toggle(result, true);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 502, tenderedMinor: 500,
    units: { [result.current.order.lineItems[0].id]: 1 }, rounding })).not.toBeNull(); });
  expect(result.current.order.cashRoundings?.map(entry => entry.minor)).toEqual([-2]);
  toggle(result, false);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 605, rounding })).not.toBeNull(); });
  const { order } = result.current;
  expect(order.payments.map(leg => leg.amountMinor)).toEqual([500, 605]);
  expect(order.cashRoundings?.map(entry => entry.minor)).toEqual([-2, 4]);
  expect(order.totalMinor).toBe(1105);
  expect(order.balanceDueMinor).toBe(0);
  expect(receiptRounding(order)).toEqual({ rounding: { name: 'Rounding', amountMinor: 2 } });
  act(() => { expect(plain.current.addTender({ method: 'cash', amountMinor: 1105, rounding })).not.toBeNull(); });
  expect(plain.current.order.payments.map(leg => leg.amountMinor)).toEqual([1105]);
  expect(plain.current.order.totalMinor).toBe(order.totalMinor);
});

const converted = { ...entries[0], variant: { ...entries[0].variant,
  prices: entries[0].variant.prices.map(price => ({ ...price, taxInclusive: true })) } };

it('S23 refuses exemption without changing an order containing a converted line', () => {
  const { result } = renderSale();
  act(() => { result.current.add(converted, traits); });
  const before = result.current.order;
  expect(before.lineItems[0].priceTaxModeConverted).toBe('inclusive-to-exclusive');
  toggle(result, true, false);
  expect(result.current.error).toBe(TAX_EXEMPT_CONVERTED_LINE);
  expect(result.current.taxExempt).toBe(false);
  expect(result.current.order).toBe(before);
});

it('S24 refuses a converted catalogue line without changing an exempt order', () => {
  const { result } = renderSale();
  toggle(result, true);
  const before = result.current.order;
  act(() => { expect(result.current.add(converted, traits)).toBe(TAX_EXEMPT_CONVERTED_LINE); });
  expect(result.current.error).toBe(TAX_EXEMPT_CONVERTED_LINE);
  expect(result.current.order).toBe(before);
  toggle(result, false);
  expect(result.current.error).toBeNull();
});

const optionalReason = { taxExempt: true, taxExemptReason: 'optional', orderCreate: 13 } as const;
const reason = { text: 'Charity', certificateId: 'ST5-0042' };

function setReason(sale: Sale, input: Parameters<Sale['current']['setTaxExemptReason']>[0], refusal?: string) {
  const before = sale.current.order;
  act(() => { expect(sale.current.setTaxExemptReason(input)).toBe(refusal === undefined); });
  if (refusal) {
    expect(sale.current.error).toBe(refusal);
    expect(sale.current.order).toBe(before);
  }
}

it('stores an optional reason on completion without changing the note, and refuses edits on the receipt', async () => {
  const { pos_orders } = await db.addCollections({ pos_orders: posOrderCollection() });
  const { result } = renderSale({ capabilities: optionalReason, onSaleCompleted: async order => { await pos_orders.insert(order); } });
  add(result); toggle(result, true);
  act(() => result.current.setNote('Collect at counter'));
  setReason(result, { ...reason, text: ' Charity ' });
  expect(result.current.taxExemptReason).toStrictEqual(reason);
  expect(result.current.taxExemptReasonMode).toBe('optional');
  expect(result.current.taxExemptReasonSent).toBe(true);
  expect(result.current.taxExemptReasonMissing).toBe(false);
  takeCash(result, result.current.order.totalMinor);
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('receipt');
  expect((await pos_orders.findOne().exec())?.toJSON()).toMatchObject({ taxExemptReason: reason, note: 'Collect at counter' });
  setReason(result, null, SALE_FINISHED);
});

it('refuses a reason without exemption, text or a reason capability', () => {
  const { result, rerender, options } = renderSale({ capabilities: optionalReason });
  setReason(result, reason, TAX_EXEMPT_REASON_NOT_EXEMPT);
  toggle(result, true);
  setReason(result, { certificateId: reason.certificateId }, TAX_EXEMPT_REASON_NEEDS_TEXT);
  setReason(result, reason);
  expect(result.current.error).toBeNull();
  rerender({ ...options, capabilities: { taxExempt: true, orderCreate: 13 } });
  expect(result.current.taxExemptReasonMode).toBeNull();
  setReason(result, reason, TAX_EXEMPT_REASON_UNAVAILABLE);
  setReason(result, null);
  expect(result.current.error).toBeNull();
});

it('refuses a reason change once a payment is captured or in motion', () => {
  const { result } = renderSale({ capabilities: optionalReason });
  add(result); toggle(result, true);
  act(() => result.current.startTender('cash'));
  expect(result.current.stage.kind).toBe('tender');
  setReason(result, reason);
  expect(result.current.taxExemptReason).toStrictEqual(reason);
  takeCash(result, 300);
  expect(result.current.stage.kind).toBe('tender');
  expect(result.current.order.paidMinor).toBe(300);
  setReason(result, null, TAX_EXEMPT_REASON_LOCKED);
  act(() => result.current.cancelTender());
  expect(result.current.stage.kind).toBe('cart');
  expect(result.current.order.paidMinor).toBe(300);
  setReason(result, null, TAX_EXEMPT_REASON_LOCKED);
  expect(result.current.taxExemptReason).toStrictEqual(reason);

  const { result: pending } = renderSale({ capabilities: optionalReason });
  add(pending); toggle(pending, true);
  act(() => pending.current.startTender('cash'));
  act(() => { expect(pending.current.addTender({ method: 'external', amountMinor: 500, status: 'pending' })).not.toBeNull(); });
  expect(pending.current.stage.kind).toBe('tender');
  expect(pending.current.order.paidMinor).toBe(0);
  setReason(pending, reason, TAX_EXEMPT_REASON_LOCKED);
});

it('C4/C5 reports that a reason can be sent until a replay coupon is added', async () => {
  const discountCodes = createDiscountCodes({ find: async code => ({ id: 101, code, discount_type: 'percent', amount: '10' }),
    productCategories: async () => new Map() });
  const { result } = renderSale({ discountCodes, capabilities: { ...optionalReason, coupons: true, taxExemptCoupons: true } });
  add(result); toggle(result, true); setReason(result, reason);
  expect(result.current.taxExemptReasonSent).toBe(true);
  await act(async () => { expect(await result.current.applyCoupon('ten')).toBeNull(); });
  expect(result.current.order.coupons![0]).not.toHaveProperty('lines');
  expect(result.current.taxExemptReasonSent).toBe(false);
});

it('reports a missing required reason and gates sending and exemption by order.create version', () => {
  const required = { ...optionalReason, taxExemptReason: 'required' } as const;
  const { result, rerender, options } = renderSale({ capabilities: required });
  toggle(result, true);
  expect(result.current.taxExemptReasonMode).toBe('required');
  expect(result.current.taxExemptReasonMissing).toBe(true);
  setReason(result, reason);
  expect(result.current.taxExemptReasonMissing).toBe(false);
  toggle(result, false);
  rerender({ ...options, capabilities: { ...optionalReason, orderCreate: 12 } });
  expect(result.current.taxExemptReasonSent).toBe(false);
  rerender({ ...options, capabilities: { ...required, orderCreate: 12 } });
  expect(result.current.taxExemptAvailable).toBe(false);
  toggle(result, true, false);
  expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
});

it.each([optionalReason, { taxExempt: true, orderCreate: 13 }, { taxExempt: true, taxExemptReason: 'required', orderCreate: 12 }] as const)(
  'resumes the reason according to current capabilities: %j', async capabilities => {
    const { result, rerender, options } = renderSale({ capabilities: optionalReason });
    add(result); toggle(result, true); setReason(result, reason);
    const id = result.current.order.id;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    rerender({ ...options, capabilities });
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.taxExempt).toBe(capabilities.orderCreate === 13);
    expect(result.current.taxExemptReason).toStrictEqual(capabilities === optionalReason ? reason : null);
    expect(result.current.error).toBe(capabilities === optionalReason ? null : capabilities.orderCreate === 12 ? TAX_EXEMPT_REMOVED : TAX_EXEMPT_REASON_REMOVED);
  });

const required = { ...optionalReason, taxExemptReason: 'required' } as const;

it('F5 an exemption switched on after Pay takes its required reason in tender and completes', async () => {
  const { pos_orders } = await db.addCollections({ pos_orders: posOrderCollection() });
  const { result } = renderSale({ capabilities: required, onSaleCompleted: async order => { await pos_orders.insert(order); } });
  add(result);
  act(() => result.current.startTender('cash'));
  expect(result.current.stage.kind).toBe('tender');
  toggle(result, true);
  expect(result.current.taxExemptReasonMissing).toBe(true);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: result.current.order.totalMinor })).toBeNull(); });
  expect(result.current.error).toBe(TAX_EXEMPT_REASON_REQUIRED);
  setReason(result, reason);
  expect(result.current.error).toBeNull();
  takeCash(result, result.current.order.totalMinor);
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('receipt');
  expect((await pos_orders.findOne().exec())?.toJSON()).toMatchObject({ taxExempt: true, taxMinor: 0, taxExemptReason: reason });
});

it('B1a refuses to start a cash or external tender until the required reason is added', () => {
  const { result } = renderSale({ capabilities: required });
  add(result); toggle(result, true);
  for (const method of ['cash', 'external'] as const) {
    act(() => result.current.startTender(method));
    expect(result.current.stage.kind).toBe('cart');
    expect(result.current.order.paidMinor).toBe(0);
    expect(result.current.error).toBe(TAX_EXEMPT_REASON_REQUIRED);
  }
  setReason(result, reason);
  expect(result.current.error).toBeNull();
  act(() => result.current.startTender('cash'));
  expect(result.current.stage.kind).toBe('tender');
});

it('B1b refuses to set a tender without the required reason but allows clearing', () => {
  const { result } = renderSale({ capabilities: required });
  add(result); toggle(result, true);
  act(() => result.current.setTender({ method: 'cash', amountMinor: 100 }));
  expect(result.current.order.payments).toHaveLength(0);
  expect(result.current.error).toBe(TAX_EXEMPT_REASON_REQUIRED);
  act(() => result.current.setTender(null));
  expect(result.current.error).toBeNull();
});

it('B1c refuses to add a cash payment directly from the cart without the required reason', () => {
  const { result } = renderSale({ capabilities: required });
  add(result); toggle(result, true);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 100 })).toBeNull(); });
  expect(result.current.order.paidMinor).toBe(0);
  expect(result.current.error).toBe(TAX_EXEMPT_REASON_REQUIRED);
});

it('B1d refuses to start a tender when a replay coupon cannot carry the required reason', async () => {
  const discountCodes = createDiscountCodes({ find: async code => ({ id: 101, code, discount_type: 'percent', amount: '10' }),
    productCategories: async () => new Map() });
  const { result } = renderSale({ discountCodes, capabilities: { ...required, coupons: true, taxExemptCoupons: true } });
  add(result); toggle(result, true); setReason(result, reason);
  await act(async () => { expect(await result.current.applyCoupon('ten')).toBeNull(); });
  expect(result.current.order.coupons![0]).not.toHaveProperty('lines');
  act(() => result.current.startTender('cash'));
  expect(result.current.stage.kind).toBe('cart');
  expect(result.current.order.paidMinor).toBe(0);
  expect(result.current.error).toBe(TAX_EXEMPT_REASON_NOT_SENDABLE);
  toggle(result, false);
  expect(result.current.error).toBeNull();
});

it.each([
  [required, true, true],
  [required, false, false],
  [optionalReason, true, false],
  [{ taxExempt: true, orderCreate: 13 }, true, false],
] as const)('B1e accepts payment for %j, exempt=%s, reason=%s', (capabilities, exempt, withReason) => {
  const { result } = renderSale({ capabilities });
  add(result);
  if (exempt) toggle(result, true);
  if (withReason) setReason(result, reason);
  act(() => result.current.startTender('cash'));
  expect(result.current.stage.kind).toBe('tender');
  takeCash(result, result.current.order.totalMinor);
  expect(result.current.order.paidMinor).toBe(result.current.order.totalMinor);
  expect(result.current.error).toBeNull();
});

it('G1: an exempt sale whose store drops the capability starts no tender until exemption is turned off', () => {
  const gone = { orderCreate: 12, coupons: true };
  const { result, rerender, options } = renderSale();
  add(result); toggle(result, true);
  rerender({ ...options, capabilities: gone });
  for (const method of ['cash', 'external'] as const) {
    act(() => result.current.startTender(method));
    expect(result.current.stage.kind).toBe('cart');
    expect(result.current.order.paidMinor).toBe(0);
    expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
  }
  toggle(result, false);
  expect(result.current.taxExempt).toBe(false);
  act(() => result.current.startTender('cash'));
  expect(result.current.stage.kind).toBe('tender');
});

it('G2: setTender is refused on an exempt sale without the capability, and clearing is allowed', () => {
  const gone = { orderCreate: 12, coupons: true };
  const { result, rerender, options } = renderSale();
  add(result); toggle(result, true);
  rerender({ ...options, capabilities: gone });
  act(() => result.current.setTender({ method: 'cash', amountMinor: 100 }));
  expect(result.current.order.payments).toHaveLength(0);
  expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
  act(() => result.current.setTender(null));
  expect(result.current.error).toBeNull();
});

it('G3: addTender is refused from the cart and mid-tender once the capability drops', () => {
  const gone = { orderCreate: 12, coupons: true };
  const { result, rerender, options } = renderSale();
  add(result); toggle(result, true);
  rerender({ ...options, capabilities: gone });
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 100 })).toBeNull(); });
  expect(result.current.order.paidMinor).toBe(0);
  expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);

  const mid = renderSale();
  add(mid.result); toggle(mid.result, true);
  act(() => mid.result.current.startTender('cash'));
  expect(mid.result.current.stage.kind).toBe('tender');
  mid.rerender({ ...mid.options, capabilities: gone });
  act(() => { expect(mid.result.current.addTender({ method: 'cash', amountMinor: mid.result.current.order.totalMinor })).toBeNull(); });
  expect(mid.result.current.order.paidMinor).toBe(0);
  expect(mid.result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
});

it('G4: when the capability returns the exempt sale pays and completes, and a taxed sale pays without it', async () => {
  const gone = { orderCreate: 12, coupons: true };
  const { pos_orders } = await db.addCollections({ pos_orders: posOrderCollection() });
  const { result, rerender, options } = renderSale({ onSaleCompleted: async order => { await pos_orders.insert(order); } });
  add(result); toggle(result, true);
  rerender({ ...options, capabilities: gone });
  act(() => result.current.startTender('cash'));
  expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
  rerender({ ...options, capabilities: options.capabilities });
  act(() => result.current.startTender('cash'));
  expect(result.current.stage.kind).toBe('tender');
  takeCash(result, result.current.order.totalMinor);
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('receipt');
  expect((await pos_orders.findOne().exec())?.toJSON()).toMatchObject({ taxExempt: true, taxMinor: 0 });

  const { result: taxed } = renderSale({ capabilities: gone });
  add(taxed);
  act(() => taxed.current.startTender('cash'));
  takeCash(taxed, taxed.current.order.totalMinor);
  expect(taxed.current.order.paidMinor).toBe(taxed.current.order.totalMinor);
  expect(taxed.current.error).toBeNull();
});

it('G5: a capability that drops while the tender gate runs still refuses the tender', async () => {
  let resolve!: (answer: string | null) => void;
  const answer = new Promise<string | null>((done) => { resolve = done; });
  const tenderGate = vi.fn(() => answer);
  const { result, rerender, options } = renderSale({ tenderGate });
  add(result); toggle(result, true);
  await act(async () => { result.current.startTender('external'); });
  rerender({ ...options, capabilities: { orderCreate: 12, coupons: true } });
  await act(async () => { resolve(null); });
  expect(tenderGate).toHaveBeenCalledTimes(1);
  expect(result.current.stage.kind).toBe('cart');
  expect(result.current.order.payments).toHaveLength(0);
  expect(result.current.error).toBe(TAX_EXEMPT_UNAVAILABLE);
});

it('w13: the till never stores or sends a reason on Woo at cap 13', async () => {
  const { pos_orders } = await db.addCollections({ pos_orders: posOrderCollection() });
  let completed: PosOrder | undefined;
  // readWooCapabilities on stock WCPOS 2.0.7, exclusive prices: order.create 13, taxExempt, no taxExemptReason (desk ruling, 3 Dec 2026).
  const woo = { orderCreate: 13, taxExempt: true };
  const { result } = renderSale({ capabilities: woo, onSaleCompleted: async order => { completed = order; await pos_orders.insert(order); } });
  add(result); toggle(result, true);
  setReason(result, { text: 'Diplomatic mission' }, TAX_EXEMPT_REASON_UNAVAILABLE);
  takeCash(result, result.current.order.totalMinor);
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('receipt');
  expect((await pos_orders.findOne().exec())?.toJSON()).not.toHaveProperty('taxExemptReason');
  const sent = toOrderCreateEnvelope(completed!, 'd', 1, { maxVersion: 13 });
  expect(sent.version).toBeLessThan(13);
  expect(sent.payload).toHaveProperty('taxExempt', true);
  expect(sent.payload).not.toHaveProperty('taxExemptReason');
});

describe('new store settings while an exempt sale has no products yet (#3611)', () => {
  const newRates: StoreSettings = { ...settings, taxRateTable: [wooRate(1, 'AU', '15.0000'), wooRate(2, 'NZ', '15.0000')] };
  const taxFor = (pricing: StoreSettings) => saleTaxContexts(pricing, { orderCreateVersion: 8 });
  /** An empty sale marked exempt, with or without a reason; `to` gives it other settings and options. */
  function emptyExempt(overrides: Partial<SaleOptions> = {}, why: typeof reason | null = reason) {
    let pricing = settings;
    function Wrapper({ children }: { children: ReactNode }) {
      return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
    }
    const options: SaleOptions = { registerId: 'register-1', cashierRef: 'cashier@store.test', drafts: db.pos_drafts,
      capabilities: optionalReason, taxContextFor: taxFor(settings), ...overrides };
    const { result, rerender } = renderHook((opts: SaleOptions) => useSale(pricing, opts), { wrapper: Wrapper, initialProps: options });
    toggle(result, true);
    if (why) setReason(result, why);
    const id = result.current.order.id;
    return { result, id, to(next: StoreSettings, changed: Partial<SaleOptions> = {}) {
      pricing = next;
      rerender({ ...options, taxContextFor: taxFor(next), ...changed });
      expect(result.current.order.id).not.toBe(id); // the empty sale was made again
    } };
  }

  it('TX1 new tax rates: the mark and its reason stay, and a product added then is not taxed', () => {
    const { result, to } = emptyExempt();
    to(newRates);
    expect(result.current.taxExempt).toBe(true);
    expect(result.current.taxExemptReason).toEqual(reason);
    expect(result.current.error).toBeNull();
    add(result);
    expect(result.current.order).toMatchObject({ taxExempt: true, taxMinor: 0, totalMinor: 1000 });
    toggle(result, false);
    expect(result.current.order).toMatchObject({ taxMinor: 150, totalMinor: 1150 }); // the new rate
  });

  it('TX2 a new currency: the mark and its reason stay', () => {
    const { result, to } = emptyExempt();
    to({ ...settings, currency: 'NZD' });
    expect(result.current.order).toMatchObject({ currency: 'NZD', taxExempt: true, taxExemptReason: reason });
    expect(result.current.error).toBeNull();
  });

  it('TX3 a mark without a reason stays without one', () => {
    const { result, to } = emptyExempt({}, null);
    to(newRates);
    expect(result.current.taxExempt).toBe(true);
    expect(result.current.taxExemptReason).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('TX4 the mark stays through two changes, with the entered addresses', () => {
    const { result, to } = emptyExempt();
    const billing = { country: 'AU', state: 'NSW', city: 'Sydney', postcode: '2000' };
    act(() => { expect(result.current.setAddresses(billing, undefined)).toBe(true); });
    to(newRates);
    to(settings);
    expect(result.current.order).toMatchObject({ taxExempt: true, taxExemptReason: reason, addresses: { billing }, addressSource: 'entered' });
  });

  it('TX5 the prices now include tax: the mark goes and the cashier is told', () => {
    const { result, to } = emptyExempt();
    to({ ...settings, pricesIncludeTax: true });
    expect(result.current.taxExempt).toBe(false);
    expect(result.current.taxExemptReason).toBeNull();
    expect(result.current.error).toBe(TAX_EXEMPT_REMOVED);
  });

  it.each([
    ['TX6 the store takes no exempt sales any more', { orderCreate: 13 }],
    ['TX7 the store needs a reason the till cannot send', { taxExempt: true, taxExemptReason: 'required', orderCreate: 12 }],
  ] as const)('%s, with new rates: the mark goes and the cashier is told', (_, capabilities) => {
    const { result, to } = emptyExempt();
    to(newRates, { capabilities });
    expect(result.current.taxExempt).toBe(false);
    expect(result.current.error).toBe(TAX_EXEMPT_REMOVED);
  });

  it('TX8 the store takes no reason any more, with new rates: the mark stays, the reason goes and the cashier is told', () => {
    const { result, to } = emptyExempt();
    to(newRates, { capabilities: { taxExempt: true, orderCreate: 13 } });
    expect(result.current.taxExempt).toBe(true);
    expect(result.current.taxExemptReason).toBeNull();
    expect(result.current.error).toBe(TAX_EXEMPT_REASON_REMOVED);
  });

  it('TX9 a new default customer starts a sale without the mark, as before', () => {
    const { result, to } = emptyExempt();
    to(newRates, { defaultCustomer: { id: '7', name: 'Walk-in NZ' } });
    expect(result.current.order).toMatchObject({ customer: { id: '7' } });
    expect(result.current.taxExempt).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('TX10 a sale that is not exempt stays so, without a word', () => {
    const { result, to } = emptyExempt({}, null);
    toggle(result, false);
    to({ ...settings, pricesIncludeTax: true }, { capabilities: { orderCreate: 13 } });
    expect(result.current.taxExempt).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it.each([
    ['TX12 the mark', { ...settings, pricesIncludeTax: true }, {}, TAX_EXEMPT_REMOVED],
    ['TX13 the reason', newRates, { capabilities: { taxExempt: true, orderCreate: 13 } }, TAX_EXEMPT_REASON_REMOVED],
  ] as const)('%s was removed: the message stays when the settings change again, and New sale takes it away', (_, next, changed, sentence) => {
    const { result, to } = emptyExempt();
    to(next, changed);
    const first = result.current.order.id;
    to({ ...next, currency: 'NZD' }, changed);
    expect(result.current.order.id).not.toBe(first);
    expect(result.current.error).toBe(sentence);
    act(() => { result.current.newSale(); });
    expect(result.current.error).toBeNull();
  });

  it('TX14 a new default customer after the mark was removed takes the message away: it is another sale', () => {
    const { result, to } = emptyExempt();
    to({ ...settings, pricesIncludeTax: true });
    to(newRates, { defaultCustomer: { id: '7', name: 'Walk-in NZ' } });
    expect(result.current.error).toBeNull();
  });

  it('TX15 a sale marked exempt again after the mark was removed no longer says that tax is charged', () => {
    const { result, to } = emptyExempt();
    to({ ...settings, pricesIncludeTax: true });
    to(newRates);
    expect(result.current.error).toBe(TAX_EXEMPT_REMOVED);
    toggle(result, true);
    expect(result.current.taxExempt).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('TX16 a reason entered again after it was removed takes the message away', () => {
    const { result, to } = emptyExempt();
    to(newRates, { capabilities: { taxExempt: true, orderCreate: 13 } });
    to({ ...newRates, currency: 'NZD' });
    expect(result.current.error).toBe(TAX_EXEMPT_REASON_REMOVED);
    setReason(result, reason);
    expect(result.current.taxExemptReason).toEqual(reason);
    expect(result.current.error).toBeNull();
  });

  it('TX17 the mark taken off after its reason was removed takes the message away', () => {
    const { result, to } = emptyExempt();
    to(newRates, { capabilities: { taxExempt: true, orderCreate: 13 } });
    toggle(result, false);
    expect(result.current.taxExempt).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('TX18 the sale of a chosen customer keeps the customer and the mark, and a fee added then is not taxed', () => {
    const { result, to } = emptyExempt();
    act(() => { result.current.setCustomer({ id: '9', name: 'Charity shop' }); });
    to(newRates);
    expect(result.current.order).toMatchObject({ customer: { id: '9' }, taxExempt: true, taxExemptReason: reason });
    act(() => { result.current.addFee({ name: 'Delivery', amountMinor: 500 }); });
    expect(result.current.order).toMatchObject({ taxMinor: 0, totalMinor: 500 });
  });

  it('TX11 New sale after the change starts without the mark', () => {
    const { result, to } = emptyExempt();
    to(newRates);
    act(() => { result.current.newSale(); });
    expect(result.current.taxExempt).toBe(false);
  });
});
