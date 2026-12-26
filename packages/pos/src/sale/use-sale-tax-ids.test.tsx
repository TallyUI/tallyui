import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { woocommerceTax, type CustomerTaxId, type StoreSettings } from '@tallyui/core';
import { createWooCustomers, wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type CustomerSummary, type Order } from '../order';
import { CUSTOMER_REFUSALS, toOrderCreateEnvelope } from '../pos-order/command';
import { extrasNotSent } from '../pos-order/extras-delivery';
import { finalizeOrder } from '../pos-order/finalize';
import type { PosOrder } from '../pos-order/types';
import { TaxProvider, saleTaxContexts } from '../tax';
import { taxProviderProps } from '../store-settings';
import { catalogueEntries } from './catalogue';
import { TAX_IDS_CHANGE_REFUSED, TAX_IDS_INVALID, useSale } from './use-sale';

const entries = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency: 'AUD' });
const wooRate = (id: number, country: string, rate: string): woocommerceTax.WooTaxRate => ({
  id, country, state: '', postcode: '', city: '', postcodes: [], cities: [], rate, name: 'GST',
  priority: 1, compound: false, shipping: true, order: id, class: 'standard',
});
const AU = { id: 1, code: 'AU-GST-1', label: 'GST', rate: '10.0000', priority: 1, compound: false, shipping: true };
const settings: StoreSettings = {
  currency: 'AUD', pricesIncludeTax: false, taxRatesPpm: { default: 100000 }, taxRates: { standard: [AU] },
  taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, taxClassSlugs: ['standard'], shippingTaxClass: 'inherit',
  taxBasedOn: 'shipping', baseTaxAddress: { country: 'AU', state: 'NSW', city: 'Sydney', postcode: '2000' },
  taxRateTable: [wooRate(1, 'AU', '10.0000'), wooRate(2, 'NZ', '15.0000')],
};
const auCustomer: CustomerSummary = { id: '9', name: 'Matt', shipping: { country: 'AU', state: 'VIC' } };
const vat: CustomerTaxId[] = [{ type: 'eu_vat', value: ' DE123 ', country: 'DE', label: 'VAT' }];
const stored: CustomerTaxId[] = [{ type: 'eu_vat', value: 'DE123', country: 'DE', label: 'VAT' }];
type Sale = { current: ReturnType<typeof useSale> };

/** The order's lines and totals. */
const money = ({ lineItems, subtotalMinor, discountMinor, taxMinor, totalMinor }: Order) => ({ lineItems, subtotalMinor, discountMinor, taxMinor, totalMinor });

describe('useSale setTaxIds (ADR-092 6a)', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `saletaxids${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  });
  afterEach(async () => { cleanup(); await db.remove(); });

  function saleOn(customer: CustomerSummary | null, extra: Partial<Parameters<typeof useSale>[1]> = {}) {
    const taxContextFor = saleTaxContexts(settings, { orderCreateVersion: 8 });
    function Wrapper({ children }: { children: ReactNode }) {
      return <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider>;
    }
    const { result } = renderHook(() => useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities: { orderCreate: 12 }, drafts: db.pos_drafts, taxContextFor, ...extra }), { wrapper: Wrapper });
    if (customer) act(() => result.current.setCustomer(customer));
    act(() => { result.current.add(entries[0], traits); });
    return result;
  }
  function setTaxIds(result: Sale, taxIds: CustomerTaxId[]) {
    let done: boolean | undefined;
    act(() => { done = result.current.setTaxIds(taxIds); });
    return done;
  }
  /** T1's sale: Matt with one VAT number. */
  function withVat() {
    const result = saleOn(auCustomer);
    expect(setTaxIds(result, vat)).toBe(true);
    return result;
  }
  /** The sale paid in cash and finalized as the till's own order. */
  function finalized(result: Sale) {
    act(() => result.current.startTender('cash'));
    act(() => { result.current.addTender({ method: 'cash', amountMinor: result.current.order.totalMinor }); });
    return finalizeOrder(result.current.order, { capabilities: { orderCreate: 12 } });
  }

  it('T1: trims and sets the tax ids, keeping the lines and totals', () => {
    const result = saleOn(auCustomer);
    const before = money(result.current.order);
    expect(setTaxIds(result, vat)).toBe(true);
    expect(result.current.order.customer?.taxIds).toEqual(stored);
    expect(result.current.order.customer).toEqual({ ...auCustomer, taxIds: stored });
    expect(money(result.current.order)).toEqual(before);
  });

  it('T2: [] removes the key', () => {
    const result = withVat();
    expect(setTaxIds(result, [])).toBe(true);
    expect('taxIds' in result.current.order.customer!).toBe(false);
    expect(result.current.order.customer).toStrictEqual(auCustomer);
  });

  it('T3: returns false for a guest sale, with no error', () => {
    const result = saleOn(null);
    expect(setTaxIds(result, vat)).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.order.customer).toBeNull();
  });

  it('T4: refuses in tender, and sets them once the tender is cancelled, clearing the refusal', () => {
    const result = withVat();
    act(() => result.current.startTender('cash'));
    expect(setTaxIds(result, [{ type: 'au_abn', value: '51824753556' }])).toBe(false);
    expect(result.current.error).toBe(TAX_IDS_CHANGE_REFUSED);
    expect(result.current.order.customer?.taxIds).toEqual(stored);
    act(() => result.current.cancelTender());
    expect(setTaxIds(result, [{ type: 'au_abn', value: '51824753556' }])).toBe(true);
    expect(result.current.error).toBeNull();
    expect(result.current.order.customer?.taxIds).toEqual([{ type: 'au_abn', value: '51824753556' }]);
  });

  it.each<[string, CustomerTaxId[]]>([
    ['11 entries', Array.from({ length: 11 }, (_, i) => ({ type: 'other', value: `ID${i}` }))],
    ['an empty type', [{ type: '', value: 'DE123' }]],
    ['a whitespace-only value', [{ type: 'eu_vat', value: '   ' }]],
    ['a country with a digit', [{ type: 'eu_vat', value: 'DE123', country: 'D1' }]],
    ['a three-letter country', [{ type: 'eu_vat', value: 'DE123', country: 'DEU' }]],
  ])('T5: refuses %s, keeping the stored ids, and a valid call clears the refusal', (_name, invalid) => {
    const result = withVat();
    expect(setTaxIds(result, invalid)).toBe(false);
    expect(result.current.error).toBe(TAX_IDS_INVALID);
    expect(result.current.order.customer?.taxIds).toEqual(stored);
    expect(setTaxIds(result, [{ type: 'gb_vat', value: 'GB1', country: 'GB' }])).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('T6: keeps an unrelated error', () => {
    // cancelTender() clears ADDRESS_CHANGE_REFUSED itself, so the other error is setCustomer's refusal (as setAddresses' A7).
    const result = saleOn(auCustomer);
    act(() => result.current.setCustomer({ id: '5', name: 'Long', email: `${'a'.repeat(250)}@example.com` }));
    expect(result.current.error).toBe(CUSTOMER_REFUSALS[0]);
    expect(setTaxIds(result, vat)).toBe(true);
    expect(result.current.order.customer?.taxIds).toEqual(stored);
    expect(result.current.error).toBe(CUSTOMER_REFUSALS[0]);
  });

  it('T7: parks and resumes with the tax ids', async () => {
    const result = withVat();
    const id = result.current.order.id;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    expect(result.current.order.customer).toBeNull();
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.order.customer?.taxIds).toEqual(stored);
  });

  it('T8: finalize stores the tax ids with the label', () => {
    expect(finalized(withVat()).customer?.taxIds).toEqual(stored);
  });

  it('T9: order.create 12 sends them without the label; at cap 11 they are not sent', () => {
    const order = finalized(withVat());
    const at12 = toOrderCreateEnvelope(order, 'device_1', 1, { maxVersion: 12 });
    expect(at12.version).toBe(12);
    expect(at12.payload.customer?.taxIds).toStrictEqual([{ type: 'eu_vat', value: 'DE123', country: 'DE' }]);
    const at11 = toOrderCreateEnvelope(order, 'device_1', 1, { maxVersion: 11 });
    expect(at11.version).toBe(11);
    expect(at11.payload.customer).toBeTruthy();
    expect('taxIds' in at11.payload.customer!).toBe(false);
  });

  it('T10: a sale with no tax ids stores no taxIds key', () => {
    const order = finalized(saleOn(auCustomer));
    expect(order.customer).toBeTruthy();
    expect('taxIds' in order.customer!).toBe(false);
  });

  it('U1: setCustomer refuses 11 tax ids, keeping the customer it had; a valid customer clears the refusal', () => {
    const result = withVat();
    const before = result.current.order.customer;
    act(() => result.current.setCustomer({ id: '5', name: 'Ann', taxIds: Array.from({ length: 11 }, (_, i) => ({ type: 'other', value: `ID${i}` })) }));
    expect(result.current.error).toBe(TAX_IDS_INVALID);
    expect(result.current.order.customer).toStrictEqual(before);
    act(() => result.current.setCustomer({ id: '5', name: 'Ann' }));
    expect(result.current.error).toBeNull();
  });

  it('U2: setCustomer stores the cleaned list, the country upper-cased', () => {
    const result = saleOn({ ...auCustomer, taxIds: [{ type: ' eu_vat', value: 'DE1', country: 'de' }] });
    expect(result.current.error).toBeNull();
    expect(result.current.order.customer?.taxIds).toStrictEqual([{ type: 'eu_vat', value: 'DE1', country: 'DE' }]);
  });

  it('U3: a default customer with tax ids the store could not take starts no tender, and the gate is never asked', async () => {
    const tenderGate = vi.fn(async () => null);
    const result = saleOn(null, { defaultCustomer: { ...auCustomer, taxIds: [{ type: 't'.repeat(33), value: '1' }] }, tenderGate });
    await act(async () => { result.current.startTender('cash'); await Promise.resolve(); });
    expect(result.current.error).toBe(TAX_IDS_INVALID);
    expect(result.current.stage.kind).toBe('cart');
    act(() => result.current.setTender({ method: 'cash', amountMinor: result.current.order.totalMinor }));
    expect(result.current.error).toBe(TAX_IDS_INVALID);
    expect(result.current.order.payments).toHaveLength(0);
    let id: string | null = 'unset';
    act(() => { id = result.current.addTender({ method: 'cash', amountMinor: result.current.order.totalMinor }); });
    expect(id).toBeNull();
    expect(result.current.error).toBe(TAX_IDS_INVALID);
    expect(result.current.order.payments).toHaveLength(0);
    expect(result.current.stage.kind).toBe('cart');
    expect(tenderGate).not.toHaveBeenCalled();
  });

  it('U3: with no tender gate, startTender refuses too', () => {
    const result = saleOn(null, { defaultCustomer: { ...auCustomer, taxIds: [{ type: 'eu_vat', value: 'DE1' }, { type: 'eu_vat', value: 'DE1' }] } });
    act(() => result.current.startTender('cash'));
    expect(result.current.error).toBe(TAX_IDS_INVALID);
    expect(result.current.stage.kind).toBe('cart');
  });

  it.each<[string, CustomerTaxId[]]>([
    ['a 33-character type', [{ type: 't'.repeat(33), value: 'DE123' }]],
    ['a NUL', [{ type: 'eu_vat', value: 'DE\u0000123' }]],
  ])('U4: setTaxIds refuses %s', (_name, invalid) => {
    const result = withVat();
    expect(setTaxIds(result, invalid)).toBe(false);
    expect(result.current.error).toBe(TAX_IDS_INVALID);
    expect(result.current.order.customer?.taxIds).toEqual(stored);
  });

  // addTender works from the cart (no startTender), so the cart can hold captured money or a leg in motion.
  it.each([
    ['captured money (N3)', { method: 'cash' as const, amountMinor: 500 }],
    ['a leg in motion (N4)', { method: 'external' as const, amountMinor: 500, status: 'pending' as const }],
  ])('U5: setTaxIds refuses in the cart with %s', (_name, tender) => {
    const result = withVat();
    act(() => { expect(result.current.addTender(tender)).not.toBeNull(); });
    expect(result.current.stage.kind).toBe('cart');
    expect(setTaxIds(result, [{ type: 'au_abn', value: '51824753556' }])).toBe(false);
    expect(result.current.error).toBe(TAX_IDS_CHANGE_REFUSED);
    expect(result.current.order.customer?.taxIds).toEqual(stored);
  });
});

describe('useSale at a store that copies its customer\'s tax ids (customerTaxIdsCopied, #3317)', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `salecopied${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  });
  afterEach(async () => { cleanup(); await db.remove(); });

  const plain = { orderCreate: 12, taxExempt: true } as const, copied = { ...plain, customerTaxIdsCopied: true } as const;
  type Options = Partial<Parameters<typeof useSale>[1]>;
  const own: CustomerSummary = { id: '9', name: 'Matt', taxIds: vat }, other: CustomerTaxId[] = [{ type: 'gb_vat', value: 'GB1' }];
  /** The till cannot take it: the same type and value twice. */
  const uncleanable: CustomerSummary = { ...own, taxIds: [...vat, ...vat] };
  function mount(customer: CustomerSummary | null, options: Options = {}) {
    const hook = renderHook((extra: Options) => useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities: copied, drafts: db.pos_drafts, ...extra }), { initialProps: options,
      wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
    const { result } = hook;
    const pick = (next: CustomerSummary) => act(() => result.current.setCustomer(next));
    const set = (taxIds: CustomerTaxId[]) => act(() => { expect(result.current.setTaxIds(taxIds)).toBe(true); });
    if (customer) pick(customer);
    act(() => { result.current.add(entries[0], traits); });
    /** Pays in cash and completes; the stored customer, and its `taxIds` in the create at `cap`. */
    async function sold(cap = 12) {
      const onSaleCompleted = vi.fn(async (_order: PosOrder) => {});
      hook.rerender({ ...options, ...latest, onSaleCompleted });
      act(() => result.current.startTender('cash'));
      act(() => { result.current.addTender({ method: 'cash', amountMinor: result.current.order.totalMinor }); });
      await act(async () => { await result.current.complete(); });
      expect(result.current.error).toBeNull();
      const order = onSaleCompleted.mock.calls[0]![0], sent = toOrderCreateEnvelope(order, 'device_1', 1, { maxVersion: cap });
      return { order, customer: order.customer, sent: sent.payload.customer?.taxIds, version: sent.version };
    }
    let latest: Options = {};
    const rerender = (next: Options) => { latest = next; hook.rerender({ ...options, ...next }); };
    return { result, pick, set, sold, rerender, customer: () => result.current.order.customer };
  }
  const wire = [{ type: 'eu_vat', value: 'DE123', country: 'DE' }];

  it("TI-U1 the picked customer's ids, not touched, are its own and are not sent; a caller's own mark is replaced", async () => {
    const till = mount({ ...own, taxIdSource: 'sale' });
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored, taxIdSource: 'customer' });
    expect(await till.sold()).toMatchObject({ customer: { taxIds: stored, taxIdSource: 'customer' }, sent: undefined, version: 4 });
  });

  it.each(['search', 'get'] as const)("T2 a WooCommerce customer from %s, whose row has tax ids, sends none", async (from) => {
    const row = { id: 9, first_name: 'Matt', tax_ids: [{ type: 'eu_vat', value: 'DE123', country: 'DE', label: 'VAT', verified: null }] };
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json([row]));
    const context = { connectorId: 'woocommerce', baseUrl: 'https://woo.test/wp-json/wcpos/v2', headers: {}, signal: new AbortController().signal };
    const woo = createWooCustomers();
    const found = from === 'get' ? await woo.getCustomer(context, '9') : (await woo.searchCustomers(context, 'Matt'))[0];
    fetched.mockRestore();
    const till = mount(found!);
    expect(till.customer()).toMatchObject({ id: '9', taxIds: stored, taxIdSource: 'customer' });
    expect((await till.sold()).sent).toBeUndefined();
  });

  it('TI-U2 the default customer goes through the same rule', async () => {
    const till = mount(null, { defaultCustomer: own });
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored, taxIdSource: 'customer' });
    expect((await till.sold()).sent).toBeUndefined();
  });

  it("TI-U3 ids changed on the sale are the sale's and are sent", async () => {
    const till = mount(own);
    till.set([...vat, ...other]);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: [...stored, ...other], taxIdSource: 'sale' });
    expect((await till.sold()).sent).toStrictEqual([...wire, ...other]);
  });

  it("TI-U4 ids changed and changed back stay the sale's and are sent", async () => {
    const till = mount(own);
    till.set(other);
    till.set(vat);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored, taxIdSource: 'sale' });
    expect((await till.sold()).sent).toStrictEqual(wire);
  });

  it('TI-U5 setTaxIds with the same list counts as not touched; another order of it does not', async () => {
    const two = mount({ ...own, taxIds: [...vat, ...other] });
    two.set([...other, ...vat]);
    expect(two.customer()?.taxIdSource).toBe('sale');
    const till = mount(own);
    till.set(vat);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored, taxIdSource: 'customer' });
    expect((await till.sold()).sent).toBeUndefined();
  });

  it('TI-U6 all ids removed on the sale send an empty list at 12', async () => {
    const till = mount(own);
    till.set([]);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIdSource: 'sale' });
    expect(await till.sold()).toMatchObject({ customer: { id: '9', taxIdSource: 'sale' }, sent: [], version: 12 });
  });

  it('TI-U7 removed ids are not sent below 12, and extrasNotSent says so', async () => {
    const till = mount(own);
    till.set([]);
    const { order, sent, version } = await till.sold(11);
    expect({ sent, version }).toStrictEqual({ sent: undefined, version: 4 });
    expect(extrasNotSent({ ...order, sentVersion: 11 })).toMatchObject({ taxIds: false, taxIdsRemoval: true });
  });

  it('TI-U8 a customer without ids gets no mark, also after an empty setTaxIds', async () => {
    const till = mount({ id: '9', name: 'Matt' });
    till.set([]);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt' });
    const { customer, sent } = await till.sold();
    expect(customer).not.toHaveProperty('taxIdSource');
    expect(sent).toBeUndefined();
  });

  it("TI-U9 ids typed for a customer without any are the sale's and are sent", async () => {
    const till = mount({ id: '9', name: 'Matt' });
    till.set(vat);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored, taxIdSource: 'sale' });
    expect((await till.sold()).sent).toStrictEqual(wire);
  });

  it('TI-U10 a customer whose list the till cannot take is picked without ids, and none are sent; an empty setTaxIds removes them', async () => {
    const till = mount(uncleanable);
    expect(till.result.current.error).toBeNull();
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIdSource: 'customer' });
    expect(await till.sold()).toMatchObject({ customer: { taxIdSource: 'customer' }, sent: undefined, version: 4 });
    const emptied = mount(uncleanable);
    emptied.set([]);
    expect(emptied.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIdSource: 'sale' });
  });

  it('TI-U11 a guest sale has no ids and no mark', async () => {
    const till = mount(null);
    act(() => { expect(till.result.current.setTaxIds(vat)).toBe(false); });
    expect(till.customer()).toBeNull();
    expect((await till.sold()).customer).toBeNull();
  });

  it('TI-U12 another customer picked later has its own mark, and nothing is left of the first', async () => {
    const till = mount(own);
    till.set(vat.concat(other));
    till.pick({ id: '10', name: 'Ann', taxIds: other });
    expect(till.customer()).toStrictEqual({ id: '10', name: 'Ann', taxIds: other, taxIdSource: 'customer' });
    expect((await till.sold()).sent).toBeUndefined();
  });

  it('TI-U13 a capability that arrives after the pick leaves no mark, and the list is sent', async () => {
    const till = mount(own, { capabilities: undefined });
    till.rerender({ capabilities: copied });
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored });
    const { customer, sent } = await till.sold();
    expect(customer).not.toHaveProperty('taxIdSource');
    expect(sent).toStrictEqual(wire);
  });

  it('TI-U14 a capability gone at complete() stores no mark, and the list is sent', async () => {
    const till = mount(own);
    till.rerender({ capabilities: plain });
    expect(till.customer()?.taxIdSource).toBe('customer');
    const { customer, sent } = await till.sold();
    expect(customer).not.toHaveProperty('taxIdSource');
    expect(sent).toStrictEqual(wire);
  });

  it('V6 ids removed before the capability is gone at complete() keep the mark: an empty list at 12, and said when it did not go', async () => {
    const till = mount(own);
    till.set([]);
    till.rerender({ capabilities: plain });
    const { order, customer, sent, version } = await till.sold();
    expect(customer).toStrictEqual({ id: '9', name: 'Matt', taxIdSource: 'sale' });
    expect({ sent, version }).toStrictEqual({ sent: [], version: 12 });
    const at6 = toOrderCreateEnvelope(order, 'device_1', 1, { maxVersion: 6 });
    expect(at6.payload.customer).not.toHaveProperty('taxIds');
    expect(extrasNotSent({ ...order, sentVersion: 6 })).toMatchObject({ taxIds: false, taxIdsRemoval: true });
  });

  it('V7 a changed list with the capability gone at complete() stores no mark, and the list is sent', async () => {
    const till = mount(own);
    till.set(other);
    till.rerender({ capabilities: plain });
    expect(till.customer()?.taxIdSource).toBe('sale');
    const { customer, sent } = await till.sold();
    expect(customer).toStrictEqual({ id: '9', name: 'Matt', taxIds: other });
    expect(sent).toStrictEqual(other);
  });

  it("V7 a customer's own list the till could not take, with the capability gone at complete(), stores no mark", async () => {
    const till = mount(uncleanable);
    till.rerender({ capabilities: plain });
    expect((await till.sold()).customer).toStrictEqual({ id: '9', name: 'Matt' });
  });

  it.each([
    ['X1 settings stay missing', false, false],
    ['X2 settings return before complete()', false, true],
    ['X3 ids were already removed with settings present', true, false],
  ] as const)('%s: removing ids without settings sends an empty list at 12 and warns below 12', async (_name, repeat, restore) => {
    const till = mount(own);
    if (repeat) till.set([]);
    till.rerender({ capabilities: plain });
    till.set([]);
    if (restore) till.rerender({ capabilities: copied });
    const { order, customer, sent, version } = await till.sold();
    expect(customer).toStrictEqual({ id: '9', name: 'Matt', taxIdSource: 'sale' });
    expect({ sent, version }).toStrictEqual({ sent: [], version: 12 });
    const at6 = toOrderCreateEnvelope(order, 'device_1', 1, { maxVersion: 6 });
    expect(at6.payload.customer).not.toHaveProperty('taxIds');
    expect(extrasNotSent({ ...order, sentVersion: 6 })).toMatchObject({ taxIds: false, taxIdsRemoval: true });
  });

  it("X4 setting the same list without settings keeps the customer's mark when settings return", async () => {
    const till = mount(own);
    till.rerender({ capabilities: plain });
    till.set(vat);
    till.rerender({ capabilities: copied });
    const { customer, sent } = await till.sold();
    expect(customer).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored, taxIdSource: 'customer' });
    expect(sent).toBeUndefined();
  });

  it.each([true, false])('X5 a changed list set without settings is sent (settings restored: %s)', async (restore) => {
    const till = mount(own);
    till.rerender({ capabilities: plain });
    till.set(other);
    expect(till.customer()?.taxIdSource).toBe('sale');
    if (restore) till.rerender({ capabilities: copied });
    expect((await till.sold()).sent).toStrictEqual(other);
  });

  it('X6 removing ids from a customer picked without settings leaves no mark', async () => {
    const till = mount(own, { capabilities: plain });
    till.set([]);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt' });
    const { customer, sent } = await till.sold();
    expect(customer).not.toHaveProperty('taxIdSource');
    expect(sent).toBeUndefined();
  });

  it('X7 removing ids with undefined capabilities keeps the removal and warns at version 1', async () => {
    const till = mount(own);
    till.rerender({ capabilities: undefined });
    till.set([]);
    const { order, customer, sent, version } = await till.sold();
    expect(customer).toStrictEqual({ id: '9', name: 'Matt', taxIdSource: 'sale' });
    expect({ sent, version }).toStrictEqual({ sent: undefined, version: 1 });
    expect(extrasNotSent({ ...order, sentVersion: version })).toMatchObject({ taxIds: false, taxIdsRemoval: true });
  });

  it('X8 removing the ids of a customer whose list the till cannot take, without settings, is still a removal', async () => {
    const till = mount(uncleanable);
    till.rerender({ capabilities: plain });
    till.set([]);
    const { order, customer, sent, version } = await till.sold();
    expect(customer).toStrictEqual({ id: '9', name: 'Matt', taxIdSource: 'sale' });
    expect({ sent, version }).toStrictEqual({ sent: [], version: 12 });
    expect(extrasNotSent({ ...order, sentVersion: 6 })).toMatchObject({ taxIds: false, taxIdsRemoval: true });
  });

  it("TI-U15 a customer without ids, picked after another's ids were edited, has no mark and no ids", async () => {
    const till = mount(own);
    till.set(other);
    till.pick({ id: '10', name: 'Ann' });
    expect(till.customer()).toStrictEqual({ id: '10', name: 'Ann' });
    const { customer, sent } = await till.sold();
    expect(customer).toStrictEqual({ id: '10', name: 'Ann' });
    expect(sent).toBeUndefined();
  });

  it.each([['picked', uncleanable, {}], ['default', null, { defaultCustomer: uncleanable }]] as const)(
    "TI-U16 a good list set on a %s customer whose own cannot be cleaned is the sale's; without one, payment starts", async (_name, customer, options) => {
      const till = mount(customer, options);
      till.set(vat);
      expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored, taxIdSource: 'sale' });
      expect((await till.sold()).sent).toStrictEqual(wire);
      const untouched = mount(customer, options);
      expect((await untouched.sold()).customer).toStrictEqual({ id: '9', name: 'Matt', taxIdSource: 'customer' });
    });

  it('TI-F2 a tax-exempt sale keeps the mark on both copies, and clearing the exemption keeps it', async () => {
    const till = mount(own, { taxContextFor: saleTaxContexts(settings, { orderCreateVersion: 8 }) }), { result } = till;
    act(() => { expect(result.current.setTaxExempt(true)).toBe(true); });
    expect(result.current.order.exemptedFrom?.customer).toStrictEqual(till.customer());
    expect(till.customer()?.taxIdSource).toBe('customer');
    till.set(other);
    for (const customer of [till.customer(), result.current.order.exemptedFrom?.customer]) {
      expect(customer).toStrictEqual({ id: '9', name: 'Matt', taxIds: other, taxIdSource: 'sale' });
    }
    act(() => { expect(result.current.setTaxExempt(false)).toBe(true); });
    expect(result.current.order).not.toHaveProperty('exemptedFrom');
    expect(till.customer()?.taxIdSource).toBe('sale');
    act(() => { expect(result.current.setTaxExempt(true)).toBe(true); });
    till.pick({ id: '10', name: 'Ann', taxIds: other, shipping: { country: 'NZ' } }); // other rates: the cart is rebuilt from the exempted copy
    expect(result.current.order.exemptedFrom?.customer).toStrictEqual(till.customer());
    expect((await till.sold()).order).toMatchObject({ taxExempt: true, customer: { id: '10', taxIds: other, taxIdSource: 'customer' } });
  });

  it('a reopened store order gets no mark, picked or set, and finalizes without one', async () => {
    const till = mount(null), { result } = till;
    const builder = createOrderBuilder({ currency: 'AUD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false },
      storeOrder: { id: '41', revision: `sha256:${'e'.repeat(64)}` } });
    builder.addLine({ productId: '10', name: 'Shirt', unitPrice: { amount: 1000, currency: 'AUD' } });
    const { id } = builder.getSnapshot();
    await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    till.pick(own);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored });
    till.set([]);
    expect(till.customer()).toStrictEqual({ id: '9', name: 'Matt' });
    builder.setCustomer({ id: '9', name: 'Matt', taxIds: stored, taxIdSource: 'customer' });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    expect(finalizeOrder(builder.getSnapshot(), { capabilities: { ...copied, orderUpdate: 1 } }).customer).toStrictEqual({ id: '9', name: 'Matt', taxIds: stored });
    builder.setCustomer({ id: '9', name: 'Matt', taxIdSource: 'sale' });
    expect(finalizeOrder(builder.getSnapshot(), { capabilities: { ...plain, orderUpdate: 1 } }).customer).toStrictEqual({ id: '9', name: 'Matt' });
  });
});
