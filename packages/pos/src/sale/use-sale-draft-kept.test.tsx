// #3396 causes 1, 2 and 4: an open sale is never lost, doubled or stored twice when one write fails or comes late.
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const at = '2026-12-23T10:00:00.000Z', registerId = 'register-1', sessionId = 's1';
type Options = Partial<Parameters<typeof useSale>[1]>;
let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: `kept${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

function mount(options: Options = {}) {
  return renderHook(() => useSale(pricing, { registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 },
    session: { id: sessionId, sessions: db.register_sessions }, orders: db.pos_orders, drafts: db.pos_drafts,
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); }, ...options,
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
}
/** A stored sale of 10.00 holding `held` in cash: parked, or left live by a till that went away. */
async function stored(held: number, live = false) {
  const b = createOrderBuilder({ currency: 'EUR', taxContext });
  b.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  if (held) b.addPayment({ id: uuidv7(), method: 'cash', amountMinor: held, takenAt: at, sessionId });
  await writeOrderDraft(db.pos_drafts, b.getSnapshot(), undefined, live ? { live: { sessionId, registerId, at } } : {});
  return b.getSnapshot().id;
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
const drafts = async () => (await db.pos_drafts.find().exec()).map(doc => JSON.parse(doc.toJSON().data));
const restored = (till: ReturnType<typeof mount>) => waitFor(() => expect(till.result.current.restored).not.toBeNull());

describe('cause 1: a resumed sale is stored at every moment', () => {
  it.each([['parked', false], ['live', true]] as const)('K1 a %s sale whose next write fails is still stored', async (_, live) => {
    const id = await stored(400, live);
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    const till = mount();
    if (live) await restored(till);
    else await act(async () => { expect(await till.result.current.resume(id)).toBeNull(); });
    await settle();
    expect(upsert).toHaveBeenCalled();
    till.unmount();
    upsert.mockRestore();
    expect(await drafts()).toMatchObject([{ id, payments: [{ amountMinor: 400 }] }]);
  });

  it('K2 a cancelled payment does not come back as held when the next write fails', async () => {
    const id = await stored(400, true);
    const till = mount();
    await restored(till);
    await settle();
    const [leg] = till.result.current.order.payments;
    const upsert = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValue(new Error('disk full'));
    act(() => { till.result.current.voidTender(leg.id); });
    expect(till.result.current.order.payments).toMatchObject([{ status: 'voided' }]);
    await settle();
    till.unmount();
    upsert.mockRestore();
    const again = mount();
    await restored(again);
    expect(again.result.current.order).toMatchObject({ id, balanceDueMinor: 1000 });
  });
});

describe('cause 2: a live draft that newSale() left behind', () => {
  it('K3 is not restored beside the copy the app parked', async () => {
    const id = await stored(0, true);
    const till = mount();
    await waitFor(() => expect(till.result.current.order.lineItems).toHaveLength(1));
    await settle();
    expect(await drafts()).toMatchObject([{ id, live: {} }]);
    vi.spyOn(db.pos_drafts.storageInstance, 'bulkWrite').mockRejectedValueOnce(new Error('disk gone'));
    act(() => till.result.current.newSale());
    await settle();
    till.unmount();
    vi.restoreAllMocks();
    const again = mount();
    await settle();
    expect(again.result.current.order.lineItems).toEqual([]);
    expect(await drafts()).toEqual([]);
  });
});

