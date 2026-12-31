import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { ConnectorUnauthorizedError, type TenderCorrectionOutcome, type TenderCorrectionRequest } from '@tallyui/core';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { posOrderCollection, uuidv7, type PosOrder, type PosOrderPayment } from '../pos-order';
import { posRefundCreator, type PosRefund } from '../refund/pos-refund';
import { useOrderOutbox, type UseOrderOutboxOptions } from './use-order-outbox';

afterEach(cleanup);

const at = '2026-12-31T09:00:00.000Z';
const cash: PosOrderPayment = { id: 'pay-1', method: 'cash', methodId: 'pos_cash', amountMinor: 1200, sessionId: 's1', takenAt: at };
const toCard = { method: 'external' as const, methodId: 'pos_card' };
const done: TenderCorrectionOutcome = { kind: 'done', paymentId: 'store-one', methodId: 'pos_card' };
const noAnswer: TenderCorrectionOutcome = { kind: 'retry', reason: 'network', sent: true };

/** An opened store with one finished cash sale; `waiting` puts a change without an answer on it. */
async function store(waiting: boolean) {
  const db = await createRxDatabase<{ pos_orders: RxCollection<PosOrder>; pos_refunds: RxCollection<PosRefund> }>({ name: 'hook' + uuidv7().replaceAll('-', ''),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), pos_refunds: posRefundCreator() });
  onTestFinished(async () => { await db.remove(); });
  const id = uuidv7();
  await db.pos_orders.insert({ id, sessionId: 's1', registerId: 'register-1', commandId: uuidv7(), createdAt: at, updatedAt: at, currency: 'USD', pricesIncludeTax: false,
    lines: [{ id: 'line', productId: 'shirt', name: 'Shirt', sku: 'BLUE', quantity: 1, unitPriceMinor: 1200, discountMinor: 0, netMinor: 1200, taxLines: [] }],
    payments: [{ ...cash, ...(waiting && { correction: { commandId: uuidv7(), ...toCard, by: '7', at: new Date().toISOString() } }) }],
    customer: null, totalMinor: 1200, subtotalMinor: 1200, discountMinor: 0, taxMinor: 0, syncStatus: 'applied',
    serverRefs: { orderId: '115', displayId: '1001', totalMinor: 1200 }, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' } });
  const correct = vi.fn(async (_request: TenderCorrectionRequest): Promise<TenderCorrectionOutcome> => done);
  const opened = { orders: db.pos_orders, close: vi.fn(async () => {}) };
  const offered = { correct, refunds: db.pos_refunds, till: () => ({ registerId: 'register-1', session: { id: 's1', status: 'open' } }) };
  const options: UseOrderOutboxOptions = { storeKey: 'one', deviceId: 'till', transport: () => ({ send: vi.fn() }), open: async () => opened, tenderCorrection: () => offered };
  const payment = async () => (await db.pos_orders.findOne(id).exec())!.toMutableJSON().payments[0] as PosOrderPayment;
  return { id, options, opened, offered, correct, payment };
}
const settle = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 60); }));

it('TCW12: the hook looks for a waiting change at start, reads only, and records the yes', async () => {
  const { options, correct, payment } = await store(true);
  renderHook(() => useOrderOutbox(options));
  await waitFor(async () => expect(await payment()).toMatchObject({ ...toCard, correctedFrom: [{ method: 'cash', storePaymentId: 'store-one' }] }));
  expect(correct.mock.calls.map(([request]) => request.only)).toEqual(['read']);
});

it.each(['no answer', 'a rejected sign-in'])('TCW13: a change made here that ends with %s plans a look; a sign-in dropped it, so nothing is asked then', async (end) => {
  const { id, options, correct, payment } = await store(false);
  const { result } = renderHook(() => useOrderOutbox(options));
  await waitFor(() => expect(result.current.recent).toHaveLength(1));
  await settle();
  const timers = vi.spyOn(globalThis, 'setTimeout');
  onTestFinished(() => { timers.mockRestore(); });
  const planned = () => timers.mock.calls.filter(([, ms]) => ms === 10_000);
  if (end === 'no answer') correct.mockResolvedValueOnce(noAnswer);
  else correct.mockRejectedValueOnce(new ConnectorUnauthorizedError('sign in', 401));
  await act(async () => { await result.current.correctTender({ orderId: id, paymentId: 'pay-1', to: toCard, by: '7' }).catch(() => {}); });
  await settle();
  if (end !== 'no answer') {
    expect(await payment()).toEqual(cash);
    expect(correct).toHaveBeenCalledTimes(1);
    expect(planned()).toHaveLength(1);
    await act(async () => { (planned()[0][0] as () => void)(); });
    await settle();
    expect(correct).toHaveBeenCalledTimes(1);
    return;
  }
  expect(planned()).toHaveLength(1);
  expect(await payment()).toMatchObject({ method: 'cash', correction: toCard });
  await act(async () => { (planned()[0][0] as () => void)(); });
  await waitFor(async () => expect(await payment()).toMatchObject({ ...toCard, correctedFrom: [{ method: 'cash' }] }));
  expect(correct.mock.calls.map(([request]) => request.only)).toEqual([undefined, 'read']);
});

it('TCW14: a store switch during the look: the late yes is not written, and the new store is looked at', async () => {
  const old = await store(true), next = await store(true);
  let answer!: (outcome: TenderCorrectionOutcome) => void;
  old.correct.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  const before = await old.payment();
  const { rerender } = renderHook((storeKey: string) => useOrderOutbox({ ...old.options, storeKey, open: async (key) => (key === 'one' ? old.opened : next.opened),
    tenderCorrection: (key) => (key === 'one' ? old.offered : next.offered) }), { initialProps: 'one' });
  await waitFor(() => expect(old.correct).toHaveBeenCalledTimes(1));
  rerender('two');
  await waitFor(async () => expect(await next.payment()).toMatchObject(toCard));
  answer(done);
  await settle();
  expect(await old.payment()).toEqual(before);
  expect(old.correct).toHaveBeenCalledTimes(1);
});

it.each([['no option', undefined], ['a store that does not offer it', () => undefined]] as const)('TCW15: %s: nothing is asked and the change keeps waiting', async (_name, tenderCorrection) => {
  const { options, correct, payment } = await store(true), before = await payment();
  const { result } = renderHook(() => useOrderOutbox({ ...options, tenderCorrection }));
  await waitFor(() => expect(result.current.recent).toHaveLength(1));
  await settle();
  expect(correct).not.toHaveBeenCalled();
  expect(await payment()).toEqual(before);
});

it.each<[string, () => Promise<TenderCorrectionOutcome>]>([
  ['an answer', async () => noAnswer], ['a sign-in failure', async () => { throw new ConnectorUnauthorizedError('sign in', 401); }], ['a plain error', async () => { throw new Error('down'); }],
])('TCW20: a check by hand that ends with %s plans a look', async (_name, end) => {
  const { id, options, correct, payment } = await store(true);
  correct.mockResolvedValueOnce(noAnswer);
  const { result } = renderHook(() => useOrderOutbox(options));
  await waitFor(() => expect(correct).toHaveBeenCalledTimes(1));
  await settle();
  const timers = vi.spyOn(globalThis, 'setTimeout');
  onTestFinished(() => { timers.mockRestore(); });
  correct.mockImplementationOnce(end);
  await act(async () => { await result.current.checkTenderCorrection({ orderId: id, paymentId: 'pay-1' }).catch(() => {}); });
  expect(correct).toHaveBeenCalledTimes(2);
  expect(timers.mock.calls.filter(([, ms]) => ms === 10_000)).toHaveLength(1);
  expect(await payment()).toMatchObject({ method: 'cash', correction: toCard });
});

it('TCW21: a change that fails with a plain error stays on record and plans a look', async () => {
  const { id, options, correct, payment } = await store(false);
  const { result } = renderHook(() => useOrderOutbox(options));
  await waitFor(() => expect(result.current.recent).toHaveLength(1));
  await settle();
  const timers = vi.spyOn(globalThis, 'setTimeout');
  onTestFinished(() => { timers.mockRestore(); });
  correct.mockRejectedValueOnce(new Error('down'));
  await act(async () => { await expect(result.current.correctTender({ orderId: id, paymentId: 'pay-1', to: toCard, by: '7' })).rejects.toThrow('down'); });
  expect(timers.mock.calls.filter(([, ms]) => ms === 10_000)).toHaveLength(1);
  expect(await payment()).toMatchObject({ method: 'cash', correction: toCard });
});
