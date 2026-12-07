import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { woocommerceTax, type StoreSettings } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { orderDraftSchema, writeOrderDraft, type CustomerSummary, type Order, type SaleAddresses } from '../order';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { saleTaxContexts, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import { ADDRESS_CHANGE_REFUSED, CUSTOMER_RETAX_REFUSED, useSale } from './use-sale';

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
const shipping = { country: 'NZ', city: 'Auckland', postcode: '1010' };
const customer = { id: '7', name: 'Kiri', shipping };
const au = { id: '9', name: 'Matt', shipping: { country: 'AU', state: 'VIC' } };
const now = new Date('2026-10-07T12:00:00.000Z');
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; pos_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `guestaddr${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), pos_drafts: { schema: orderDraftSchema }, register_sessions: registerSessionCreator() });
});
afterEach(async () => { cleanup(); await db.remove(); });

function renderSale(pricing = settings, overrides: Partial<Parameters<typeof useSale>[1]> = {}) {
  const taxContextFor = saleTaxContexts(pricing, { orderCreateVersion: 8 });
  function Wrapper({ children }: { children: ReactNode }) {
    return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
  }
  return renderHook(() => useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 8 },
    drafts: db.pos_drafts, taxContextFor, ...overrides }), { wrapper: Wrapper }).result;
}
const rateCodes = (order: Order) => order.lineItems.map(line => line.taxLines.map(tax => tax.code));

type Sale = ReturnType<typeof renderSale>;
function cart(picked: CustomerSummary | null = null, pricing = settings, overrides?: Partial<Parameters<typeof useSale>[1]>) {
  const result = renderSale(pricing, overrides);
  act(() => {
    if (picked) result.current.setCustomer(picked);
    result.current.add(entries[0], traits);
  });
  return result;
}
function edit(result: Sale, { billing, shipping }: SaleAddresses, accepted = true) {
  act(() => { expect(result.current.setAddresses(billing, shipping)).toBe(accepted); });
}
function figures(order: Order) {
  return { subtotal: order.subtotalMinor, total: order.totalMinor, tax: order.taxMinor, display: order.display.taxMinor,
    lines: order.lineItems.map(({ netMinor, taxMicros, taxLines }) => ({ netMinor, taxMicros, taxLines })) };
}
async function finish(result: Sale) {
  act(() => result.current.startTender('external'));
  await act(async () => { await result.current.complete(); });
  const stage = result.current.stage;
  expect(stage.kind).toBe('receipt');
  if (stage.kind !== 'receipt') throw new Error('No finalized order');
  return stage.posOrder;
}

it('G1 (row 4): sets addresses on a guest sale and re-taxes it exactly as a customer sale on the same address', () => {
  const result = cart();
  expect(rateCodes(result.current.order)).toEqual([['AU-GST-1']]);
  edit(result, { shipping });
  expect(result.current.order.customer).toBeNull();
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(result.current.addressSource).toBe('entered');
  expect(rateCodes(result.current.order)).toEqual([['NZ-GST-1']]);
  expect(figures(result.current.order)).toStrictEqual(figures(cart(customer).current.order));
});

it('G1i (row 4, inclusive #1715): re-taxes a guest sale in an inclusive store exactly as a customer sale on the same address, keeping the total', () => {
  const inclusive = { ...settings, pricesIncludeTax: true };
  const result = cart(null, inclusive), before = result.current.order;
  expect(rateCodes(before)).toEqual([['AU-GST-1']]);
  edit(result, { shipping });
  expect(rateCodes(result.current.order)).toEqual([['NZ-GST-1']]);
  expect(result.current.order.totalMinor).toBe(before.totalMinor);
  expect(figures(result.current.order)).toStrictEqual(figures(cart(customer, inclusive).current.order));
});

it('G2 (rows 4–5): keeps the builder for a guest address with the same rates and reports it as the address used', () => {
  const result = cart(), before = result.current.order;
  edit(result, { shipping: au.shipping });
  expect(result.current.order.id).toBe(before.id);
  expect(result.current.order.lineItems).toStrictEqual(before.lineItems);
  expect(result.current.taxLocation).toStrictEqual({ taxBasedOn: 'shipping', addressUsed: 'shipping', hasCustomer: false,
    location: { country: 'AU', state: 'VIC', city: '', postcode: '' } });
});

it('G3 (rows 1–2): a guest sale with no address has no addresses key and finalizes with customer null', async () => {
  for (const orderCreate of [8, 11]) {
    const result = cart(null, settings, { capabilities: { orderCreate } });
    expect(result.current.order.totalMinor).toBe(1100);
    expect(result.current.order).not.toHaveProperty('addresses');
    expect(result.current.order).not.toHaveProperty('addressSource');
    expect(result.current.addressSource).toBeUndefined();
    expect((await finish(result)).customer).toBeNull();
  }
});

it("G4 (row 8): clearing a guest's moved address in the cart re-taxes it to the base and removes the key", async () => {
  const result = cart(), base = figures(result.current.order);
  edit(result, { shipping });
  expect(rateCodes(result.current.order)).toEqual([['NZ-GST-1']]);
  edit(result, {});
  expect(figures(result.current.order)).toStrictEqual(base);
  expect(result.current.order).not.toHaveProperty('addresses');
  expect(result.current.order).not.toHaveProperty('addressSource');
  expect((await finish(result)).customer).toBeNull();
});

it("G5 (row 8): refuses a guest's address change or clear in tender (Q7.4)", () => {
  const result = cart();
  edit(result, { shipping });
  act(() => result.current.startTender('cash'));
  const before = result.current.order;
  for (const addresses of [{ shipping: au.shipping }, {}]) {
    edit(result, addresses, false);
    expect(result.current.error).toBe(ADDRESS_CHANGE_REFUSED);
    expect(result.current.order).toBe(before);
    expect(result.current.addresses).toStrictEqual({ shipping });
  }
});

it("G6 (rows 11–12): picking a customer replaces the sale's addresses with theirs, source customer", () => {
  const result = cart();
  edit(result, { billing: au.shipping });
  act(() => result.current.setCustomer(customer));
  expect(result.current.order.customer).toBe(customer);
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(result.current.addressSource).toBe('customer');
  expect(rateCodes(result.current.order)).toEqual([['NZ-GST-1']]);
});

it("G7 (rows 15–16): a hand edit on a customer's sale marks the addresses entered until the next customer change", () => {
  const result = cart(au);
  edit(result, { shipping });
  expect(result.current.order.customer).toBe(au);
  expect(result.current.addressSource).toBe('entered');
  expect(result.current.addresses).toStrictEqual({ shipping });
  act(() => result.current.setCustomer(customer));
  expect(result.current.order.customer).toBe(customer);
  expect(result.current.order).not.toHaveProperty('addresses');
  expect(result.current.addressSource).toBe('customer');
});

it("G8 (rows 19–20): clearing a customer's addresses keeps the customer, leaves an empty addresses object, and re-taxes to the base in the cart", () => {
  const result = cart(customer);
  expect(rateCodes(result.current.order)).toEqual([['NZ-GST-1']]);
  edit(result, {});
  expect(result.current.order.customer).toBe(customer);
  expect(result.current.order.addresses).toStrictEqual({});
  expect(result.current.addressSource).toBe('entered');
  expect(figures(result.current.order)).toStrictEqual(figures(cart().current.order));
});

it('G9 (row 22): picking Guest clears the addresses and re-taxes to the base in the cart', async () => {
  const result = cart(au);
  edit(result, { shipping });
  expect(rateCodes(result.current.order)).toEqual([['NZ-GST-1']]);
  act(() => result.current.setCustomer(null));
  expect(result.current.order.customer).toBeNull();
  expect(result.current.order).not.toHaveProperty('addresses');
  expect(result.current.addressSource).toBeUndefined();
  expect(figures(result.current.order)).toStrictEqual(figures(cart().current.order));
  expect((await finish(result)).customer).toBeNull();
});

it('G10 (ruling amendment 1): once money is live, a customer pick whose addresses would move the rates is refused with CUSTOMER_RETAX_REFUSED; addresses and tax untouched', () => {
  const result = cart();
  edit(result, { shipping });
  act(() => { result.current.addTender({ method: 'cash', amountMinor: 500 }); });
  const before = result.current.order;
  expect(before.paidMinor).toBe(500);
  act(() => result.current.setCustomer(au));
  expect(result.current.error).toBe(CUSTOMER_RETAX_REFUSED);
  expect(result.current.order).toBe(before);
  expect(result.current.addresses).toStrictEqual({ shipping });
});

it('G11 (ruling amendment 1): once money is live, a customer pick that changes the addresses with the same rates is refused with ADDRESS_CHANGE_REFUSED; addresses and tax untouched', () => {
  const result = cart();
  edit(result, { shipping });
  act(() => { result.current.addTender({ method: 'external', amountMinor: 500, status: 'pending' }); });
  const before = result.current.order;
  act(() => result.current.setCustomer({ ...customer, shipping: { ...shipping, city: 'Nelson' } }));
  expect(result.current.error).toBe(ADDRESS_CHANGE_REFUSED);
  expect(result.current.order).toBe(before);
  expect(result.current.addresses).toStrictEqual({ shipping });
});

it('G12 (ruling amendment 1): once money is live, a customer pick that leaves the addresses and the tax context as they are is accepted, tax untouched', () => {
  const result = cart();
  edit(result, { shipping: { postcode: '1010', country: 'NZ', city: 'Auckland' } });
  act(() => result.current.startTender('cash'));
  const before = result.current.order;
  act(() => result.current.setCustomer(customer));
  expect(result.current.error).toBeNull();
  expect(result.current.order.customer).toBe(customer);
  expect(result.current.addressSource).toBe('customer');
  expect(result.current.order.lineItems).toStrictEqual(before.lineItems);
  expect(figures(result.current.order)).toStrictEqual(figures(before));
});

it('G13 (row 22): in tender, Guest on a customer sale with a moved address is refused with CUSTOMER_RETAX_REFUSED as today', () => {
  const result = cart(customer);
  act(() => result.current.startTender('cash'));
  const before = result.current.order;
  act(() => result.current.setCustomer(null));
  expect(result.current.error).toBe(CUSTOMER_RETAX_REFUSED);
  expect(result.current.order).toBe(before);
  expect(result.current.addresses).toStrictEqual({ shipping });
});

async function roundTrip(result: Sale) {
  const before = result.current.order;
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  expect(result.current.order.id).not.toBe(before.id);
  await act(async () => { expect(await result.current.resume(before.id)).toBeNull(); });
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(result.current.addressSource).toBe('entered');
  expect(rateCodes(result.current.order)).toStrictEqual([['NZ-GST-1']]);
  expect(figures(result.current.order)).toStrictEqual(figures(before));
}

it('G14 (park/resume): a parked guest sale with entered addresses resumes with the same addresses, source and rates', async () => {
  const result = cart();
  edit(result, { shipping });
  await roundTrip(result);
  expect(result.current.order.customer).toBeNull();
});

it('G14b (park/resume): a parked customer sale with an entered override resumes with the override', async () => {
  const result = cart(au);
  edit(result, { shipping });
  await roundTrip(result);
  expect(result.current.order.customer).toStrictEqual(au);
});

it("G15: a draft written before 5.2 (no addresses key) resumes with its customer's addresses as the sale's, source customer", async () => {
  const old = cart(customer).current.order;
  expect(old).not.toHaveProperty('addresses');
  expect(old).not.toHaveProperty('addressSource');
  const draftId = await writeOrderDraft(db.pos_drafts, old);
  const result = renderSale();
  await act(async () => { expect(await result.current.resume(draftId)).toBeNull(); });
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(result.current.addressSource).toBe('customer');
  expect(rateCodes(result.current.order)).toStrictEqual([['NZ-GST-1']]);
});

it('G16 (flag off, ruling amendment 2): with no taxContextFor, a guest address changes no total and no rate', () => {
  const result = cart(null, settings, { taxContextFor: undefined }), before = result.current.order;
  edit(result, { shipping });
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(result.current.taxLocation).toBeUndefined();
  expect(figures(result.current.order)).toStrictEqual(figures(before));
});

it('G17 (tax-exempt): an exempt guest sale with an address keeps every tax figure at 0 and stores the address on the finalized order', async () => {
  const result = cart(null, settings, { capabilities: { orderCreate: 12, taxExempt: true } });
  act(() => { expect(result.current.setTaxExempt(true)).toBe(true); });
  edit(result, { shipping });
  const { order } = result.current;
  expect(order.taxExempt).toBe(true);
  expect(order.taxMinor).toBe(0);
  expect(order.display.taxMinor).toBe(0);
  expect(order.lineItems[0].taxMicros).toBe('0');
  expect(order.lineItems[0].taxLines).toEqual([]);
  const stored = await finish(result);
  expect(stored.customer).toStrictEqual({ shipping });
  expect(stored.taxMinor).toBe(0);
  expect(stored.lines[0].taxLines).toEqual([]);
});

it.each([
  { title: "G18: the idle reset keeps a guest's entered address and taxes the new sale on it", picked: null },
  { title: "G19: the idle reset keeps a customer's address override", picked: au },
])('$title', ({ picked }) => {
  const provider = taxProviderProps(settings);
  const { result, rerender } = renderHook(({ taxContextFor }) => useSale(settings, {
    registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 8 }, taxContextFor,
  }), { wrapper: ({ children }) => <TaxProvider {...provider}>{children}</TaxProvider>,
    initialProps: { taxContextFor: saleTaxContexts(settings, { orderCreateVersion: 8 }) } });
  if (picked) act(() => result.current.setCustomer(picked));
  edit(result, { shipping });
  const before = result.current.order.id;
  rerender({ taxContextFor: saleTaxContexts(settings, { orderCreateVersion: 8 }) });
  expect(result.current.order.id).not.toBe(before);
  expect(result.current.order.customer).toEqual(picked);
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(result.current.addressSource).toBe('entered');
  act(() => result.current.add(entries[0], traits));
  expect(result.current.order.taxMinor).toBe(150);
});

it('G20: a new default customer starts a new sale without the old entered addresses', () => {
  const provider = taxProviderProps(settings);
  const taxContextFor = saleTaxContexts(settings, { orderCreateVersion: 8 });
  const { result, rerender } = renderHook((props: { defaultCustomer?: CustomerSummary }) => useSale(settings, {
    registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 8 }, taxContextFor, ...props,
  }), { wrapper: ({ children }) => <TaxProvider {...provider}>{children}</TaxProvider>, initialProps: {} });
  edit(result, { shipping });
  rerender({ defaultCustomer: au });
  expect(result.current.order.customer).toEqual(au);
  expect(result.current.addresses.shipping).toEqual(au.shipping);
  expect(result.current.addressSource).toBe('customer');
  act(() => result.current.add(entries[0], traits));
  expect(result.current.order.taxMinor).toBe(100);
});

it("G21: cancelTender keeps a guest's entered address and its rates", () => {
  const result = cart();
  edit(result, { shipping });
  expect(result.current.order.taxMinor).toBe(150);
  act(() => result.current.startTender('cash'));
  expect(result.current.stage.kind).toBe('tender');
  act(() => result.current.cancelTender());
  expect(result.current.stage.kind).toBe('cart');
  expect(result.current.order.taxMinor).toBe(150);
  expect(result.current.addresses.shipping).toStrictEqual(shipping);
  expect(result.current.addressSource).toBe('entered');
});

function deps() {
  const { taxContext } = saleTaxContexts(settings, { orderCreateVersion: 8 })(null);
  return { orders: db.pos_orders, drafts: db.pos_drafts, sessions: db.register_sessions, taxContext, now: () => now };
}

it.each(['guest', 'customer'])('R-T1 (#1013): a reopened refused %s order resumed under saleTaxContexts at 8 is taxed as a fresh sale on its address', async kind => {
  const fresh = renderSale();
  act(() => {
    if (kind === 'guest') expect(fresh.current.setAddresses(undefined, shipping)).toBe(true);
    else fresh.current.setCustomer(customer);
    fresh.current.add(entries[0], traits);
  });
  const before = fresh.current.order;
  expect(rateCodes(before)).toEqual([['NZ-GST-1']]);
  act(() => fresh.current.startTender('external'));
  await act(async () => { await fresh.current.complete(); });
  const stage = fresh.current.stage;
  expect(stage.kind).toBe('receipt');
  if (stage.kind !== 'receipt') throw new Error('No finalized order');
  await db.pos_orders.insert({ ...stage.posOrder, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Total mismatch' } });
  const draftId = await reopenRefusedOrder(stage.posOrder.id, { ...deps(), taxContextFor: saleTaxContexts(settings, { orderCreateVersion: 8 }) });
  const resumed = renderSale();
  await act(async () => { expect(await resumed.current.resume(draftId)).toBeNull(); });
  expect(resumed.current.addresses).toStrictEqual({ shipping });
  expect({ codes: rateCodes(resumed.current.order), taxMinor: resumed.current.order.taxMinor }).toEqual({ codes: rateCodes(before), taxMinor: before.taxMinor });
});

it('R-T2 (#1013): with no taxContextFor, a reopened guest order with an address resumes with the same tax lines as one without', async () => {
  const result = cart(null, settings, { taxContextFor: undefined });
  edit(result, { shipping });
  const order = await finish(result);
  async function reopened(stored: PosOrder) {
    await db.pos_orders.insert({ ...stored, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Total mismatch' } });
    const id = await reopenRefusedOrder(stored.id, deps());
    const resumed = renderSale(settings, { taxContextFor: undefined });
    await act(async () => { expect(await resumed.current.resume(id)).toBeNull(); });
    expect(resumed.current.addresses).toStrictEqual(stored.customer ?? {});
    return resumed.current.order.lineItems.map(line => line.taxLines);
  }
  expect(order.customer).toStrictEqual({ shipping });
  const withAddress = await reopened(order);
  expect(withAddress).toStrictEqual(await reopened({ ...order, id: crypto.randomUUID(), customer: null }));
});

it.each(['with taxContextFor', 'without taxContextFor', 'mixed (reopen without, useSale with)'])(
  'R-T4 (#1908 desk): a refused order whose customer fails customerRefusal reopens with its addresses as entered and its paid amounts unchanged, %s',
  async wiring => {
    const fresh = cart(customer);
    const before = fresh.current.order;
    expect(rateCodes(before)).toEqual([['NZ-GST-1']]);
    const posOrder = await finish(fresh);

    async function reopen(stored: PosOrder) {
      await db.pos_orders.insert({ ...stored, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Total mismatch' } });
      return reopenRefusedOrder(stored.id, wiring === 'with taxContextFor'
        ? { ...deps(), taxContextFor: saleTaxContexts(settings, { orderCreateVersion: 8 }) } : deps());
    }
    async function resume(id: string) {
      const resumed = wiring === 'without taxContextFor' ? renderSale(settings, { taxContextFor: undefined }) : renderSale();
      await act(async () => { expect(await resumed.current.resume(id)).toBeNull(); });
      return resumed.current;
    }

    const id = await reopen({ ...posOrder, customer: { ...posOrder.customer, email: 'bad\u0000email' } });
    if (wiring === 'mixed (reopen without, useSale with)') {
      const draft: Order = JSON.parse((await db.pos_drafts.findOne(id).exec())!.toJSON().data);
      const { order } = await resume(id);
      expect(order.lineItems.map(line => line.taxLines)).toStrictEqual(draft.lineItems.map(line => line.taxLines));
      expect(order.taxMinor).toBe(draft.taxMinor);
      expect(order.paidMinor).toBe(draft.paidMinor);
      return;
    }

    const { addresses, addressSource, order } = await resume(id);
    expect(addresses).toStrictEqual({ shipping });
    expect(addressSource).toBe('entered');
    if (wiring === 'with taxContextFor') {
      expect(order.customer).toBeNull();
      expect(rateCodes(order)).toEqual(rateCodes(before));
      expect(order.taxMinor).toBe(before.taxMinor);
      expect(order.totalMinor).toBe(before.totalMinor);
      expect(order.paidMinor).toBe(before.totalMinor);
      expect(order.balanceDueMinor).toBe(0);
    } else {
      const baseline = await resume(await reopen({ ...posOrder, id: crypto.randomUUID(), customer: null }));
      expect(order.lineItems.map(line => line.taxLines)).toStrictEqual(baseline.order.lineItems.map(line => line.taxLines));
      expect(order.taxMinor).toBe(baseline.order.taxMinor);
    }
  },
);
