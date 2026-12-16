import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema, PARKED_SALE_DISCARDED, stampDiscarded, writeOrderDraft } from '../order';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { useSale } from './use-sale';

const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const record = { at: '2026-12-16T12:00:00.000Z', sessionId: 'session', approvedBy: 'manager' };
let db: RxDatabase;

beforeEach(async () => {
  db = await createRxDatabase({ name: `discarded${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
});
afterEach(async () => { cleanup(); await db.remove(); });

async function setup() {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 },
    storeOrder: { id: 'store-order', revision: '1' } });
  builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1500, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1000, sessionId: record.sessionId });
  const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
  const doc = (await db.pos_drafts.findOne(id).exec())!;
  const { result } = renderHook(() => useSale(pricing, { drafts: db.pos_drafts, registerId: 'register', cashierRef: 'cashier', capabilities: { orderCreate: 2 } }),
    { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  return { id, doc, result };
}

it.each(['resume', 'switchSale'] as const)('S1/S2: %s refuses a discarded draft', async action => {
  const { id, doc, result } = await setup();
  const stamped = await doc.incrementalPatch({ data: stampDiscarded(doc.data, record) });
  await act(async () => { expect(await result.current[action](id)).toBe(PARKED_SALE_DISCARDED); });
  expect(result.current.order.lineItems).toEqual([]);
  expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(stamped.revision);
});

it('S3: a parked draft stops holding its store order once discarded', async () => {
  const { doc, result } = await setup();
  expect(await result.current.holdsStoreOrder('store-order')).toBe(true);
  await doc.incrementalPatch({ data: stampDiscarded(doc.data, record) });
  expect(await result.current.holdsStoreOrder('store-order')).toBe(false);
});
