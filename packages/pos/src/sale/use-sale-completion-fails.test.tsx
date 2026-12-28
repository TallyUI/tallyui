// #3396 cause 3: a completion that fails before its order exists keeps the payment the cashier just confirmed.
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { posOrderCollection, uuidv7 } from '../pos-order';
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
  db = await createRxDatabase({ name: `fails${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

function mount(options: Options = {}) {
  return renderHook(() => useSale(pricing, { registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 },
    session: { id: sessionId, sessions: db.register_sessions }, orders: db.pos_orders,
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); }, ...options,
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
}
/** A parked sale of 10.00 that holds 4.00 cash, resumed. */
async function resumed(options: Options = {}) {
  const b = createOrderBuilder({ currency: 'EUR', taxContext });
  b.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  b.addPayment({ id: uuidv7(), method: 'cash', amountMinor: 400, takenAt: at, sessionId });
  await writeOrderDraft(db.pos_drafts, b.getSnapshot());
  const till = mount({ drafts: db.pos_drafts, ...options });
  let refused: string | null = 'not asked';
  await act(async () => { refused = await till.result.current.resume(b.getSnapshot().id); });
  expect(refused).toBeNull();
  return { ...till, id: b.getSnapshot().id };
}
const failOnce = () => vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
type Till = Awaited<ReturnType<typeof resumed>>;
const complete = ({ result }: Till) => act(async () => { await result.current.complete(); });
const FAILED = 'The sale could not be saved: disk gone';

describe('a completion that fails before its order exists', () => {
  it.each([
    ['card, then another method', 'external', (t: Till) => t.result.current.startTender('cash')],
    ['card, then the cart', 'external', (t: Till) => t.result.current.cancelTender()],
    ['cash, then another method', 'cash', (t: Till) => t.result.current.startTender('external')],
    ['cash, then the cart', 'cash', (t: Till) => t.result.current.cancelTender()],
  ] as const)('CF1 %s: the confirmed 6.00 stays', async (_, method, leave) => {
    const till = await resumed(), { result } = till;
    act(() => result.current.startTender(method));
    if (method === 'cash') act(() => result.current.setTender({ method: 'cash', amountMinor: 600 }));
    expect(result.current.order).toMatchObject({ balanceDueMinor: 0 });
    failOnce();
    await complete(till);
    expect(result.current).toMatchObject({ error: FAILED, saving: false });
    act(() => leave(till));
    expect(result.current.order).toMatchObject({ balanceDueMinor: 0, payments: [{ amountMinor: 400 }, { method, amountMinor: 600, takenAt: expect.any(String), sessionId }] });
    act(() => result.current.newSale());
    expect(result.current.order.payments).toHaveLength(2);
  });

  it('CF2 a restart after the failure brings the confirmed payment back as taken', async () => {
    const till = await resumed(), { result } = till;
    act(() => result.current.startTender('external'));
    failOnce();
    await complete(till);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    till.unmount();
    const next = mount({ drafts: db.pos_drafts });
    await waitFor(() => expect(next.result.current.restored).not.toBeNull());
    expect(next.result.current.enteredPayment).toBeNull();
    expect(next.result.current.order).toMatchObject({ balanceDueMinor: 0, payments: [{ amountMinor: 400 }, { method: 'external', amountMinor: 600 }] });
  });
});
