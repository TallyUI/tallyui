import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf, type StoreSettings } from '@tallyui/core';
import { orderDraftSchema } from '../order';
import { collectTerminalLeg, createServerTerminalDriver, PaymentStateUnknownError, settleTerminalLeg, type CollectResult, type PaymentDriver } from '../payment-driver';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { CARD_PAYMENT_ON_READER, useSale } from './use-sale';

const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const method = { ...paymentMethodOf('external'), capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
const input = { method, currency: 'EUR', transport: 'network' } as const;
let db: RxDatabase<{ pos_drafts: RxCollection; pos_orders: RxCollection<PosOrder> }>;

beforeEach(async () => {
  db = await createRxDatabase({ name: `heldcard${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
});

afterEach(async () => { cleanup(); await db.remove(); });

function Wrapper({ children }: { children: ReactNode }) {
  return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
}

function renderSale() {
  return renderHook(() => useSale(pricing, { registerId: 'reg', cashierRef: 'cashier', drafts: db.pos_drafts,
    capabilities: { orderCreate: 12 }, onSaleCompleted: async order => { await db.pos_orders.insert(order); },
  }), { wrapper: Wrapper });
}

function heldDriver(paymentIntentId?: string, captureBarred = false) {
  return {
    provider: 'stripe_terminal', capabilities: { discovery: 'harness', cancel: 'app', refund: false },
    availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} },
    collect: vi.fn<PaymentDriver['collect']>().mockRejectedValue(new PaymentStateUnknownError(paymentIntentId, captureBarred)),
    settle: vi.fn<NonNullable<PaymentDriver['settle']>>(),
  } satisfies PaymentDriver;
}

async function heldSale(paymentIntentId?: string, captureBarred = false, priceMinor = 500) {
  const { result } = renderSale();
  act(() => { result.current.addCustomLine({ name: 'Shirt', priceMinor }); });
  const driver = heldDriver(paymentIntentId, captureBarred);
  const collected = await act(() => collectTerminalLeg({ ...input, driver, amountMinor: 500, sale: result.current }));
  const legId = result.current.order.payments[0].id;
  function check(checkDriver: PaymentDriver = driver) {
    return act(() => settleTerminalLeg({ ...input, driver: checkDriver, leg: result.current.order.payments[0], sale: result.current }));
  }
  return { result, driver, collected, legId, check };
}

it('HL1 holds an unknown server leg with its intent and records no money paid', async () => {
  const { result, collected, legId } = await heldSale('pi_9');
  expect(collected).toMatchObject({ legId, amountMinor: 500, outcome: 'held', failureReason: 'payment_state_unknown' });
  expect(result.current.order.payments).toMatchObject([{ id: legId, status: 'pending', paymentIntentId: 'pi_9', captureMode: 'server' }]);
  expect(result.current.order.paidMinor).toBe(0);
});

it('HL2 holds an unknown leg without an intent', async () => {
  const { result, collected } = await heldSale();
  expect(collected.outcome).toBe('held');
  expect(result.current.order.payments[0].status).toBe('pending');
  expect(result.current.order.payments[0].paymentIntentId).toBeUndefined();
});

it.each([['captured', 'captured'], ['cancelled', 'voided'], ['declined', 'failed']] as const)(
  'HL3 checks once and records %s as %s', async (outcome, status) => {
    const { result, driver, check, legId } = await heldSale('pi_9');
    driver.settle.mockResolvedValue({ outcome, amountMinor: outcome === 'captured' ? 500 : null, providerRefs: { paymentIntentId: 'pi_9' }, receipt: {}, transport: 'network' });
    expect(await check()).toMatchObject({ legId, amountMinor: 500, outcome: status });
    expect(driver.settle.mock.calls).toEqual([[{ legId, providerRefs: { paymentIntentId: 'pi_9' }, amountMinor: 500, currency: 'EUR', transport: 'network' }]]);
    expect(result.current.order.payments[0].status).toBe(status);
    if (outcome === 'captured') {
      await act(() => result.current.complete());
      const orders = await db.pos_orders.find().exec();
      expect(orders).toHaveLength(1);
      expect(orders[0].toJSON().payments.map(payment => payment.id)).toEqual([legId]);
    }
  });

it.each([
  ['unknown', new PaymentStateUnknownError('pi_9'), 'payment_state_unknown'],
  ['rejected', new Error('boom'), 'boom'],
  ['missing outcome', {}, 'invalid collect result'],
] as const)('HL4 keeps the leg held after a check: %s', async (_label, answer, failureReason) => {
  const { result, driver, check } = await heldSale('pi_9');
  if (answer instanceof Error) driver.settle.mockRejectedValue(answer);
  else driver.settle.mockResolvedValue(answer as CollectResult);
  expect(await check()).toMatchObject({ outcome: 'held', failureReason });
  expect(result.current.order.payments[0].status).toBe('pending');
});

it('HL5 keeps the leg unchanged when the driver has no settle', async () => {
  const { result, driver, check } = await heldSale('pi_9');
  const before = { ...result.current.order.payments[0] };
  const { settle, ...unsupported } = driver;
  expect(await check(unsupported)).toMatchObject({ outcome: 'held', failureReason: 'settle_unsupported' });
  expect(settle).not.toHaveBeenCalled();
  expect(result.current.order.payments[0]).toEqual(before);
});

it('HL6 voids the held leg and stores only its replacement', async () => {
  const { result, legId } = await heldSale('pi_9');
  expect(result.current.voidRefusal(legId)).toBeUndefined();
  act(() => { expect(result.current.voidTender(legId)).toBe(true); });
  expect(result.current.order.payments[0].status).toBe('voided');
  expect(result.current.order.balanceDueMinor).toBe(500);
  const replacement = await act(async () => result.current.addTender({ method: 'external', captureMode: 'server', status: 'captured', amountMinor: 500 }));
  expect(replacement).not.toBe(legId);
  await act(() => result.current.complete());
  const orders = await db.pos_orders.find().exec();
  expect(orders).toHaveLength(1);
  expect(orders[0].toJSON().payments.map(payment => payment.id)).toEqual([replacement]);
});

it('HL7 voids a held leg without an intent', async () => {
  const { result, legId } = await heldSale();
  act(() => { expect(result.current.voidTender(legId)).toBe(true); });
  expect(result.current.order.payments[0].status).toBe('voided');
});

it('HL8 refuses to complete or remove a held leg', async () => {
  const { result, legId } = await heldSale('pi_9');
  await act(() => result.current.complete());
  expect(await db.pos_orders.find().exec()).toHaveLength(0);
  expect(result.current.order.payments).toMatchObject([{ id: legId, status: 'pending' }]);
  act(() => { result.current.removeTender(legId); });
  expect(result.current.order.payments).toMatchObject([{ id: legId, status: 'pending' }]);
  expect(result.current.error).toBe(CARD_PAYMENT_ON_READER);
});

it('HL10 records the bar and intent on the pending leg', async () => {
  const { result, collected } = await heldSale('pi_1', true);
  expect(collected.outcome).toBe('held');
  expect(result.current.order.payments[0]).toMatchObject({ status: 'pending', paymentIntentId: 'pi_1', captureBarred: true });
});

it.each(['captured', 'failed', 'voided', 'manual', 'partial'] as const)('HL12 refuses to check a %s leg', async kind => {
  const { result } = renderSale();
  const driver = heldDriver();
  act(() => { result.current.addCustomLine({ name: 'Shirt', priceMinor: 500 }); });
  act(() => {
    const id = result.current.addTender({ method: 'external', captureMode: kind === 'manual' ? 'manual' : 'server', status: 'pending', amountMinor: 500 })!;
    if (kind === 'failed' || kind === 'captured') expect(result.current.setTenderStatus(id, kind)).toBe(true);
    if (kind === 'voided') expect(result.current.voidTender(id)).toBe(true);
    if (kind === 'partial') expect(result.current.markPartialTender(id, { chargedMinor: 200, status: 'authorized', providerRefs: {} })).toBe(true);
  });
  const leg = result.current.order.payments[0];
  expect(await act(() => settleTerminalLeg({ ...input, driver, leg, sale: result.current }))).toMatchObject({ outcome: 'refused', failureReason: 'not_held' });
  expect(driver.settle).not.toHaveBeenCalled();
});

it.each([['captured', 'held', 'pending'], ['cancelled', 'voided', 'voided'], ['declined', 'failed', 'failed']] as const)(
  'T1 T10 HL13: checking a barred leg with %s leaves it %s', async (answer, outcome, status) => {
    const { result, driver, check } = await heldSale('pi_1', true);
    driver.settle.mockResolvedValue({ outcome: answer, amountMinor: answer === 'captured' ? 500 : null, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
    expect(await check()).toMatchObject({ outcome, ...(answer === 'captured' ? { failureReason: 'capture_barred' } : {}) });
    expect(driver.settle).toHaveBeenCalledWith(expect.objectContaining({ captureBarred: true }));
    expect(result.current.order.payments[0]).toMatchObject({ status, captureBarred: true });
    expect(result.current.order.payments[0].providerTaken).toBe(answer === 'captured' ? true : undefined);
  });

it('HL15: a throw then two busy refusals leave the live sale held', async () => {
  const { result } = renderSale();
  act(() => { result.current.addCustomLine({ name: 'Shirt', priceMinor: 500 }); });
  const client = { collect: vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: false, code: 'reader_busy', retryable: true }), status: vi.fn(), cancel: vi.fn() };
  const driver = createServerTerminalDriver({ provider: 'stripe_terminal', client, pollMs: 0 });
  await driver.connect!({ id: 'tmr_1', label: 'Front', transport: 'network' }, null);
  const collected = await act(() => collectTerminalLeg({ ...input, driver, amountMinor: 500, sale: result.current }));
  expect(collected).toMatchObject({ outcome: 'held', failureReason: 'payment_state_unknown' });
  expect(client.collect).toHaveBeenCalledTimes(3);
  const [leg] = result.current.order.payments;
  expect(leg.status).toBe('pending');
  expect(leg.paymentIntentId).toBeUndefined();
  expect(leg.captureBarred).toBeUndefined();
});

it('HL16a: a second collect is refused while the held leg covers the sale', async () => {
  const { result, legId } = await heldSale('pi_16a');
  const driver = heldDriver();
  const second = await act(() => collectTerminalLeg({ ...input, driver, amountMinor: 500, sale: result.current }));
  expect(second).toMatchObject({ outcome: 'refused', legId: null });
  expect(driver.collect).not.toHaveBeenCalled();
  expect(result.current.order.payments).toMatchObject([{ id: legId, status: 'pending' }]);
});

it("HL16: a second collect on the same sale never reuses the held leg's id", async () => {
  const { result, legId } = await heldSale('pi_16', false, 1000);
  const held = { ...result.current.order.payments[0] };
  const driver = heldDriver();
  const second = await act(() => collectTerminalLeg({ ...input, driver, amountMinor: 500, sale: result.current }));
  expect(second.legId).toEqual(expect.any(String));
  expect(second.legId).not.toBe(legId);
  expect(driver.collect).toHaveBeenCalledWith(expect.objectContaining({ legId: second.legId }));
  expect(held.status).toBe('pending');
  expect(result.current.order.payments.find(payment => payment.id === legId)).toEqual(held);
});

it('HL17: after park and resume, the restored held leg is only ever checked, never collected', async () => {
  const { result: original, legId } = await heldSale(undefined, false, 1000);
  act(() => original.current.cancelTender());
  expect(original.current.stage.kind).toBe('cart');
  expect(await act(() => original.current.park())).toBeNull();
  const draftId = (await db.pos_drafts.findOne().exec(true)).primary;
  cleanup();

  const { result } = renderSale();
  expect(await act(() => result.current.resume(draftId))).toBeNull();
  const [leg] = result.current.order.payments;
  expect(leg).toMatchObject({ id: legId, status: 'pending' });
  expect(leg.paymentIntentId).toBeUndefined();

  const client = { collect: vi.fn().mockResolvedValue({ ok: false, code: 'stripe_refused', retryable: false }), status: vi.fn(), cancel: vi.fn() };
  const driver = createServerTerminalDriver({ provider: 'stripe_terminal', client, pollMs: 0 });
  await driver.connect!({ id: 'tmr_1', label: 'Front', transport: 'network' }, null);
  const checked = await act(() => settleTerminalLeg({ ...input, driver, leg, sale: result.current }));
  expect(checked.outcome).toBe('held');
  expect(result.current.order.payments[0]).toMatchObject({ id: legId, status: 'pending' });
  expect(client.collect).not.toHaveBeenCalled();

  await act(() => collectTerminalLeg({ ...input, driver, amountMinor: 500, sale: result.current }));
  expect(client.collect).toHaveBeenCalled();
  for (const [request] of client.collect.mock.calls) {
    expect(request.clientPaymentId).toEqual(expect.any(String));
    expect(request.clientPaymentId).not.toBe(legId);
  }
});

it('W1 checks the current capture bar before the sale rerenders', async () => {
  const { result, driver, legId } = await heldSale('pi_1');
  expect(result.current.order.payments[0].captureBarred).toBeUndefined();
  driver.settle.mockResolvedValue({ outcome: 'captured', amountMinor: 500, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
  const checked = await act(() => {
    expect(result.current.barTenderCapture(legId)).toBe(true);
    return result.current.settleTerminalLeg({ driver, method, legId, transport: 'network' });
  });
  expect(checked).toMatchObject({ outcome: 'held', failureReason: 'capture_barred' });
  expect(driver.settle).toHaveBeenCalledWith(expect.objectContaining({ captureBarred: true }));
  expect(result.current.order.payments[0].status).toBe('pending');
});

it('W2 refuses a missing leg without calling settle', async () => {
  const { result } = renderSale();
  const driver = heldDriver();
  expect(await result.current.settleTerminalLeg({ driver, method, legId: 'missing', transport: 'network' }))
    .toMatchObject({ legId: 'missing', outcome: 'refused', failureReason: 'not_held' });
  expect(driver.settle).not.toHaveBeenCalled();
});

it('W3 returns failed and fails the held leg on decline', async () => {
  const { result, driver, legId } = await heldSale('pi_1');
  driver.settle.mockResolvedValue({ outcome: 'declined', amountMinor: null, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
  const checked = await act(() => result.current.settleTerminalLeg({ driver, method, legId, transport: 'network' }));
  expect(checked.outcome).toBe('failed');
  expect(result.current.order.payments[0].status).toBe('failed');
});

it.each(['held', 'failed'] as const)('C1 refuses park during a collect and parks after the leg is %s', async outcome => {
  const { result } = renderSale();
  act(() => { result.current.addCustomLine({ name: 'Shirt', priceMinor: 1000 }); });
  const driver = heldDriver();
  let resolve!: (value: CollectResult) => void, reject!: (error: Error) => void;
  driver.collect.mockReturnValue(new Promise((done, fail) => { resolve = done; reject = fail; }));
  let collect!: ReturnType<typeof result.current.collectTerminalLeg>;
  act(() => { collect = result.current.collectTerminalLeg({ driver, method, amountMinor: 1000, transport: input.transport }); });
  await waitFor(() => expect(driver.collect).toHaveBeenCalled());

  act(() => result.current.cancelTender());
  expect(await act(() => result.current.park())).toBe('Finish or cancel the payment before parking the sale');
  expect(await db.pos_drafts.count().exec()).toBe(0);
  expect(result.current.order.payments).toMatchObject([{ status: 'pending' }]);

  const collected = await act(() => {
    if (outcome === 'held') reject(new PaymentStateUnknownError());
    else resolve({ outcome: 'declined', amountMinor: null, providerRefs: {}, receipt: {}, transport: 'network', failureReason: 'card_declined' });
    return collect;
  });
  expect(collected.outcome).toBe(outcome);
  expect(result.current.order.payments).toMatchObject([{ status: outcome === 'held' ? 'pending' : 'failed' }]);
  expect(await act(() => result.current.park())).toBeNull();
  expect(await db.pos_drafts.count().exec()).toBe(1);
});

it('C2 records the reader capture after refusing park during the collect', async () => {
  const { result } = renderSale();
  act(() => { result.current.addCustomLine({ name: 'Shirt', priceMinor: 1000 }); });
  const driver = heldDriver();
  let resolve!: (value: CollectResult) => void;
  driver.collect.mockReturnValue(new Promise(done => { resolve = done; }));
  let collect!: ReturnType<typeof result.current.collectTerminalLeg>;
  act(() => { collect = result.current.collectTerminalLeg({ driver, method, amountMinor: 1000, transport: input.transport }); });
  await waitFor(() => expect(driver.collect).toHaveBeenCalled());

  act(() => result.current.cancelTender());
  expect(await act(() => result.current.park())).toBe('Finish or cancel the payment before parking the sale');
  const collected = await act(() => {
    resolve({ outcome: 'captured', amountMinor: 1000, providerRefs: { paymentIntentId: 'pi_9' }, receipt: {}, transport: 'network' });
    return collect;
  });
  expect(collected.outcome).toBe('captured');
  expect(result.current.order.payments).toMatchObject([{ status: 'captured', paymentIntentId: 'pi_9' }]);
  expect(await db.pos_drafts.count().exec()).toBe(0);
});
