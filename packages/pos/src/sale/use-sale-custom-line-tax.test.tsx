import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { ServerCapabilities, StoreSettings } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema } from '../order';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { changeOverCash, finalizeOrder } from '../pos-order/finalize';
import { createTaxContext, TaxProvider } from '../tax';
import { taxProviderProps } from '../store-settings';
import { CUSTOM_FACT_REFUSED, SALE_HAS_PAYMENT, useSale } from './use-sale';

const settings: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 100000, reduced: 50000 }, taxRates: {},
  taxClassSlugs: ['standard'], shippingTaxClass: 'inherit' };
const wooRate = { label: 'VAT', priority: 1, compound: false, shipping: true };
const wooSettings: StoreSettings = { ...settings, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, taxClassSlugs: ['standard', 'reduced'],
  taxRates: { standard: [{ ...wooRate, id: 1, code: 'VAT-S', rate: '10.0000' }], reduced: [{ ...wooRate, id: 2, code: 'VAT-R', rate: '5.0000' }] } };
const customLineFacts = { virtual: true, downloadable: true } as const;
const recording: ServerCapabilities = { orderCreate: 14, customLineFacts };
type Patch = Parameters<ReturnType<typeof useSale>['updateLine']>[1];

describe('useSale updateLine on a custom line\'s tax and facts (ADR-092, ADR-099)', () => {
  let db: RxDatabase<{ pos_drafts: RxCollection }>;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `linetax${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  });
  afterEach(async () => { cleanup(); await db.remove(); });

  /** A till with the custom lines A 10.00 and B 10.00, both at the standard rate. */
  function till(capabilities: ServerCapabilities, store = settings, names = ['A', 'B']) {
    const { result } = renderHook(() => useSale(store, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities, drafts: db.pos_drafts }),
      { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(store)}>{children}</TaxProvider> });
    for (const name of names) act(() => { expect(result.current.addCustomLine({ name, priceMinor: 1000 })).toMatchObject({ id: expect.any(String) }); });
    const update = (patch: Patch, line = 0) => {
      let refusal: string | null | undefined;
      act(() => { refusal = result.current.updateLine(result.current.order.lineItems[line].id, patch); });
      return refusal;
    };
    const parkAndResume = async () => {
      const { id } = result.current.order;
      await act(async () => { expect(await result.current.park()).toBeNull(); });
      expect(result.current.order.lineItems).toHaveLength(0);
      await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    };
    return { result, update, parkAndResume };
  }

  it('LT7 row 13: a sale with a payment refuses the tax edit and keeps the order', async () => {
    const { result, update, parkAndResume } = till(recording);
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 500, status: 'captured' })).toEqual(expect.any(String)); });
    await parkAndResume();
    expect(result.current.stage.kind).toBe('cart');
    const before = result.current.order;
    expect(update({ taxClass: 'reduced', virtual: true })).toBe(SALE_HAS_PAYMENT);
    expect(result.current.error).toBe(SALE_HAS_PAYMENT);
    expect(result.current.order).toEqual(before);
  });

  it.each(['pending', 'authorized'] as const)('LT24: a payment in motion (%s) refuses the tax edit and keeps the order', (status) => {
    const { result, update } = till(recording);
    act(() => {
      const id = result.current.addTender({ method: 'external', amountMinor: 500, status: 'pending' });
      if (status === 'authorized') expect(result.current.setTenderStatus(id!, 'authorized')).toBe(true);
    });
    expect(result.current.order.payments[0].status).toBe(status);
    const before = result.current.order;
    for (const patch of [{ taxClass: 'reduced' }, { taxStatus: 'none' }] as const) expect(update(patch)).toBe(SALE_HAS_PAYMENT);
    expect(result.current.error).toBe(SALE_HAS_PAYMENT);
    expect(result.current.order).toEqual(before);
  });

  it.each<[string, ServerCapabilities]>([['order.create 13', { ...recording, orderCreate: 13 }],
    ['only downloadable listed', { orderCreate: 14, customLineFacts: { downloadable: true } }]])('LT8: %s refuses virtual, and takes false', (_name, capabilities) => {
    const { result, update } = till(capabilities), before = result.current.order;
    expect(update({ virtual: true, taxClass: 'reduced', name: 'Other' })).toBe(CUSTOM_FACT_REFUSED);
    expect(result.current.order).toEqual(before);
    expect(update({ virtual: false, downloadable: false })).toBeNull();
    expect(result.current.order.lineItems[0]).not.toHaveProperty('virtual');
  });

  it('LT8: a listed fact is taken', () => {
    const { result, update } = till({ orderCreate: 14, customLineFacts: { virtual: true } });
    expect(update({ virtual: true })).toBeNull();
    expect(result.current.order.lineItems[0].virtual).toBe(true);
    expect(update({ downloadable: true })).toBe(CUSTOM_FACT_REFUSED);
  });

  it('LT9: order.create carries the edited class, status and fact', () => {
    const { result, update } = till(recording);
    expect(update({ taxClass: 'reduced', virtual: true })).toBeNull();
    expect(update({ taxStatus: 'none' }, 1)).toBeNull();
    const { order } = result.current;
    expect(order.totalMinor).toBe(2050);
    const finished = finalizeOrder({ ...order, payments: [{ id: 'cash-1', method: 'cash', amountMinor: order.totalMinor }],
      paidMinor: order.totalMinor, balanceDueMinor: 0 }, { capabilities: recording });
    const { payload } = toOrderCreateEnvelope(finished, 'device_1', 1, { maxVersion: 14, customLineFacts });
    expect(payload.lines.map((line) => line.custom)).toStrictEqual([
      { name: 'A', taxClass: 'reduced', taxStatus: 'taxable', virtual: true }, { name: 'B', taxStatus: 'none' }]);
  });

  it('LT10: park and resume give the edited tax and facts back, with the same total', async () => {
    const { result, update, parkAndResume } = till(recording);
    expect(update({ taxClass: 'reduced', ...customLineFacts })).toBeNull();
    expect(update({ taxClass: 'reduced', taxStatus: 'none' }, 1)).toBeNull();
    await parkAndResume();
    expect(result.current.order.lineItems).toMatchObject([{ name: 'A', taxClass: 'reduced', ...customLineFacts }, { name: 'B', taxClass: 'reduced', taxStatus: 'none' }]);
    expect(result.current.order.lineItems[0]).not.toHaveProperty('taxStatus');
    expect(result.current.order).toMatchObject({ taxMinor: 50, totalMinor: 2050 });
  });

  /** A store order of 43.00 (a product, a custom line and shipping) on which the store holds `paidMinor`, parked and resumed. */
  async function storeOrder(paidMinor: number) {
    const { result, update, parkAndResume } = till(recording, wooSettings, []);
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(wooSettings)),
      storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } });
    builder.addLine({ productId: '7', name: 'P', storeLineId: '1', taxClass: 'reduced', unitPrice: { amount: 2000, currency: 'EUR' } });
    builder.addLine({ productId: 'custom:1', custom: true, name: 'A', storeLineId: '2', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addShipping({ name: 'Post', amountMinor: 1000, storeLineId: '3' });
    builder.addPayment({ method: 'external', amountMinor: paidMinor, reference: 'Cash', storePaymentId: 'p1', locked: true, status: 'captured' });
    act(() => { expect(result.current.openStoreOrder(builder.getSnapshot())).toBeNull(); });
    await parkAndResume();
    return { result, update };
  }

  it('LT19: a resumed store order with the store\'s payment takes the edit, and inherited shipping follows', async () => {
    const { result, update } = await storeOrder(1000);
    expect(result.current.order).toMatchObject({ storeOrder: { id: '41' }, payments: [{ storePaymentId: 'p1', locked: true }], taxMinor: 300, totalMinor: 4300 });
    expect(update({ taxClass: 'reduced' }, 1)).toBeNull();
    expect(result.current.order).toMatchObject({ taxMinor: 200, totalMinor: 4200 });
  });

  it('LT25: the store\'s payment stays as it is under the edit, and the balance follows the new total', async () => {
    const { result, update } = await storeOrder(1000);
    const [payment] = result.current.order.payments;
    expect(result.current.order).toMatchObject({ paidMinor: 1000, balanceDueMinor: 3300, changeDueMinor: 0 });
    expect(update({ taxClass: 'reduced' }, 1)).toBeNull();
    expect(result.current.order.payments).toEqual([payment]);
    expect(result.current.order).toMatchObject({ totalMinor: 4200, paidMinor: 1000, balanceDueMinor: 3200, changeDueMinor: 0 });
  });

  it('LT26: a store order the store holds in full gives no cash back after a cheaper edit', async () => {
    const { result, update } = await storeOrder(4300);
    const [payment] = result.current.order.payments;
    expect(update({ taxClass: 'reduced' }, 1)).toBeNull();
    expect(result.current.order.payments).toEqual([payment]);
    expect(result.current.order).toMatchObject({ totalMinor: 4200, paidMinor: 4300, balanceDueMinor: 0 });
    expect(changeOverCash(result.current.order)).toBe(0);
  });
});
