// #3396 cause 4: a sale whose completion is still running is never restored, resumed or completed beside it.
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
const restored = (till: ReturnType<typeof mount>) => waitFor(() => expect(till.result.current.restored).not.toBeNull());

describe('a completion still running when the till mounts again', () => {
  it('R1 the save lands after the till went away: the sale is stored once', async () => {
    await stored(1000, true);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const slow = async (sold: PosOrder) => { await waiting; await db.pos_orders.insert(sold); };
    const first = mount({ onSaleCompleted: slow });
    await restored(first);
    await settle();
    let running!: Promise<unknown>;
    act(() => { running = Promise.resolve(first.result.current.complete()); });
    await settle();
    expect(first.result.current.saving).toBe(true);
    first.unmount();
    const second = mount();
    await settle();
    await act(async () => { await second.result.current.complete(); });
    await act(async () => { release(); await running; });
    await settle();
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });
});
