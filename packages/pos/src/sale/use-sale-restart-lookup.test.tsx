import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { createOrderBuilder, type Payment } from '../order';
import { orderDraftSchema, type RestartLegs, writeOrderDraft } from '../order/order-drafts';
import { createPaymentDriverRegistry, PAYMENT_STATE_UNKNOWN, PaymentStateUnknownError, type CollectResult, type PaymentDriver } from '../payment-driver';
import { posOrderCollection, uuidv7 } from '../pos-order';
import { closingByRegister } from '../register/closing';
import { registerFactsLogger } from '../register/facts';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { REGISTER_CLOSING, RESTART_AMOUNT_NOT_RECORDED, RESTART_CHECK_PAYMENT, RESTART_LOOKUP_FIRST, SERVER_AMOUNT_OVER, SERVER_LEG_BEFORE_UPDATE, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const registerId = 'register-1', at = '2026-12-17T10:00:00.000Z';
const method = { ...paymentMethodOf('external'), id: 'card', capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
const settle = vi.fn<NonNullable<PaymentDriver['settle']>>();
const unknown = (notFound: boolean) => new PaymentStateUnknownError(undefined, false, notFound);
const answer = (outcome: CollectResult['outcome'] = 'captured', amountMinor = 1000, intent = 'pi_9'): CollectResult =>
  ({ outcome, amountMinor, providerRefs: { paymentIntentId: intent }, receipt: {}, transport: 'network' });
const pending = (id = uuidv7()): Payment => ({ id, method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', amountMinor: 1000 });
const captured = (id = uuidv7()): Payment => ({ ...pending(id), status: 'captured', takenAt: at, sessionId: 's1' });
const cash = (): Payment => ({ id: uuidv7(), method: 'cash', status: 'captured', amountMinor: 500, tenderedMinor: 500, changeMinor: 0, takenAt: at, sessionId: 's1' });
const noCharge = { noChargeFound: true } as const, cannotFind = { storeCannotFind: true } as const, differs = { serverAmountDiffers: true } as const;
const released = 'register.restart-leg-released', changed = 'register.restart-leg-amount-changed';
const entries: LogEntry[] = [], facts = () => entries.map(entry => entry.data?.context);
let db: RxDatabase;

beforeEach(async () => {
  db = await createRxDatabase({ name: `restartlookup${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  settle.mockReset(); entries.length = 0;
  registerFactsLogger.addSink({ id: 'restart-lookup', levels: ['warn'], write: entry => entries.push(entry) });
});
afterEach(async () => {
  registerFactsLogger.removeSink('restart-lookup'); registerFactsLogger.removeSink('at-amount');
  closingByRegister.delete(registerId);
  cleanup(); await db.remove();
});

async function seed(legs: Payment[], price: number, restart?: RestartLegs) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: price, currency: 'EUR' } });
  for (const leg of legs) builder.addPayment(leg);
  const order = builder.getSnapshot();
  await writeOrderDraft(db.pos_drafts, order, undefined, { restart, live: { sessionId: 's1', registerId, at } });
  return order.id;
}
async function restored(legs = [pending()], options: { price?: number; option?: boolean; capability?: boolean; sessions?: RegisterSessionCollection; restart?: RestartLegs; via?: 'switch'; autosave?: boolean } = {}) {
  const id = legs[0].id, orderId = await seed(legs, options.price ?? 1000, options.restart);
  const driver: PaymentDriver = {
    provider: 'stripe_terminal', captureModes: ['server'], capabilities: { discovery: 'harness', cancel: 'app', refund: false, ...(options.capability !== false && { lookup: true }) },
    availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} }, collect: vi.fn(), settle,
  };
  const drivers = createPaymentDriverRegistry(); drivers.register(driver);
  const { result, rerender, unmount } = renderHook(({ sessionId }) => useSale(pricing, { registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 },
    drafts: db.pos_drafts, orders: db.pos_orders, autosave: options.autosave ?? false, session: { id: sessionId, sessions: options.sessions ?? {} as RegisterSessionCollection },
    ...(options.option !== false && { restartLookup: { drivers, methods: [method] } }),
  }), { initialProps: { sessionId: 's1' }, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  const automatic = vi.spyOn(result.current, 'settleTerminalLeg');
  await act(async () => { expect(await (options.via === 'switch' ? result.current.switchSale(orderId) : result.current.resume(orderId))).toBeNull(); });
  const check = () => act(() => result.current.settleTerminalLeg({ legId: id, driver, method, transport: 'network' }));
  const release = (confirm: Parameters<typeof result.current.releaseUncheckedLeg>[1]) => act(() => result.current.releaseUncheckedLeg(id, confirm));
  return { id, orderId, result, rerender, unmount, check, release, kind: () => result.current.restartRelease(id), leg: () => result.current.order.payments[0],
    reply: () => automatic.mock.results[0].value };
}

it.each([['R1', { option: false }], ['R1b', { capability: false }]] as const)('%s: keeps the existing release without lookup', async (_row, options) => {
  const { id, orderId, result, kind, release } = await restored([{ ...pending(), sessionId: 's1' }], options);
  expect(settle).not.toHaveBeenCalled();
  expect(result.current.voidRefusal(id)).toBe('restart_unchecked');
  expect(kind()).toBe('no_charge_found');
  expect(await release(noCharge)).toBe(true);
  expect(facts()).toStrictEqual([{ type: released, orderId, legId: id, amountMinor: 1000, currency: 'EUR', legSessionId: 's1', sessionId: 's1', registerId }]);
});

it('R1c: manual Check without the option still records a partial', async () => {
  settle.mockResolvedValue(answer('captured', 800));
  const { check, leg } = await restored([pending()], { option: false });
  expect(await check()).toMatchObject({ outcome: 'unrecorded', failureReason: 'under_charge' });
  expect(leg()).toMatchObject({ status: 'pending', paymentIntentId: 'pi_9', amountMinor: 1000, partial: { status: 'captured', chargedMinor: 800, providerRefs: { paymentIntentId: 'pi_9' } } });
  expect(facts()).toEqual([]);
});

it('R2: checks once at resume and keeps the intent on an unknown result', async () => {
  settle.mockRejectedValue(new PaymentStateUnknownError('pi_9'));
  const { id, result, leg, kind } = await restored();
  expect(settle.mock.calls).toStrictEqual([[{ legId: id, providerRefs: { paymentIntentId: undefined }, amountMinor: 1000, currency: 'EUR', transport: 'network' }]]);
  expect(leg()).toMatchObject({ paymentIntentId: 'pi_9', status: 'pending' });
  expect(result.current.restartLegs.unknown).toEqual([]);
  expect(kind()).toBeNull(); expect(facts()).toEqual([]);
});

it('R2s: checks once after switching to a draft and keeps the intent on an unknown result', async () => {
  settle.mockRejectedValue(new PaymentStateUnknownError('pi_9'));
  const { id, result, leg, kind } = await restored([pending()], { via: 'switch' });
  expect(settle.mock.calls).toStrictEqual([[{ legId: id, providerRefs: { paymentIntentId: undefined }, amountMinor: 1000, currency: 'EUR', transport: 'network' }]]);
  expect(leg()).toMatchObject({ paymentIntentId: 'pi_9', status: 'pending' });
  expect(result.current.restartLegs.unknown).toEqual([]);
  expect(kind()).toBeNull(); expect(facts()).toEqual([]);
});

it('R3: counts and stamps the authorized card for the current session', async () => {
  settle.mockResolvedValue(answer('authorized'));
  const { result, leg } = await restored();
  expect(leg()).toMatchObject({ status: 'captured', paymentIntentId: 'pi_9', takenAt: expect.any(String), sessionId: 's1' });
  expect(result.current.order.balanceDueMinor).toBe(0); expect(facts()).toEqual([]);
});

it('R4: records the smaller server amount and leaves its shortfall due', async () => {
  settle.mockResolvedValue(answer('captured', 800));
  const { id, result, leg } = await restored();
  expect(facts()).toMatchObject([{ type: changed, legId: id, oldAmountMinor: 1000, serverAmountMinor: 800 }]);
  expect(leg()).toMatchObject({ status: 'captured', amountMinor: 800, paymentIntentId: 'pi_9' });
  expect(result.current.order.balanceDueMinor).toBe(200);
});

it('R5: a larger capture blocks completion of a mixed tender sale', async () => {
  settle.mockResolvedValue(answer('captured', 1200));
  const { result, leg } = await restored([pending(), cash()], { price: 1500 });
  expect(leg()).toMatchObject({ status: 'captured', amountMinor: 1200 });
  await act(() => result.current.complete()); expect(result.current.error).toBe(SERVER_AMOUNT_OVER);
});

it('T11 R6: keeps the intent but not a zero capture', async () => {
  settle.mockResolvedValue(answer('captured', 0));
  const { reply, leg } = await restored();
  expect(await reply()).toMatchObject({ outcome: 'held', failureReason: 'invalid_amount' });
  expect(leg().providerTaken).toBe(true);
  expect(leg()).toMatchObject({ status: 'pending', amountMinor: 1000, paymentIntentId: 'pi_9' });
  expect(facts()).toEqual([]);
});

it.each([['declined', 'failed'], ['cancelled', 'voided']] as const)('R7: a %s lookup marks the leg %s without a void refusal', async (outcome, status) => {
  settle.mockResolvedValue(answer(outcome));
  const { leg, result, reply } = await restored();
  expect(await reply()).toMatchObject({ outcome: status });
  expect(leg()).toMatchObject({ status, paymentIntentId: 'pi_9' });
  expect(result.current.error).toBeNull(); expect(facts()).toEqual([]);
});

it('R8: not found opens the pending card release', async () => {
  settle.mockRejectedValue(unknown(true));
  const { id, reply, result, release, kind } = await restored();
  expect(await reply()).toMatchObject({ outcome: 'held', failureReason: 'not_found' });
  expect(result.current.restartLegs.unknown).toEqual([id]);
  expect(result.current.voidRefusal(id)).toBe('restart_unchecked'); expect(kind()).toBe('no_charge_found');
  expect(await release(noCharge)).toBe(true);
});

it.each([['R9', unknown(false)], ['R10', new Error('offline')]] as const)('%s: an inconclusive lookup cannot release a pending card', async (row, error) => {
  settle.mockRejectedValueOnce(error);
  const { id, release, kind, result, check } = await restored();
  expect(result.current.voidRefusal(id)).toBe('restart_lookup_first'); expect(kind()).toBe('lookup_first');
  expect(await release(noCharge)).toBe(false); expect(result.current.error).toBe(RESTART_LOOKUP_FIRST);
  expect(facts()).toEqual([]);
  if (row === 'R9') {
    settle.mockRejectedValueOnce(unknown(true));
    expect(await check()).toMatchObject({ failureReason: 'not_found' });
    expect(settle).toHaveBeenCalledTimes(2); expect(kind()).toBe('no_charge_found');
  }
});

it('R11: skips lookup for a legacy pending id', async () => {
  const { kind, release } = await restored([pending('leg-0')]);
  expect(settle).not.toHaveBeenCalled(); expect(kind()).toBe('no_charge_found'); expect(await release(noCharge)).toBe(true);
});

it('R12: a captured card with no intent blocks completion until checked or explicitly released', async () => {
  const { id, result, release, kind } = await restored([captured()], { capability: false });
  expect(result.current.restartLegs.recheck).toEqual([id]);
  await act(() => result.current.complete()); expect(result.current.error).toBe(RESTART_CHECK_PAYMENT);
  expect(result.current.voidRefusal(id)).toBe('restart_unchecked'); expect(kind()).toBe('store_cannot_find');
  expect(await release(noCharge)).toBe(false); expect(await release(cannotFind)).toBe(true);
});

it('R12b: the captured release fact has no intent and removes the leg from takings and recheck', async () => {
  const { id, orderId, result, release, leg } = await restored([captured()], { capability: false });
  expect(result.current.registerView().takenLegs).toHaveLength(1);
  expect(await release(cannotFind)).toBe(true);
  expect(facts()).toStrictEqual([{ type: released, orderId, legId: id, amountMinor: 1000, legStatus: 'captured', currency: 'EUR', legSessionId: 's1', sessionId: 's1', registerId }]);
  expect(leg().status).toBe('voided'); expect(result.current.registerView().takenLegs).toEqual([]);
  expect(result.current.restartLegs.recheck).toEqual([]);
  await act(() => result.current.complete()); expect(result.current.error).not.toBe(RESTART_CHECK_PAYMENT);
});

it('R13: a captured card is looked up only on request', async () => {
  const { kind, result, id } = await restored([captured()]);
  expect(settle).not.toHaveBeenCalled(); expect(result.current.restartLegs.recheck).toEqual([id]); expect(kind()).toBe('lookup_first');
});

it('R14: manual authorization records the intent and confirms the captured card', async () => {
  settle.mockResolvedValue(answer('authorized', 1000, 'pi_7'));
  const { check, leg, result } = await restored([captured()]);
  expect(await check()).toMatchObject({ outcome: 'captured' });
  expect(leg()).toMatchObject({ status: 'captured', paymentIntentId: 'pi_7' }); expect(result.current.restartLegs.recheck).toEqual([]);
});

it('R15: the captured card has its intent and old amount at the time of the amount fact', async () => {
  settle.mockResolvedValue(answer('captured', 800, 'pi_7'));
  const { check, leg, result } = await restored([captured()]);
  const during: Payment[] = [];
  registerFactsLogger.addSink({ id: 'at-amount', levels: ['warn'], write: () => during.push(...result.current.registerView().takenLegs) });
  expect(await check()).toMatchObject({ outcome: 'captured' });
  expect(during).toMatchObject([{ paymentIntentId: 'pi_7', amountMinor: 1000 }]);
  expect(facts()).toMatchObject([{ type: changed, oldAmountMinor: 1000, serverAmountMinor: 800 }]);
  expect(leg()).toMatchObject({ status: 'captured', paymentIntentId: 'pi_7', amountMinor: 800 });
});

it('R16: a manual not-found reply opens the captured release but leaves recheck in place', async () => {
  settle.mockRejectedValue(unknown(true));
  const { id, result, check, kind, release } = await restored([captured()]);
  expect(await check()).toMatchObject({ outcome: 'held', failureReason: 'not_found' });
  expect(result.current.restartLegs.recheck).toEqual([id]); expect(kind()).toBe('store_cannot_find'); expect(await release(cannotFind)).toBe(true);
});

it.each([unknown(false), new Error('offline')])('R17: a manual error (%s) cannot release the capture', async error => {
  settle.mockRejectedValue(error);
  const { check, kind, release, result } = await restored([captured()]);
  expect(await check()).toMatchObject({ outcome: 'held', failureReason: error.message });
  expect(kind()).toBe('lookup_first'); expect(await release(cannotFind)).toBe(false); expect(result.current.error).toBe(RESTART_LOOKUP_FIRST);
});

it('R18: releasing in a later session names the original session without looking it up', async () => {
  const find = vi.fn(), findOne = vi.fn(), findDocumentsById = vi.fn();
  const sessions = { find, findOne, storageInstance: { findDocumentsById } } as unknown as RegisterSessionCollection;
  const { rerender, release } = await restored([captured()], { capability: false, sessions });
  rerender({ sessionId: 's2' }); expect(await release(cannotFind)).toBe(true);
  expect(facts()).toMatchObject([{ type: released, legSessionId: 's1', sessionId: 's2' }]);
  for (const read of [find, findOne, findDocumentsById]) expect(read).not.toHaveBeenCalled();
});

it('R19: looks up each split leg once and in leg order', async () => {
  const first = pending(), second = { ...pending(), amountMinor: 500 };
  settle.mockResolvedValueOnce(answer('captured', 800)).mockResolvedValueOnce(answer('captured', 500, 'pi_2'));
  const { result } = await restored([first, second], { price: 1500 });
  expect(settle.mock.calls.map(([input]) => input.legId)).toEqual([first.id, second.id]);
  expect(result.current.order.payments).toMatchObject([{ status: 'captured', amountMinor: 800 }, { status: 'captured', amountMinor: 500 }]);
  expect(result.current.order.balanceDueMinor).toBe(200);
});

function delayReply(amountMinor = 1000) {
  let resolve!: (value: CollectResult) => void;
  settle.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  return () => resolve(answer('captured', amountMinor));
}

it('R20: closing after lookup starts permits the intent write but not the capture', async () => {
  const finish = delayReply(), { id, result, leg, reply } = await restored();
  closingByRegister.set(registerId, new Map([[db, Promise.resolve() as never]]));
  await act(async () => { finish(); expect(await reply()).toMatchObject({ outcome: 'held', failureReason: 'register_closing' }); });
  expect(leg()).toMatchObject({ status: 'pending', paymentIntentId: 'pi_9' });
  expect(result.current.error).toBe(REGISTER_CLOSING); expect(facts()).toEqual([]);
  expect(result.current.restartLegs.unknown).toEqual([id]);
});

it('R21: ignores the reply after park and starts a fresh lookup at the next resume', async () => {
  const finish = delayReply(), { orderId, result, leg, reply } = await restored();
  const original = leg();
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  finish(); expect(await reply()).toMatchObject({ outcome: 'refused', failureReason: 'not_held' });
  await waitFor(async () => {
    const saved = JSON.parse((await db.pos_drafts.findOne(orderId).exec()).toJSON().data);
    expect(saved.payments).toEqual([{ ...original, providerTaken: true }]);
  });
  expect(facts()).toEqual([]);
  settle.mockRejectedValueOnce(unknown(false));
  await act(async () => { expect(await result.current.resume(orderId)).toBeNull(); });
  expect(settle.mock.calls.map(([input]) => input.legId)).toEqual([original.id, original.id]);
});

it('R22: ignores the old answer after parking and opening another sale with the same leg id', async () => {
  const finish = delayReply(), { id, orderId, result, leg, reply } = await restored();
  const other = await seed([pending(id)], 1000);
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  settle.mockRejectedValueOnce(unknown(false));
  await act(async () => { expect(await result.current.resume(other)).toBeNull(); });
  const original = leg(); finish();
  expect(await reply()).toMatchObject({ outcome: 'refused', failureReason: 'not_held' });
  expect(leg()).toEqual(original); expect(leg().paymentIntentId).toBeUndefined(); expect(facts()).toEqual([]);
  await waitFor(async () => expect(JSON.parse((await db.pos_drafts.findOne(orderId).exec()).toJSON().data).payments[0]).toMatchObject({ id, providerTaken: true }));
});

it.each(['captured', 'authorized', 'error'] as const)('W5: a late restart %s stays with the parked sale', async outcome => {
  let finish!: () => void;
  settle.mockReturnValueOnce(new Promise((resolve, reject) => {
    finish = () => outcome === 'error' ? reject(new PaymentStateUnknownError(undefined, false, false, true)) : resolve(answer(outcome));
  }));
  const { id, orderId, result, leg, reply } = await restored();
  expect(result.current.restartLegs.unknown).toEqual([id]);
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  finish(); expect(await reply()).toMatchObject({ outcome: 'refused', failureReason: 'not_held' });
  await waitFor(async () => expect(JSON.parse((await db.pos_drafts.findOne(orderId).exec()).toJSON().data).payments[0]).toMatchObject({ id, providerTaken: true }));
  settle.mockRejectedValueOnce(unknown(false));
  await act(async () => { expect(await result.current.resume(orderId)).toBeNull(); });
  expect(leg()).toMatchObject({ id, status: 'pending', providerTaken: true });
});

it.each(['captured', 'authorized'] as const)('G1: a restart %s while parking marks the pending leg', async outcome => {
  let finish!: (value: CollectResult) => void;
  settle.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const { id, orderId, result, leg, reply } = await restored();
  await act(async () => {
    const parking = result.current.park();
    finish(answer(outcome));
    expect(await reply()).toMatchObject({ outcome: 'held', failureReason: 'saving' });
    await parking;
  });
  const held = result.current.order.id === orderId ? leg() : JSON.parse((await db.pos_drafts.findOne(orderId).exec()).toJSON().data).payments[0];
  expect(held).toMatchObject({ id, status: 'pending', providerTaken: true });
});

it('W5b: a restart capture that lands after the screen is gone marks the saved draft', async () => {
  let finish!: (value: CollectResult) => void;
  settle.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const { id, orderId, reply, unmount } = await restored([pending()], { autosave: true });
  const saved = async () => {
    const doc = await db.pos_drafts.findOne(orderId).exec();
    return doc && JSON.parse(doc.toJSON().data).payments[0];
  };
  await waitFor(async () => expect(await saved()).toMatchObject({ id, status: 'pending' }));
  expect((await saved()).providerTaken).toBeUndefined();
  const answered = reply();
  unmount(); finish(answer());
  expect(await answered).toMatchObject({ outcome: 'captured' });
  await waitFor(async () => expect(await saved()).toMatchObject({ id, status: 'pending', providerTaken: true }));
});

it('F2b: a status write that throws in the restart path leaves the card marked as taken', async () => {
  let finish!: (value: CollectResult) => void;
  settle.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const { id, leg, reply } = await restored();
  const answered = reply(), clock = vi.spyOn(Date.prototype, 'toISOString').mockImplementationOnce(() => { throw new Error('clock down'); });
  // Without a payment reference the status is the first thing written.
  const { providerRefs: _, ...capture } = answer();
  await act(async () => { finish(capture as CollectResult); await expect(answered).rejects.toThrow('clock down'); });
  clock.mockRestore();
  expect(leg()).toMatchObject({ id, status: 'pending', providerTaken: true });
});

it('F3: a restart capture without providerRefs records the leg without an intent', async () => {
  const { providerRefs: _, ...capture } = answer();
  settle.mockResolvedValueOnce(capture as CollectResult);
  const { leg, reply } = await restored();
  expect(await reply()).toMatchObject({ outcome: 'captured' });
  expect(leg().status).toBe('captured');
  expect(leg().paymentIntentId).toBeUndefined();
  expect(leg().providerTaken).toBeUndefined();
});

it('R23: a failed amount fact leaves the pending card and its amount intact but retains the intent', async () => {
  settle.mockResolvedValue(answer('captured', 800));
  registerFactsLogger.addSink({ id: 'at-amount', levels: ['warn'], write: () => { throw new Error('sink down'); } });
  const { id, result, leg, reply } = await restored();
  expect(await reply()).toMatchObject({ outcome: 'unrecorded', failureReason: 'fact_unrecorded' });
  expect(result.current.restartLegs.unknown).toEqual([id]);
  expect(leg()).toMatchObject({ status: 'pending', amountMinor: 1000, paymentIntentId: 'pi_9' }); expect(result.current.error).toBe(RESTART_AMOUNT_NOT_RECORDED);
});

it.each(['pending', 'captured', 'over-captured', 'still rechecking', 'legacy id'] as const)('R24: refuses a mismatched release for %s', async scenario => {
  const withIntent = { ...captured(scenario === 'legacy id' ? 'leg-0' : uuidv7()), paymentIntentId: 'pi_1' };
  const mixed = scenario === 'over-captured' || scenario === 'legacy id';
  const legs = mixed ? [withIntent, cash()] : [scenario === 'still rechecking' ? withIntent : scenario === 'pending' ? pending() : captured()];
  const { result, id, kind, release, check } = await restored(legs, { price: mixed ? 1500 : scenario === 'still rechecking' ? 500 : 1000, capability: false });
  if (mixed) {
    settle.mockResolvedValue(answer('captured', 1200, 'pi_1'));
    expect(await check()).toMatchObject({ outcome: 'captured' });
  }
  if (scenario === 'still rechecking') expect(result.current.restartLegs.recheck).toEqual([id]);
  expect(kind()).toBe(scenario === 'pending' ? 'no_charge_found' : scenario === 'captured' ? 'store_cannot_find' : scenario === 'over-captured' ? 'server_amount_differs' : null);
  const before = facts();
  expect(await release(scenario === 'pending' || scenario === 'over-captured' ? cannotFind : differs)).toBe(false); expect(facts()).toEqual(before);
});

it('R25: a legacy captured server leg still gets the pre-update completion refusal', async () => {
  const { result } = await restored([captured('leg-0')]);
  expect(result.current.restartLegs.recheck).toEqual([]);
  await act(() => result.current.complete()); expect(result.current.error).toBe(SERVER_LEG_BEFORE_UPDATE);
});

it('T12: an unknown lookup with money taken marks the held leg', async () => {
  settle.mockRejectedValueOnce(new PaymentStateUnknownError('pi_9', true, false, true));
  const { leg, reply } = await restored();
  expect(await reply()).toMatchObject({ outcome: 'held', failureReason: PAYMENT_STATE_UNKNOWN });
  expect(leg()).toMatchObject({ status: 'pending', providerTaken: true, paymentIntentId: 'pi_9' });
});

it('R26: an automatic lookup keeps a cancel-uncertain card pending and barred from capture', async () => {
  settle.mockRejectedValueOnce(new PaymentStateUnknownError('pi_9', true));
  const { leg, reply } = await restored();
  await reply();
  expect(leg()).toMatchObject({ paymentIntentId: 'pi_9', captureBarred: true, status: 'pending' });
});

it('R27: an intent takes precedence over notFound on a manual check', async () => {
  settle.mockRejectedValueOnce(new Error('offline'));
  const { check, kind, leg, reply } = await restored();
  expect(await reply()).toMatchObject({ failureReason: 'offline' });
  settle.mockRejectedValueOnce(new PaymentStateUnknownError('pi_9', false, true));
  expect(await check()).toMatchObject({ failureReason: PAYMENT_STATE_UNKNOWN });
  expect(leg().paymentIntentId).toBe('pi_9');
  expect(kind()).toBeNull();
});

it('R28: parking clears notFound until the next lookup confirms no charge', async () => {
  settle.mockRejectedValueOnce(unknown(true));
  const { orderId, result, kind } = await restored();
  expect(kind()).toBe('no_charge_found');
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  let rejectLookup!: (error: PaymentStateUnknownError) => void;
  settle.mockReturnValueOnce(new Promise((_, reject) => { rejectLookup = reject; }));
  await act(async () => { expect(await result.current.resume(orderId)).toBeNull(); });
  expect(settle).toHaveBeenCalledTimes(2);
  expect(kind()).toBe('lookup_first');
  await act(async () => { rejectLookup(unknown(true)); });
  await waitFor(() => expect(kind()).toBe('no_charge_found'));
});

it('R29: a captured UUID leg without an intent completes without the lookup option', async () => {
  const { result, kind } = await restored([captured()], { option: false });
  expect(result.current.restartLegs).toEqual({ recheck: [], unknown: [] });
  expect(kind()).toBeNull();
  await act(() => result.current.complete());
  expect(result.current.error).toBeNull(); expect(result.current.stage.kind).toBe('receipt');
});

it.each([['R30', 'Check payment'], ['R32', 'park and resume']] as const)('T11 T13 %s: %s applies the server amount after the fact sink recovers', async (_row, retry) => {
  settle.mockResolvedValue(answer('captured', 800));
  registerFactsLogger.addSink({ id: 'restart-lookup', levels: ['warn'], write: () => { throw new Error('sink down'); } });
  const { id, orderId, result, leg, reply, check } = await restored();
  expect(await reply()).toMatchObject({ outcome: 'unrecorded', failureReason: 'fact_unrecorded' });
  expect(leg().providerTaken).toBe(true);
  expect(leg()).toMatchObject({ status: 'pending', amountMinor: 1000, paymentIntentId: 'pi_9' });
  expect(result.current.restartLegs.unknown).toEqual([id]);
  registerFactsLogger.removeSink('restart-lookup');
  registerFactsLogger.addSink({ id: 'restart-lookup', levels: ['warn'], write: entry => entries.push(entry) });
  if (retry === 'Check payment') expect(await check()).toMatchObject({ outcome: 'captured' });
  else {
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    await act(async () => { expect(await result.current.resume(orderId)).toBeNull(); });
  }
  expect(leg()).toMatchObject({ status: 'captured', amountMinor: 800, paymentIntentId: 'pi_9' });
  expect(leg()).not.toHaveProperty('providerTaken');
  expect(leg().partial).toBeUndefined(); expect(result.current.order.balanceDueMinor).toBe(200);
  expect(facts()).toMatchObject([{ type: changed, legId: id, oldAmountMinor: 1000, serverAmountMinor: 800 }]);
});

it('T11 T13 R31: Check payment applies the server amount once register closing ends', async () => {
  const finish = delayReply(800), { id, result, leg, reply, check } = await restored();
  closingByRegister.set(registerId, new Map([[db, Promise.resolve() as never]]));
  await act(async () => { finish(); expect(await reply()).toMatchObject({ outcome: 'held', failureReason: 'register_closing' }); });
  expect(leg().providerTaken).toBe(true);
  expect(leg()).toMatchObject({ status: 'pending', amountMinor: 1000, paymentIntentId: 'pi_9' });
  expect(result.current.restartLegs.unknown).toEqual([id]); expect(facts()).toEqual([]);
  closingByRegister.delete(registerId);
  settle.mockResolvedValue(answer('captured', 800));
  expect(await check()).toMatchObject({ outcome: 'captured' });
  expect(leg()).toMatchObject({ status: 'captured', amountMinor: 800, paymentIntentId: 'pi_9' });
  expect(leg()).not.toHaveProperty('providerTaken');
  expect(leg().partial).toBeUndefined(); expect(result.current.order.balanceDueMinor).toBe(200);
  expect(facts()).toMatchObject([{ type: changed, legId: id, oldAmountMinor: 1000, serverAmountMinor: 800 }]);
});

it('R33: without restart lookup, a restored card larger than the sale is not an over-capture', async () => {
  const card = { ...captured(), paymentIntentId: 'pi_1' };
  const { id, result, check, leg, kind } = await restored([card], { price: 500, option: false });
  expect(result.current.restartLegs.recheck).toEqual([id]);
  settle.mockResolvedValue(answer('captured', 1000, 'pi_1'));
  expect(await check()).toMatchObject({ outcome: 'captured' });
  expect(leg().amountMinor).toBe(1000);
  expect(kind()).toBeNull();
  await act(() => result.current.complete());
  expect(result.current.error).not.toBe(SERVER_AMOUNT_OVER);
});

it('R34: without restart lookup, an unknown answer after parking keeps the payment-state refusal', async () => {
  const card = { ...captured(), paymentIntentId: 'pi_1' };
  const { result, check } = await restored([card], { option: false });
  let rejectLookup!: (error: PaymentStateUnknownError) => void;
  settle.mockReturnValueOnce(new Promise((_, reject) => { rejectLookup = reject; }));
  const reply = Promise.resolve(check());
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  rejectLookup(new PaymentStateUnknownError('pi_1'));
  expect(await reply).toMatchObject({ outcome: 'held', failureReason: PAYMENT_STATE_UNKNOWN });
  expect(facts()).toEqual([]);
});

it('R35: an unknown answer on the retry keeps the leg listed', async () => {
  settle.mockResolvedValue(answer('captured', 800));
  registerFactsLogger.addSink({ id: 'restart-lookup', levels: ['warn'], write: () => { throw new Error('sink down'); } });
  const { id, result, leg, reply, check } = await restored();
  expect(await reply()).toMatchObject({ outcome: 'unrecorded', failureReason: 'fact_unrecorded' });
  expect(leg()).toMatchObject({ status: 'pending', amountMinor: 1000, paymentIntentId: 'pi_9' });
  expect(result.current.restartLegs.unknown).toEqual([id]);
  settle.mockRejectedValueOnce(new PaymentStateUnknownError('pi_9'));
  expect(await check()).toMatchObject({ failureReason: PAYMENT_STATE_UNKNOWN });
  expect(result.current.restartLegs.unknown).toEqual([id]);
  registerFactsLogger.removeSink('restart-lookup');
  registerFactsLogger.addSink({ id: 'restart-lookup', levels: ['warn'], write: entry => entries.push(entry) });
  settle.mockResolvedValue(answer('captured', 800));
  expect(await check()).toMatchObject({ outcome: 'captured' });
  expect(leg()).toMatchObject({ status: 'captured', amountMinor: 800 });
  expect(leg().partial).toBeUndefined(); expect(result.current.order.balanceDueMinor).toBe(200);
  expect(facts()).toMatchObject([{ type: changed, oldAmountMinor: 1000, serverAmountMinor: 800 }]);
});

it('R36: restore looks up a listed pending leg with an intent once', async () => {
  const card = { ...pending(), paymentIntentId: 'pi_9' };
  settle.mockResolvedValue(answer('captured', 800));
  const { result, leg, reply } = await restored([card], { restart: { recheck: [], unknown: [card.id] } });
  expect(await reply()).toMatchObject({ outcome: 'captured' });
  expect(settle).toHaveBeenCalledTimes(1);
  expect(leg()).toMatchObject({ status: 'captured', amountMinor: 800 });
  expect(leg().partial).toBeUndefined(); expect(result.current.order.balanceDueMinor).toBe(200);
  expect(facts()).toMatchObject([{ type: changed, oldAmountMinor: 1000, serverAmountMinor: 800 }]);
});

it.each(['without a saved list', 'without the lookup option'])('R37: restore leaves a pending leg with an intent unlisted %s', async reason => {
  const card = { ...pending(), paymentIntentId: 'pi_9' };
  const { result } = await restored([card], reason === 'without a saved list' ? {} : { option: false, restart: { recheck: [], unknown: [card.id] } });
  expect(settle).not.toHaveBeenCalled();
  expect(result.current.restartLegs.unknown).toEqual([]);
  expect(facts()).toEqual([]);
});

it('R38: a pending leg with an intent is not offered no charge found when its driver cannot look it up', async () => {
  const card = { ...pending(), paymentIntentId: 'pi_9' };
  const { result, kind, release, leg } = await restored([card], { capability: false, restart: { recheck: [], unknown: [card.id] } });
  expect(settle).not.toHaveBeenCalled();
  expect(result.current.restartLegs.unknown).toEqual([]);
  expect(kind()).toBeNull();
  expect(await release(noCharge)).toBe(false);
  expect(leg()).toMatchObject({ status: 'pending', paymentIntentId: 'pi_9', amountMinor: 1000 });
  expect(facts()).toEqual([]);
});
