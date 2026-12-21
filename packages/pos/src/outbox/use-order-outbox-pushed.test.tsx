// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '../order/order-builder';
import { addPosOrderCollection, finalizeOrder, uuidv7 } from '../pos-order';
import type { OrderOutboxOptions } from './order-outbox';
import { useOrderOutbox } from './use-order-outbox';

it.each([true, false])('passes the order-pay route to the outbox', async wired => {
  const db = await createRxDatabase({ name: `hook${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  const orders = await addPosOrderCollection(db);
  const cart = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  cart.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  cart.addPayment({ method: 'cash', amountMinor: 1200 });
  const order = finalizeOrder(cart.getSnapshot(), { recordId: uuidv7() });
  await orders.insert(order);
  const send = vi.fn<OrderOutboxOptions['transport']['send']>(async batch => ({ kind: 'results', results: batch.map(({ id }) =>
    ({ id, status: 'applied', serverRefs: { orderId: 'created', totalMinor: 1200 } })) }));
  const settlePushed = vi.fn().mockResolvedValue({ status: 'applied', serverRefs: { orderId: 'pushed', totalMinor: 1200 } });
  const orderPay = vi.fn(() => ({ pushedRecordIds: async () => [order.id], settlePushed, pushedSettled: async () => {}, attach: () => () => {} }));
  const view = renderHook(() => useOrderOutbox({ storeKey: 'shop', deviceId: 'till', transport: () => ({ send }),
    open: async () => ({ orders, close: async () => {} }), ...(wired ? { orderPay } : {}) }));
  try {
    await waitFor(() => {
      expect(view.result.current.recent[0]?.serverRefs?.orderId).toBe(wired ? 'pushed' : 'created');
      expect(view.result.current.state.sending).toBe(false);
    });
    view.rerender();
    expect(orderPay.mock.calls).toEqual(wired ? [['shop']] : []);
    expect(settlePushed).toHaveBeenCalledTimes(wired ? 1 : 0);
    expect(send).toHaveBeenCalledTimes(wired ? 0 : 1);
  } finally { view.unmount(); await db.remove(); }
});
