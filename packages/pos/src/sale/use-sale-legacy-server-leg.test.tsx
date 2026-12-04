import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { useSale } from './use-sale';

const localId = '1733300000000-3';
const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const tender = { method: 'external', captureMode: 'server', status: 'captured', amountMinor: 500 } as const;
let db: RxDatabase<{ pos_drafts: RxCollection; pos_orders: RxCollection<PosOrder> }>;

beforeEach(async () => {
  db = await createRxDatabase({ name: `legacycard${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
});

afterEach(async () => { cleanup(); await db.remove(); });

function Wrapper({ children }: { children: ReactNode }) {
  return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
}

function renderSale(version = 12) {
  return renderHook((orderCreate: number) => useSale(pricing, { registerId: 'reg', cashierRef: 'cashier', drafts: db.pos_drafts,
    capabilities: { orderCreate }, onSaleCompleted: async order => { await db.pos_orders.insert(order); },
  }), { wrapper: Wrapper, initialProps: version });
}

async function resumeLegacy(version?: number) {
  const builder = createOrderBuilder({ currency: pricing.currency, taxContext: createTaxContext(taxProviderProps(pricing)) });
  builder.addLine({ productId: 'custom:shirt', custom: true, name: 'Shirt', unitPrice: { amount: 500, currency: 'EUR' } });
  builder.addPayment({ ...tender, id: localId });
  const draft = builder.getSnapshot();
  await writeOrderDraft(db.pos_drafts, draft);
  const hook = renderSale(version);
  await act(async () => { expect(await hook.result.current.resume(draft.id)).toBeNull(); });
  return hook;
}

it('SL1 completes a parked legacy leg with a separate stored id and a warning naming it', async () => {
  const { result } = await resumeLegacy();
  await act(() => result.current.complete());
  const stored = (await db.pos_orders.findOne().exec())!.toJSON();
  expect(stored.payments).toHaveLength(1);
  const [payment] = stored.payments;
  expect(payment.id).toMatch(uuid7);
  expect(payment.id).not.toBe(localId);
  expect(payment.legacyLegId).toBe(localId);
  expect(result.current.order.payments[0]).toMatchObject({ id: localId, serverPaymentId: payment.id });
  expect(stored.localWarnings).toEqual([{ code: 'payment_id_renewed', paymentId: payment.id }]);
});

it('SL2 / SL4 keeps local lookups and reuses the first UUID after finalize refuses the sale', async () => {
  const { result, rerender } = await resumeLegacy(4);
  await act(() => result.current.complete());
  expect(result.current.error).toContain('finalize: fees, shipping and custom lines need the store to accept order.create version 5');
  expect(await db.pos_orders.findOne().exec()).toBeNull();
  const { serverPaymentId } = result.current.order.payments[0];
  expect(serverPaymentId).toMatch(uuid7);
  expect(result.current.tenderAmount(localId)).toBe(500);
  expect(result.current.tenderAmount(serverPaymentId!)).toBeNull();
  rerender(12);
  await act(() => result.current.complete());
  const stored = (await db.pos_orders.findOne().exec())!.toJSON();
  expect(stored.payments[0].id).toBe(serverPaymentId);
});

it('SL3 completes a new server leg under its collected UUID with no renewal', async () => {
  const { result } = renderSale();
  act(() => { result.current.addCustomLine({ name: 'Shirt', priceMinor: 500 }); });
  act(() => { result.current.addTender(tender); });
  const { id } = result.current.order.payments[0];
  expect(id).toMatch(uuid7);
  await act(() => result.current.complete());
  expect(result.current.order.payments[0].id).toBe(id);
  expect(result.current.order.payments[0]).not.toHaveProperty('serverPaymentId');
  const stored = (await db.pos_orders.findOne().exec())!.toJSON();
  expect(stored.payments[0].id).toBe(id);
  expect(stored.payments[0]).not.toHaveProperty('legacyLegId');
  expect(stored.localWarnings ?? []).toEqual([]);
});
