import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { PaymentOutcome } from '@tallyui/core';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { useOrderOutbox, type UseOrderOutboxOptions } from './use-order-outbox';

afterEach(cleanup);

async function store(key: string) {
  const db = await createRxDatabase<{ pos_orders: RxCollection<PosOrder> }>({ name: 'hook' + uuidv7().replaceAll('-', ''),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection() });
  onTestFinished(async () => { await db.remove(); });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 800, currency: 'EUR' } });
  builder.addPayment({ method: 'external', amountMinor: 800 });
  const sale = finalizeOrder(builder.getSnapshot());
  const ids = { clientOrderId: sale.id, clientPaymentId: sale.payments[0].id };
  await db.pos_orders.insert({ ...sale, syncStatus: 'applied', serverRefs: { orderId: key, totalMinor: 800 },
    warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: ids.clientPaymentId, paymentIntentId: 'pi' }] });
  const read = vi.fn(async (): Promise<PaymentOutcome[]> => []);
  const send = vi.fn(), close = vi.fn(async () => {});
  const opened = { orders: db.pos_orders, close };
  const options: UseOrderOutboxOptions = { storeKey: key, deviceId: 'till', transport: () => ({ send }),
    open: async () => opened, paymentOutcomes: () => read };
  return { options, ids, read, send, opened, query: { orderId: key, ...ids }, captured: { ...ids, state: 'captured' } as const };
}

it('R23: start and reconnect ask and recent shows the stored answer', async () => {
  const { options, read, captured, query } = await store('one');
  const { result } = renderHook(() => useOrderOutbox(options));
  await waitFor(() => expect(read).toHaveBeenCalledWith([query]));
  read.mockResolvedValue([captured]);
  await act(() => result.current.askPaymentOutcomes());
  expect(read).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(result.current.recent[0]?.paymentOutcomes).toMatchObject([
    { paymentId: query.clientPaymentId, state: 'captured' },
  ]));
});

it.each(['capture', 'release', 'hold'])('R24: only the outcome read reaches the store for %s', async mode => {
  const { options, read, send, ids, captured } = await store('one');
  const settlement = { cancel: vi.fn(), pay: vi.fn(), reverse: vi.fn() };
  const orderPay = { attach: vi.fn(() => vi.fn()), pushedRecordIds: vi.fn(async () => []),
    settlePushed: vi.fn(), pushedSettled: vi.fn() };
  const { result } = renderHook(() => useOrderOutbox({ ...options, storeSettlement: () => settlement, orderPay: () => orderPay }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await act(() => result.current.flush());
  const localReads = orderPay.pushedRecordIds.mock.calls.length;
  read.mockResolvedValue([mode === 'capture' ? captured : { ...ids, state: 'failed', holdReleased: mode === 'release' }]);
  await act(() => result.current.askPaymentOutcomes());
  await waitFor(() => expect(result.current.recent[0]?.paymentOutcomes).toHaveLength(1));
  expect(read).toHaveBeenCalledTimes(2);
  expect(orderPay.attach).toHaveBeenCalledTimes(1);
  expect(orderPay.pushedRecordIds).toHaveBeenCalledTimes(localReads);
  for (const call of [send, ...Object.values(settlement), orderPay.settlePushed, orderPay.pushedSettled]) {
    expect(call).not.toHaveBeenCalled();
  }
});

it('R25: a store switch drops the old answer and uses the new store read', async () => {
  const old = await store('one'), next = await store('two');
  let finish!: () => void;
  old.read.mockImplementation(() => new Promise(resolve => { finish = () => resolve([old.captured]); }));
  next.read.mockResolvedValue([next.captured]);
  const { result, rerender } = renderHook((storeKey: string) => useOrderOutbox({
    ...old.options, storeKey, open: async key => key === 'one' ? old.opened : next.opened,
    paymentOutcomes: key => key === 'one' ? old.read : next.read,
  }), { initialProps: 'one' });
  await waitFor(() => expect(old.read).toHaveBeenCalledWith([old.query]));
  const joined = result.current.askPaymentOutcomes();
  rerender('two');
  await waitFor(() => expect(next.read).toHaveBeenCalledWith([next.query]));
  expect(old.opened.close).toHaveBeenCalledTimes(1);
  finish();
  await joined;
  expect((await old.opened.orders.findOne(old.ids.clientOrderId).exec())?.toJSON().paymentOutcomes).toBeUndefined();
  await waitFor(() => expect(result.current.recent[0]?.paymentOutcomes?.[0].state).toBe('captured'));
});

it('R26: before ready and without the option resolve, a later option is picked up', async () => {
  const { options, opened, read, send, query } = await store('one');
  const { result, rerender } = renderHook((props: UseOrderOutboxOptions) => useOrderOutbox(props),
    { initialProps: { ...options, storeKey: null, paymentOutcomes: undefined } as UseOrderOutboxOptions });
  await expect(result.current.askPaymentOutcomes()).resolves.toBeUndefined();
  rerender({ ...options, paymentOutcomes: undefined });
  await waitFor(() => expect(result.current.orders).toBe(opened.orders));
  await expect(result.current.askPaymentOutcomes()).resolves.toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  rerender(options);
  await act(() => result.current.askPaymentOutcomes());
  expect(read).toHaveBeenCalledWith([query]);
});
