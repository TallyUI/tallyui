import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { ServerCapabilities, StoreSettings } from '@tallyui/core';
import { orderDraftSchema, type Order } from '../order';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { TaxProvider } from '../tax';
import { taxProviderProps } from '../store-settings';
import { CUSTOM_FACT_REFUSED, useSale } from './use-sale';

const settings: StoreSettings = {
  currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 190000 }, taxRates: {},
  taxClassSlugs: ['standard'], shippingTaxClass: 'inherit',
};
const both = { virtual: true, downloadable: true } as const;
const gift = { name: 'E-gift design', priceMinor: 500 };
type Sale = { current: ReturnType<typeof useSale> };

describe('useSale addCustomLine virtual and downloadable (ADR-099)', () => {
  let db: RxDatabase<{ pos_drafts: RxCollection; pos_orders: RxCollection<PosOrder>; register_sessions: RegisterSessionCollection }>;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `salefacts${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(),
      register_sessions: registerSessionCreator() });
  });
  afterEach(async () => { cleanup(); await db.remove(); });

  function saleWith(capabilities: ServerCapabilities) {
    function Wrapper({ children }: { children: ReactNode }) {
      return <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider>;
    }
    return renderHook(() => useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities, drafts: db.pos_drafts }), { wrapper: Wrapper }).result;
  }
  function add(result: Sale, input: Parameters<ReturnType<typeof useSale>['addCustomLine']>[0]) {
    let added: ReturnType<ReturnType<typeof useSale>['addCustomLine']> | undefined;
    act(() => { added = result.current.addCustomLine(input); });
    return added;
  }
  const facts = (order: Order) => order.lineItems.map(({ virtual, downloadable }) => ({ virtual, downloadable }));
  function finalized(order: Order) {
    return finalizeOrder({ ...order, payments: [{ id: 'cash-1', method: 'cash', amountMinor: order.totalMinor }],
      paidMinor: order.totalMinor, balanceDueMinor: 0 }, { capabilities: { orderCreate: 14, customLineFacts: both } });
  }

  it('F1 refuses a fact with no trait and adds no line; false is absent', () => {
    const result = saleWith({ orderCreate: 14 });
    expect(add(result, { ...gift, virtual: true })).toBe(CUSTOM_FACT_REFUSED);
    expect(add(result, { ...gift, downloadable: true })).toBe(CUSTOM_FACT_REFUSED);
    expect(result.current.order.lineItems).toHaveLength(0);
    expect(add(result, { ...gift, virtual: false, downloadable: false })).toMatchObject({ id: expect.any(String) });
    expect(result.current.order.lineItems[0]).not.toHaveProperty('virtual');
    expect(result.current.order.lineItems[0]).not.toHaveProperty('downloadable');
  });

  it('F2 refuses a listed fact below order.create 14', () => {
    const result = saleWith({ orderCreate: 13, customLineFacts: both });
    expect(add(result, { ...gift, virtual: true })).toBe(CUSTOM_FACT_REFUSED);
    expect(add(result, { ...gift, downloadable: true })).toBe(CUSTOM_FACT_REFUSED);
    expect(result.current.order.lineItems).toHaveLength(0);
  });

  it('F3 adds a listed fact and refuses an unlisted one', () => {
    const result = saleWith({ orderCreate: 14, customLineFacts: { virtual: true } });
    expect(add(result, { ...gift, virtual: true })).toMatchObject({ id: expect.any(String) });
    expect(add(result, { ...gift, downloadable: true })).toBe(CUSTOM_FACT_REFUSED);
    expect(add(result, { ...gift, ...both })).toBe(CUSTOM_FACT_REFUSED);
    expect(facts(result.current.order)).toStrictEqual([{ virtual: true, downloadable: undefined }]);
  });

  it('F4 keeps both facts through park and resume', async () => {
    const result = saleWith({ orderCreate: 14, customLineFacts: both });
    add(result, { ...gift, ...both });
    const draftId = result.current.order.id;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    expect(result.current.order.lineItems).toHaveLength(0);
    await act(async () => { expect(await result.current.resume(draftId)).toBeNull(); });
    expect(result.current.order.id).toBe(draftId);
    expect(facts(result.current.order)).toStrictEqual([both]);
  });

  it('F5 finalize stores both facts in the line\'s custom', () => {
    const result = saleWith({ orderCreate: 14, customLineFacts: both });
    add(result, { ...gift, ...both });
    expect(finalized(result.current.order).lines[0].custom).toStrictEqual({ name: 'E-gift design', taxStatus: 'taxable', ...both });
  });

  it('F6 reopen restores both facts on the draft\'s line', async () => {
    const result = saleWith({ orderCreate: 14, customLineFacts: both });
    add(result, { ...gift, ...both });
    const order = finalized(result.current.order);
    await db.pos_orders.insert({ ...order, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Total mismatch' } });
    const id = await reopenRefusedOrder(order.id, { orders: db.pos_orders, drafts: db.pos_drafts, sessions: db.register_sessions,
      taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
    const draft = JSON.parse(String((await db.pos_drafts.findOne(id).exec())!.toJSON().data)) as Order;
    expect(facts(draft)).toStrictEqual([both]);
  });
});
