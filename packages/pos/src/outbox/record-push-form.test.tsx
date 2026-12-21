// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '../order';
import { addPosOrderCollection, finalizeOrder, uuidv7 } from '../pos-order';
import { createHttpCommandTransport } from './http-transport';
import { useOrderOutbox } from './use-order-outbox';

async function openStore() {
  const db = await createRxDatabase({ name: `recordpush${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  return { orders: await addPosOrderCollection(db), close: async () => { await db.close(); } };
}

function cart(amount: number) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Blue shirt', unitPrice: { amount, currency: 'EUR' } });
  return builder;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('a forPush record never reaches the outbox or a recorded sale', async () => {
  const fetchStub = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', fetchStub);
  const { result, unmount } = renderHook(() => useOrderOutbox({
    storeKey: 'https://outbox.test', deviceId: 'register-1', open: openStore,
    transport: baseUrl => createHttpCommandTransport({ baseUrl, getHeaders: () => ({}) }),
  }));
  await waitFor(() => expect(result.current.orders).not.toBeNull());
  const orders = result.current.orders!;
  const builder = cart(1200);
  const form = finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), forPush: true });
  await expect(result.current.record(form)).rejects.toThrow('The push form is never recorded as a sale.');
  expect(result.current.savesInFlight).toBe(0);
  expect(await orders.find().exec()).toEqual([]);
  expect(fetchStub).not.toHaveBeenCalled();

  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  const paid = finalizeOrder(builder.getSnapshot());
  const free = finalizeOrder(cart(0).getSnapshot());
  expect(free.payments).toEqual([]);
  await act(async () => {
    await result.current.record(paid);
    await result.current.record(free);
  });
  expect((await orders.find().exec()).map(doc => doc.id).sort()).toEqual([paid.id, free.id].sort());
  unmount();
  await waitFor(() => expect(orders.database.closed).toBe(true));
});
