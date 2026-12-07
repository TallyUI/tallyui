import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { woocommerceTax, type StoreSettings } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { orderDraftSchema, writeOrderDraft, type Order, type SaleTaxInput } from '../order';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { saleTaxContexts, TaxProvider } from '../tax';
import { ADDRESS_ZONE_UNKNOWN } from './address-zone';
import { catalogueEntries } from './catalogue';
import { ADDRESS_CHANGE_REFUSED, useSale } from './use-sale';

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
const nzAddress = { country: 'NZ', city: 'Auckland', postcode: '1010' };
const shipping = { country: 'XX', city: 'Auckland', postcode: '1010' };
const customer = { id: '7', name: 'Kiri', shipping: nzAddress };
const known = saleTaxContexts(settings, { orderCreateVersion: 8 });
const xx = (input: SaleTaxInput) => input?.shipping?.country === 'XX' || input?.billing?.country === 'XX';
const base = known(null).taxContext, nz = known({ shipping: nzAddress }).taxContext;
const same = (input: SaleTaxInput) => xx(input) ? { ...known(input), taxContext: base, unknown: true as const } : known(input);
const moved = (input: SaleTaxInput) => xx(input) ? { ...known(input), taxContext: nz, unknown: true as const } : known(input);
const baseTotal = 1100;
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; pos_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `zone${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), pos_drafts: { schema: orderDraftSchema }, register_sessions: registerSessionCreator() });
});
afterEach(async () => { cleanup(); await db.remove(); });

function renderSale(cap: number, taxContextFor: typeof known | undefined, tenderGate?: (input: { method: 'cash' | 'external' }) => Promise<string | null>) {
  function Wrapper({ children }: { children: ReactNode }) {
    return <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider>;
  }
  const { result, rerender } = renderHook((props: { cap: number }) => useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test',
    capabilities: { orderCreate: props.cap }, taxContextFor, ...(tenderGate && { tenderGate }), drafts: db.pos_drafts }), { initialProps: { cap }, wrapper: Wrapper });
  return { result, rerender };
}
type Sale = ReturnType<typeof renderSale>['result'];

function cart(cap: number, platform: typeof known | undefined) {
  const { result } = renderSale(cap, platform);
  act(() => result.current.add(entries[0], traits));
  expect(result.current.order.totalMinor).toBe(baseTotal);
  return result;
}

function amounts({ lineItems, taxMinor, totalMinor, paidMinor, balanceDueMinor, payments }: Order) {
  return { lines: lineItems.map(({ id, totalMinor, taxLines }) => ({ id, totalMinor, taxLines })), taxMinor, totalMinor, paidMinor, balanceDueMinor,
    payments: payments.map(({ id, amountMinor, status }) => ({ id, amountMinor, status })) };
}

function tender(result: Sale, method: 'cash' | 'external' = 'cash') {
  act(() => result.current.startTender(method));
  expect(result.current.stage.kind).toBe('tender');
}

function refused(result: Sale) {
  act(() => result.current.startTender('cash'));
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(result.current.stage.kind).toBe('cart');
}

function clear(result: Sale) {
  act(() => { expect(result.current.setAddresses(undefined, undefined)).toBe(true); });
  expect(result.current.addresses).toStrictEqual({});
  expect(result.current.error).toBeNull();
}

async function complete(result: Sale) {
  await act(async () => { await result.current.complete(); });
  const stage = result.current.stage;
  expect(stage.kind).toBe('receipt');
  if (stage.kind !== 'receipt') throw new Error('No finalized order');
  return stage.posOrder;
}

async function resumed(cap: number, platform: typeof known, withCash = false, picked = false) {
  const sale = cart(10, platform);
  if (picked) act(() => sale.current.setCustomer(customer));
  act(() => { expect(sale.current.setAddresses(undefined, shipping)).toBe(true); });
  if (withCash) {
    tender(sale);
    act(() => { expect(sale.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
  }
  const draft = sale.current.order;
  await writeOrderDraft(db.pos_drafts, draft);
  const hook = renderSale(cap, platform);
  await act(async () => { expect(await hook.result.current.resume(draft.id)).toBeNull(); });
  expect(hook.result.current.stage.kind).toBe('cart');
  expect(hook.result.current.order.paidMinor).toBe(withCash ? 500 : 0);
  expect(hook.result.current.addressSource).toBe('entered');
  expect(hook.result.current.addresses).toStrictEqual({ shipping });
  return hook;
}

it('Z1 (row 6): below order.create 11, a guest address in an unknown zone is allowed, keeps total B, and finalizes with no taxAddress', async () => {
  const result = cart(10, same);
  act(() => { expect(result.current.setAddresses(undefined, shipping)).toBe(true); });
  expect(result.current.order.totalMinor).toBe(baseTotal);
  expect(result.current.taxLocation?.addressUsed).toBe('shipping');
  tender(result, 'external');
  const stored = await complete(result);
  expect(stored.customer).toStrictEqual({ shipping });
  expect(stored).not.toHaveProperty('taxAddress');
  const { payload } = toOrderCreateEnvelope(stored, 'till', 1, { maxVersion: 10 });
  expect(payload.customer).toBeNull();
  expect(payload).not.toHaveProperty('taxAddress');
});

it.each(['guest', 'customer'])('Z2 (rows 7, 18): at order.create 11, a hand-entered %s address in an unknown zone is refused with ADDRESS_ZONE_UNKNOWN, and nothing changes', kind => {
  const result = cart(11, same);
  if (kind === 'customer') act(() => result.current.setCustomer(customer));
  const before = amounts(result.current.order), addresses = result.current.addresses, source = result.current.addressSource;
  act(() => { expect(result.current.setAddresses(undefined, shipping)).toBe(false); });
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(result.current.addresses).toStrictEqual(addresses);
  expect(result.current.addressSource).toBe(source);
  expect(amounts(result.current.order)).toStrictEqual(before);
  act(() => { expect(result.current.setAddresses(undefined, nzAddress)).toBe(true); });
  expect(result.current.error).toBeNull();
});

it.each(['guest', 'customer'])('Z3 (rows 7, 18): startTender refuses a resumed %s sale whose entered address is in an unknown zone at 11', async kind => {
  const { result } = await resumed(11, same, false, kind === 'customer');
  refused(result);
});

it('Z4 (row 13): below 11, a customer whose address is in an unknown zone is picked and tendered at total B with no taxAddress', async () => {
  const result = cart(10, same);
  act(() => result.current.setCustomer({ ...customer, shipping }));
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(result.current.addressSource).toBe('customer');
  expect(result.current.order.totalMinor).toBe(baseTotal);
  tender(result, 'external');
  expect(await complete(result)).not.toHaveProperty('taxAddress');
});

it("Z5 (row 14, ruling amendment 1): at 11, a customer with a prefilled address in an unknown zone is picked, keeps the tax the platform's context gives, tenders, and finalizes with no taxAddress", async () => {
  const result = cart(11, same);
  act(() => result.current.setCustomer({ ...customer, shipping }));
  expect(result.current.order.customer?.id).toBe(customer.id);
  expect(result.current.addressSource).toBe('customer');
  expect(result.current.order.totalMinor).toBe(baseTotal);
  expect(result.current.taxLocation?.addressUsed).toBe('shipping');
  tender(result, 'external');
  const stored = await complete(result);
  expect(stored.customer?.shipping).toStrictEqual(shipping);
  expect(stored).not.toHaveProperty('taxAddress');
  const envelope = toOrderCreateEnvelope(stored, 'till', 1, { maxVersion: 11 });
  expect(envelope.version).toBe(11);
  expect(envelope.payload.customer?.shipping).toStrictEqual(shipping);
  expect(envelope.payload).not.toHaveProperty('taxAddress');
});

it('Z6 (row 17): below 11, a hand edit to an unknown-zone address on a customer sale is allowed at total B', () => {
  const result = cart(10, same);
  act(() => result.current.setCustomer(customer));
  expect(result.current.order.taxMinor).toBe(150);
  act(() => { expect(result.current.setAddresses(undefined, shipping)).toBe(true); });
  expect(result.current.order.totalMinor).toBe(baseTotal);
  expect(result.current.addressSource).toBe('entered');
  expect(result.current.addresses).toStrictEqual({ shipping });
});

it.each([10, 11])('Z8 (row 21): Clear is allowed at caps 10 and 11 while the zone is unknown', async cap => {
  const { result } = await resumed(cap, same);
  clear(result);
  expect(result.current.order.totalMinor).toBe(baseTotal);
});

it('Z9 (ruling amendment 1): Clear always works as the exit from addressTenderRefusal, after which startTender proceeds', async () => {
  const { result } = await resumed(11, same);
  refused(result);
  clear(result);
  tender(result);
});

it('Z9b (RULED 2a): on a sale holding captured cash, Clear works as the exit when it leaves every amount equal, and tender then proceeds', async () => {
  const { result } = await resumed(11, same, true);
  const before = amounts(result.current.order);
  refused(result);
  clear(result);
  expect(amounts(result.current.order)).toStrictEqual(before);
  tender(result);
});

it('Z9c (RULED 2a): on a sale holding captured cash, Clear is refused when it would move the tax, and every amount stays', async () => {
  const { result } = await resumed(11, moved, true);
  const before = amounts(result.current.order);
  expect(before.taxMinor).toBe(150);
  act(() => { expect(result.current.setAddresses(undefined, undefined)).toBe(false); });
  expect(result.current.error).toBe(ADDRESS_CHANGE_REFUSED);
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(amounts(result.current.order)).toStrictEqual(before);
});

it('Z12 (RULED 3): a sale holding captured cash whose Clear would move the tax is not refused; it tenders with every amount unchanged and no taxAddress', async () => {
  const { result } = await resumed(11, moved, true);
  const before = amounts(result.current.order);
  tender(result);
  expect(amounts(result.current.order)).toStrictEqual(before);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: before.balanceDueMinor })).not.toBeNull(); });
  const stored = await complete(result);
  expect(stored).not.toHaveProperty('taxAddress');
  const { version, payload } = toOrderCreateEnvelope(stored, 'till', 1, { maxVersion: 11 });
  expect(version).toBe(11);
  expect(payload).not.toHaveProperty('taxAddress');
  expect(payload.customer).toStrictEqual({ shipping });
});

it('Z13 (RULED 3): a reopened paid guest order with an unplaceable address tenders with the tax it was sold with and no taxAddress', async () => {
  const fresh = cart(10, moved);
  act(() => { expect(fresh.current.setAddresses(undefined, shipping)).toBe(true); });
  tender(fresh, 'external');
  const sold = fresh.current.order, stored = await complete(fresh);
  expect(sold.taxMinor).toBe(150);
  await db.pos_orders.insert({ ...stored, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Total mismatch' } });
  const draftId = await reopenRefusedOrder(stored.id, { orders: db.pos_orders, drafts: db.pos_drafts, sessions: db.register_sessions,
    taxContext: base, taxContextFor: moved, now: () => new Date('2026-10-07T12:00:00.000Z') });
  const { result } = renderSale(11, moved);
  await act(async () => { expect(await result.current.resume(draftId)).toBeNull(); });
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(result.current.addressSource).toBe('entered');
  const lineAmounts = (order: Order) => order.lineItems.map(({ totalMinor, taxLines }) => ({ totalMinor, taxLines }));
  expect(lineAmounts(result.current.order)).toStrictEqual(lineAmounts(sold));
  expect(result.current.order.taxMinor).toBe(sold.taxMinor);
  expect(result.current.order.paidMinor).toBe(sold.totalMinor);
  const before = amounts(result.current.order);
  tender(result, 'external');
  expect(amounts(result.current.order)).toStrictEqual(before);
  expect(await complete(result)).not.toHaveProperty('taxAddress');
});

it('Z14 (RULED 3): the cash-leg route: void the cash, Clear, then tender', async () => {
  const { result } = await resumed(11, moved, true);
  act(() => { expect(result.current.voidTender(result.current.order.payments[0].id)).toBe(true); });
  expect(result.current.order.paidMinor).toBe(0);
  refused(result);
  clear(result);
  expect(result.current.order.totalMinor).toBe(baseTotal);
  tender(result);
});

it.each(['same', 'moved'] as const)('Z15 (RULED 3): the cap rises to 11 mid-sale on a sale holding captured cash, %s', async which => {
  const { result, rerender } = await resumed(10, which === 'same' ? same : moved, true);
  const before = amounts(result.current.order);
  rerender({ cap: 11 });
  if (which === 'same') {
    refused(result);
    clear(result);
    expect(amounts(result.current.order)).toStrictEqual(before);
  }
  tender(result);
  expect(amounts(result.current.order)).toStrictEqual(before);
});

it('Z10 (flag off): with no taxContextFor, a guest address at 11 is allowed and tenders', () => {
  const result = cart(11, undefined);
  act(() => { expect(result.current.setAddresses(undefined, shipping)).toBe(true); });
  expect(result.current.addresses).toStrictEqual({ shipping });
  tender(result);
});

it('Z11: saleTaxContexts never marks a zone unknown, matched or not', () => {
  expect(known({ shipping: nzAddress })).not.toHaveProperty('unknown');
  expect(known({ shipping })).not.toHaveProperty('unknown');
  expect(saleTaxContexts(settings, { orderCreateVersion: 7 })({ shipping })).not.toHaveProperty('unknown');
});

it('Z16 (re-derive P1): addTender in the cart is refused with ADDRESS_ZONE_UNKNOWN where startTender is, and no money is taken', async () => {
  const { result } = await resumed(11, moved);
  refused(result);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(result.current.order.paidMinor).toBe(0);
  expect(result.current.order.payments).toStrictEqual([]);
  refused(result);
});

it('Z16b (re-derive P2): setTender in the cart takes no external payment for a refused sale, and complete leaves it in the cart', async () => {
  const { result } = await resumed(11, same);
  refused(result);
  act(() => result.current.setTender({ method: 'external', amountMinor: result.current.order.totalMinor }));
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(result.current.order.payments).toStrictEqual([]);
  expect(result.current.order.paidMinor).toBe(0);
  await act(async () => { await result.current.complete(); });
  expect(result.current.stage.kind).toBe('cart');
});

it('Z16c: after Clear, addTender accepts cash in the cart without an error', async () => {
  const { result } = await resumed(11, moved);
  clear(result);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).not.toBeNull(); });
  expect(result.current.error).toBeNull();
});

it('Z17 (re-derive P4): raising the cap to 11 while the tender gate is pending leaves the sale in the cart with ADDRESS_ZONE_UNKNOWN', async () => {
  let release!: (refusal: string | null) => void;
  const gate = () => new Promise<string | null>(resolve => { release = resolve; });
  const { result, rerender } = renderSale(10, same, gate);
  act(() => result.current.add(entries[0], traits));
  act(() => { expect(result.current.setAddresses(undefined, shipping)).toBe(true); });
  await act(async () => { result.current.startTender('cash'); });
  rerender({ cap: 11 });
  await act(async () => { release(null); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(result.current.stage.kind).toBe('cart');
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
});

it('Z18 (re-derive P3): Clear on a refused customer sale holding captured cash preserves every amount and allows tender', async () => {
  const { result } = await resumed(11, same, true, true);
  const before = amounts(result.current.order);
  refused(result);
  clear(result);
  expect(amounts(result.current.order)).toStrictEqual(before);
  tender(result);
});

it.each([
  ['billing', nzAddress, undefined],
  ['shipping', undefined, nzAddress],
  ['unplaceable billing', shipping, undefined],
  ['unplaceable shipping', undefined, shipping],
] as const)('Z19: a one-sided %s edit on a sale holding captured cash is refused and preserves the address and every amount', async (_side, billing, delivery) => {
  const { result } = await resumed(11, same, true);
  const before = amounts(result.current.order);
  act(() => { expect(result.current.setAddresses(billing, delivery)).toBe(false); });
  expect(result.current.error).toBe(ADDRESS_CHANGE_REFUSED);
  expect(result.current.addresses).toStrictEqual({ shipping });
  expect(amounts(result.current.order)).toStrictEqual(before);
});

it('Z20: voiding the cash at tender refuses new money until Back and Clear', async () => {
  const { result } = await resumed(11, moved, true);
  tender(result);
  act(() => { expect(result.current.voidTender(result.current.order.payments[0].id)).toBe(true); });
  expect(result.current.order.paidMinor).toBe(0);
  expect(result.current.stage.kind).toBe('tender');
  const beforeAdd = amounts(result.current.order);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: beforeAdd.balanceDueMinor })).toBeNull(); });
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeAdd);

  const beforeSet = amounts(result.current.order), payments = result.current.order.payments;
  act(() => result.current.setTender({ method: 'cash', amountMinor: beforeSet.balanceDueMinor }));
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(result.current.order.payments).toStrictEqual(payments);
  expect(amounts(result.current.order)).toStrictEqual(beforeSet);

  act(() => result.current.cancelTender());
  expect(result.current.stage.kind).toBe('cart');
  clear(result);
  tender(result);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: result.current.order.balanceDueMinor })).not.toBeNull(); });
  expect(result.current.error).toBeNull();
  expect(result.current.order.totalMinor).toBe(baseTotal);
  expect(result.current.order.balanceDueMinor).toBe(0);
});

it('Z21: after the cap rises and the pending payment fails, tender refuses new money', async () => {
  const { result, rerender } = await resumed(10, moved);
  tender(result);
  let leg!: string | null;
  act(() => { leg = result.current.addTender({ method: 'external', status: 'pending', amountMinor: result.current.order.balanceDueMinor }); });
  expect(leg).toEqual(expect.any(String));
  rerender({ cap: 11 });
  act(() => { expect(result.current.setTenderStatus(leg!, 'failed')).toBe(true); });
  expect(result.current.order.paidMinor).toBe(0);
  expect(result.current.stage.kind).toBe('tender');
  const beforeAdd = amounts(result.current.order);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: beforeAdd.balanceDueMinor })).toBeNull(); });
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeAdd);

  const beforeSet = amounts(result.current.order), payments = result.current.order.payments;
  act(() => result.current.setTender({ method: 'cash', amountMinor: beforeSet.balanceDueMinor }));
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(result.current.order.payments).toStrictEqual(payments);
  expect(amounts(result.current.order)).toStrictEqual(beforeSet);
});

it.each(['in motion', 'captured', 'below 11'] as const)('Z22: tender still accepts cash — %s', async which => {
  const { result, rerender } = await resumed(10, which === 'captured' ? same : moved, which !== 'in motion');
  tender(result);
  if (which === 'in motion') {
    act(() => { expect(result.current.addTender({ method: 'external', status: 'pending', amountMinor: result.current.order.balanceDueMinor - 100 })).toEqual(expect.any(String)); });
  }
  if (which === 'below 11') {
    act(() => { expect(result.current.voidTender(result.current.order.payments[0].id)).toBe(true); });
    expect(result.current.order.paidMinor).toBe(0);
  } else {
    rerender({ cap: 11 });
  }
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 100 })).toEqual(expect.any(String)); });
  expect(result.current.error).toBeNull();
});

it('Z23: a pre-filled external leg does not allow new money after the captured cash is voided', async () => {
  const { result } = await resumed(11, moved, true);
  tender(result, 'external');
  const cash = result.current.order.payments.find((p) => p.method === 'cash');
  expect(cash).toBeDefined();
  act(() => { expect(result.current.voidTender(cash!.id)).toBe(true); });
  expect(result.current.stage.kind).toBe('tender');
  expect(result.current.order.payments.some((p) => p.method === 'external')).toBe(true);

  const beforeAdd = amounts(result.current.order);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500 })).toBeNull(); });
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeAdd);

  const beforeSet = amounts(result.current.order);
  act(() => result.current.setTender({ method: 'external', amountMinor: beforeSet.totalMinor }));
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeSet);
});

it('Z24: after the cap rises, a fully pre-filled external tender cannot finalize until Back and Clear', async () => {
  const { result, rerender } = await resumed(10, moved);
  tender(result, 'external');
  rerender({ cap: 11 });
  expect(result.current.stage.kind).toBe('tender');
  expect(result.current.order.paidMinor).toBe(result.current.order.totalMinor);

  const beforeSet = amounts(result.current.order);
  act(() => result.current.setTender({ method: 'external', amountMinor: beforeSet.totalMinor }));
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeSet);

  const beforeComplete = amounts(result.current.order);
  await act(async () => { await result.current.complete(); });
  expect(result.current.stage.kind).toBe('tender');
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeComplete);

  act(() => result.current.cancelTender());
  expect(result.current.stage.kind).toBe('cart');
  clear(result);
  tender(result, 'external');
  expect((await complete(result)).totalMinor).toBe(baseTotal);
});

it('Z25 (RULED 3): complete() finalizes a sale at tender that holds captured cash, even where Clear would move no tax', async () => {
  const { result, rerender } = await resumed(10, same, true);
  tender(result);
  rerender({ cap: 11 });
  expect(result.current.stage.kind).toBe('tender');
  expect(result.current.order.paidMinor).toBe(500);

  act(() => result.current.setTender({ method: 'cash', amountMinor: result.current.order.balanceDueMinor }));
  expect(result.current.error).not.toBe(ADDRESS_ZONE_UNKNOWN);
  const stored = await complete(result);
  expect(stored.totalMinor).toBe(baseTotal);
});

it('Z26: after the cap rises, a pre-filled external leg in the cart cannot finalize until it is removed and the address is cleared', async () => {
  const { result, rerender } = await resumed(10, moved);
  act(() => result.current.setTender({ method: 'external', amountMinor: result.current.order.totalMinor }));
  expect(result.current.error).toBeNull();
  rerender({ cap: 11 });
  expect(result.current.stage.kind).toBe('cart');
  expect(result.current.order.paidMinor).toBe(result.current.order.totalMinor);

  const beforeComplete = amounts(result.current.order);
  await act(async () => { await result.current.complete(); });
  expect(result.current.stage.kind).toBe('cart');
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeComplete);

  const external = result.current.order.payments.find((p) => p.method === 'external');
  expect(external).toBeDefined();
  act(() => result.current.removeTender(external!.id));
  expect(result.current.error).toBeNull();
  clear(result);
  tender(result, 'external');
  expect((await complete(result)).totalMinor).toBe(baseTotal);
});

it('Z26b: after the cap rises, a pre-filled external leg in the cart lets in no new money', async () => {
  const { result, rerender } = await resumed(10, moved);
  act(() => result.current.setTender({ method: 'external', amountMinor: result.current.order.totalMinor }));
  expect(result.current.error).toBeNull();
  rerender({ cap: 11 });
  expect(result.current.order.paidMinor).toBe(result.current.order.totalMinor);

  expect(result.current.stage.kind).toBe('cart');
  const beforeAdd = amounts(result.current.order);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 100 })).toBeNull(); });
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeAdd);

  expect(result.current.stage.kind).toBe('cart');
  const beforeSet = amounts(result.current.order);
  act(() => result.current.setTender({ method: 'external', amountMinor: beforeSet.totalMinor }));
  expect(result.current.error).toBe(ADDRESS_ZONE_UNKNOWN);
  expect(amounts(result.current.order)).toStrictEqual(beforeSet);
});
