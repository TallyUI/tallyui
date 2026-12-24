import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type Payment } from '../order';
import { markDraftTaken } from '../order/order-drafts';
import { createSimulatedDriver, PaymentStateUnknownError, type CollectResult, type TerminalLegResult } from '../payment-driver';
import { uuidv7 } from '../pos-order';
import { registerFactsLogger } from '../register/facts';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { lateTaken, lateTakenKey } from './mounted-sales';
import { PAYMENT_NOT_RELEASABLE, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const method = { ...paymentMethodOf('external'), id: 'card', capture: { mode: 'server', provider: 'simulated', hardware: null } };
const approval = { reason: 'No charge', approvedBy: '7', check: 'not_possible' as const };
const answer = (outcome: CollectResult['outcome'] = 'captured', amountMinor = 400): CollectResult =>
  ({ outcome, amountMinor, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
const card = (id = uuidv7()): Payment => ({ id, method: 'external', methodId: 'card', captureMode: 'server', amountMinor: 400, status: 'pending', paymentIntentId: 'pi_1' });
const facts: LogEntry[] = [];
let db: RxDatabase;
async function open(name = 'latetaken' + uuidv7().replaceAll('-', '')) {
  db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ drafts: { schema: orderDraftSchema } });
}
beforeEach(async () => {
  await open();
  facts.length = 0;
  registerFactsLogger.addSink({ id: 'late-taken', levels: ['warn'], write: entry => facts.push(entry) });
});
afterEach(async () => {
  registerFactsLogger.removeSink('late-taken');
  cleanup(); lateTaken.clear(); await db.remove();
});

async function cart(leg?: Payment, taxExempt = false) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(pricing)) });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  if (taxExempt) builder.setTaxExempt(true);
  if (leg) builder.addPayment(leg);
  const order = builder.getSnapshot();
  await writeOrderDraft(db.drafts, order);
  return order.id;
}
function screen(autosave = false, taxExempt = false) {
  return renderHook(() => useSale(pricing, { registerId: 'register', cashierRef: 'cashier', capabilities: { orderCreate: 17, taxExempt },
    drafts: db.drafts, autosave, session: { id: 's1', sessions: {} as RegisterSessionCollection },
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
}
async function resume(orderId: string, autosave = false, taxExempt = false) {
  const hook = screen(autosave, taxExempt);
  await act(async () => { expect(await hook.result.current.resume(orderId)).toBeNull(); });
  return hook;
}
async function saved(id: string) {
  const doc = await db.drafts.findOne(id).exec();
  return doc && JSON.parse(doc.toJSON().data).payments[0];
}
function delayReply() {
  let finish!: (value?: CollectResult | Error) => void;
  const reply = new Promise<CollectResult>((resolve, reject) => {
    finish = (value = answer()) => value instanceof Error ? reject(value) : resolve(value);
  });
  const ask = vi.fn(() => reply);
  return { finish, ask, driver: { ...createSimulatedDriver(), settle: ask, collect: ask } };
}
async function checking(barred = true, autosave = false, taxExempt = false) {
  const leg = card();
  if (barred) leg.captureBarred = true;
  const orderId = await cart(leg, taxExempt), { result, unmount } = await resume(orderId, autosave, taxExempt);
  const { finish, ask, driver } = delayReply();
  const press = { legId: leg.id, driver, method, transport: 'network' as const };
  const pending = result.current.settleTerminalLeg(press);
  expect(ask).toHaveBeenCalledOnce();
  const park = () => act(async () => { expect(await result.current.park()).toBeNull(); });
  const restore = () => act(async () => { expect(await result.current.resume(orderId)).toBeNull(); });
  return { orderId, leg, result, unmount, finish, press, pending, park, restore };
}

it.each([
  ['W1', true, answer()], ['W2 capture', false, answer()], ['W2 authorization', false, answer('authorized')],
  ['W3', true, new PaymentStateUnknownError('pi_1', true, false, true)], ['W4', true, answer('captured', 350)], ['W4 partial', false, answer('captured', 350)],
] as const)('%s: a late answer prevents release after resume', async (_row, barred, value) => {
  const { orderId, leg, result, finish, pending, park, restore } = await checking(barred);
  await park(); finish(value); await pending;
  const marked = { ...leg, providerTaken: true };
  await waitFor(async () => expect(await saved(orderId)).toEqual(marked));
  await restore();
  expect(result.current.order.payments).toEqual([marked]);
  expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBe(PAYMENT_NOT_RELEASABLE);
  expect(result.current.order.payments).toEqual([marked]);
  expect(facts).toEqual([]);
});

it.each([true, false])('W6: switching to another sale with the same leg id, barred: %s', async barred => {
  const { orderId, leg, result, finish, pending, park } = await checking(barred, true);
  const other = { ...card(leg.id), paymentIntentId: 'pi_other' }, second = await cart(other);
  await park();
  await act(async () => { expect(await result.current.switchSale(second)).toBeNull(); });
  await waitFor(async () => expect(await saved(second)).toEqual(other));
  finish(); await pending;
  await waitFor(async () => expect(await saved(orderId)).toEqual({ ...leg, providerTaken: true }));
  expect(result.current.order.payments).toEqual([other]);
  expect(await saved(second)).toEqual(other);
  await park();
  await act(async () => { expect(await result.current.resume(second)).toBeNull(); });
  expect(result.current.order.payments).toEqual([other]);
  act(() => { expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBeNull(); });
});

it.each([400, 350])('W7: an unmounted check keeps its recorded capture of %s for a new hook', async amount => {
  const { orderId, leg, finish, pending, unmount } = await checking(false, true);
  await waitFor(async () => expect(await saved(orderId)).toEqual(leg));
  unmount(); finish(answer('captured', amount));
  expect(await pending).toMatchObject(amount === 400 ? { outcome: 'captured' } : { outcome: 'unrecorded', failureReason: 'under_charge' });
  await waitFor(async () => expect(await saved(orderId)).toEqual({ ...leg, providerTaken: true }));
  const { result } = await resume(orderId);
  expect(result.current.order.payments[0].providerTaken).toBe(true);
  expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBe(PAYMENT_NOT_RELEASABLE);
});

it.each([[true, 400], [true, 350], [false, 400]] as const)('W8: collect returns after unmount, draft present: %s, amount: %s', async (autosave, amount) => {
  const orderId = await cart(), { result, unmount } = await resume(orderId, autosave);
  const { driver, finish, ask } = delayReply();
  let pending!: Promise<TerminalLegResult>;
  await act(async () => { pending = result.current.collectTerminalLeg({ driver, method, amountMinor: 400, transport: 'network' }); });
  await waitFor(() => expect(ask).toHaveBeenCalledOnce());
  const leg = result.current.order.payments[0];
  if (autosave) expect(await saved(orderId)).toEqual(leg);
  unmount(); finish(answer('captured', amount));
  expect(await pending).toMatchObject(amount === 400 ? { outcome: 'captured' } : { outcome: 'unrecorded', failureReason: 'under_charge' });
  if (autosave) await waitFor(async () => expect(await saved(orderId)).toEqual({ ...leg, providerTaken: true }));
  else expect(await saved(orderId)).toBeNull();
});

it('W9: a sale current again records the capture once', async () => {
  const { result, finish, pending, park, restore } = await checking(false);
  await park(); await restore();
  await act(async () => { finish(); expect(await pending).toMatchObject({ outcome: 'captured' }); });
  expect(result.current.order.payments).toMatchObject([{ status: 'captured', amountMinor: 400 }]);
  expect(result.current.order.payments[0].providerTaken).toBeUndefined();
  expect(result.current.order.balanceDueMinor).toBe(600);
  expect(lateTaken.size).toBe(0);
});

it.each([false, true])('W10 W14: resume has already read the draft, patch rejects: %s', async rejects => {
  const { orderId, leg, result, finish, pending, park, restore } = await checking();
  await park();
  const query = db.drafts.findOne(orderId), read = query.exec.bind(query);
  vi.spyOn(db.drafts, 'findOne').mockReturnValueOnce(query);
  vi.spyOn(query, 'exec').mockImplementationOnce(async () => {
    const doc = await read();
    if (rejects) {
      Object.defineProperty(doc, 'incrementalModify', { configurable: true, writable: true, value: doc.incrementalModify });
      vi.spyOn(doc, 'incrementalModify').mockRejectedValueOnce(new Error('store failed'));
    }
    finish();
    expect(await pending).toMatchObject({ outcome: 'held', failureReason: 'capture_barred' });
    if (rejects) await waitFor(() => expect(facts).toHaveLength(1));
    else await waitFor(async () => expect((await saved(orderId)).providerTaken).toBe(true));
    expect(JSON.parse(doc.toJSON().data).payments[0]).toEqual(leg);
    return doc;
  });
  await restore();
  expect(result.current.order.payments).toEqual([{ ...leg, providerTaken: true }]);
});

it('W11: a hook that resumed before the first hook heard back refuses release and marks the leg', async () => {
  const { orderId, leg, finish, pending, unmount } = await checking(false, true);
  await waitFor(async () => expect(await saved(orderId)).toEqual(leg));
  unmount();
  const { result } = await resume(orderId);
  finish(); await pending;
  expect(result.current.order.payments).toEqual([leg]);
  act(() => { expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBe(PAYMENT_NOT_RELEASABLE); });
  expect(result.current.order.payments).toEqual([{ ...leg, providerTaken: true }]);
  expect(facts).toEqual([]);
});

it('W12: reopening the database without module memory restores the mark', async () => {
  const { orderId, leg, finish, pending, park, unmount } = await checking();
  await park(); finish(); await pending;
  await waitFor(async () => expect((await saved(orderId)).providerTaken).toBe(true));
  unmount(); lateTaken.clear();
  const name = db.name;
  await db.close(); await open(name);
  const { result } = await resume(orderId);
  expect(result.current.order.payments).toEqual([{ ...leg, providerTaken: true }]);
});

it.each(['gone', 'unreadable', 'missing', 'authorized', 'device', 'locked'])('W13: %s draft or leg stays unchanged', async mode => {
  const leg = card(), orderId = await cart(leg);
  const doc = await db.drafts.findOne(orderId).exec();
  const patch = mode === 'authorized' ? { status: 'authorized' } : mode === 'device' ? { captureMode: 'device' } : mode === 'locked' ? { locked: true } : {};
  const data = mode === 'unreadable' ? '{' : JSON.stringify({ payments: [{ ...leg, ...patch }] });
  if (mode === 'gone') await doc.remove();
  else await doc.incrementalPatch({ data });
  await markDraftTaken(db.drafts, orderId, mode === 'missing' ? uuidv7() : leg.id);
  const after = await db.drafts.findOne(orderId).exec();
  if (mode === 'gone') expect(after).toBeNull();
  else expect(after.toJSON().data).toBe(data);
});

it.each([answer('declined'), answer('cancelled'), new Error('offline'), new PaymentStateUnknownError('pi_1')])('W15: no draft patch for %s', async value => {
  const { orderId, leg, finish, pending, park } = await checking();
  await park();
  const find = vi.spyOn(db.drafts, 'findOne');
  finish(value); await pending;
  expect(find).not.toHaveBeenCalled();
  expect(lateTaken.size).toBe(0);
  expect(await saved(orderId)).toEqual(leg);
});

it('W17: a mounted check marks only its current sale', async () => {
  const { result, finish, pending } = await checking();
  const find = vi.spyOn(db.drafts, 'findOne');
  await act(async () => { finish(); await pending; });
  expect(result.current.order.payments[0].providerTaken).toBe(true);
  expect(find).not.toHaveBeenCalled();
  expect(lateTaken).toEqual(new Set([lateTakenKey(result.current.order.id, result.current.order.payments[0].id)]));
});

it('W18: recording a later authorization permits its release', async () => {
  const { orderId, leg, result, finish, pending, press, park, restore } = await checking(false);
  await park(); finish(); await pending;
  await waitFor(async () => expect((await saved(orderId)).providerTaken).toBe(true));
  await restore();
  expect(result.current.order.payments[0].providerTaken).toBe(true);
  await act(async () => {
    expect(await result.current.settleTerminalLeg({ ...press, driver: { ...press.driver, settle: async () => answer('authorized') } })).toMatchObject({ outcome: 'authorized' });
  });
  expect(result.current.order.payments).toEqual([{ ...leg, status: 'authorized' }]);
  act(() => { expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBeNull(); });
  expect(result.current.order.payments[0].status).toBe('voided');
});

it('W19: a second park keeps the mark on the draft', async () => {
  const { orderId, leg, finish, pending, park, restore } = await checking();
  await park(); finish(); await pending;
  await waitFor(async () => expect((await saved(orderId)).providerTaken).toBe(true));
  await restore(); await park();
  expect(await saved(orderId)).toEqual({ ...leg, providerTaken: true });
});

it('X1: a second hook autosaves its edit with the late capture mark', async () => {
  const { orderId, leg, finish, pending, unmount } = await checking(false, true);
  await waitFor(async () => expect(await saved(orderId)).toEqual(leg));
  unmount();
  const { result } = await resume(orderId, true);
  await waitFor(async () => expect(await saved(orderId)).toEqual(leg));
  finish(); await pending;
  const marked = { ...leg, providerTaken: true };
  await waitFor(async () => expect(await saved(orderId)).toEqual(marked));
  expect(result.current.order.payments).toEqual([leg]);
  act(() => { result.current.setNote('Gift'); });
  await waitFor(async () => {
    const doc = await db.drafts.findOne(orderId).exec();
    expect(JSON.parse(doc.toJSON().data)).toMatchObject({ note: 'Gift', payments: [marked] });
  });
});

it('X2: a second hook parks the late capture mark and release is refused after restart', async () => {
  const { orderId, leg, finish, pending, unmount } = await checking(false, true);
  await waitFor(async () => expect(await saved(orderId)).toEqual(leg));
  unmount();
  const second = await resume(orderId, true);
  await waitFor(async () => expect(await saved(orderId)).toEqual(leg));
  finish(); await pending;
  const marked = { ...leg, providerTaken: true };
  await waitFor(async () => expect(await saved(orderId)).toEqual(marked));
  expect(second.result.current.order.payments).toEqual([leg]);
  await act(async () => { expect(await second.result.current.park()).toBeNull(); });
  expect(await saved(orderId)).toEqual(marked);
  second.unmount(); lateTaken.clear();
  const { result } = await resume(orderId);
  expect(result.current.order.payments).toEqual([marked]);
  expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBe(PAYMENT_NOT_RELEASABLE);
});

it.each([
  ['Y1', true, true], ['Y2', true, false], ['Y4', false, false],
] as const)('%s: a parked capture still bars release after restart', async (_row, exempt, capability) => {
  const { orderId, leg, finish, pending, park, unmount } = await checking(true, false, exempt);
  await park(); finish(); await pending;
  const marked = { ...leg, providerTaken: true };
  await waitFor(async () => expect(await saved(orderId)).toEqual(marked));
  const draft = JSON.parse((await db.drafts.findOne(orderId).exec()).toJSON().data);
  if (exempt) expect(draft.exemptedFrom.payments).toEqual([marked]);
  else expect(draft).not.toHaveProperty('exemptedFrom');
  unmount(); lateTaken.clear();
  const { result } = await resume(orderId, false, capability);
  expect(result.current.order.taxExempt === true).toBe(capability);
  expect(result.current.order.payments).toEqual([marked]);
  expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBe(PAYMENT_NOT_RELEASABLE);
  expect(result.current.order.payments[0].status).toBe('pending');
});

it('Y3: the second hook parks the late answer on an exempt sale before restart', async () => {
  const { orderId, leg, finish, pending, park, unmount } = await checking(true, false, true);
  await park();
  const second = await resume(orderId, false, true);
  finish(); await pending;
  expect(second.result.current.order.payments).toEqual([leg]);
  await act(async () => { expect(await second.result.current.park()).toBeNull(); });
  unmount(); second.unmount(); lateTaken.clear();
  const { result } = await resume(orderId, false, true);
  expect(result.current.order.payments).toEqual([{ ...leg, providerTaken: true }]);
  expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBe(PAYMENT_NOT_RELEASABLE);
  expect(result.current.order.payments[0].status).toBe('pending');
});

it('Y5: marking again repairs a missing mark in exemptedFrom', async () => {
  const leg = card(), orderId = await cart(leg, true), marked = { ...leg, providerTaken: true };
  const doc = await db.drafts.findOne(orderId).exec();
  const draft = JSON.parse(doc.toJSON().data);
  await doc.incrementalPatch({ data: JSON.stringify({ ...draft, payments: [marked] }) });
  await markDraftTaken(db.drafts, orderId, leg.id);
  const after = JSON.parse((await db.drafts.findOne(orderId).exec()).toJSON().data);
  expect(after.payments).toEqual([marked]);
  expect(after.exemptedFrom.payments).toEqual([marked]);
});

it('Y6: resume removes an exempt draft marked after the read', async () => {
  const { orderId, leg, result, finish, pending, park, restore } = await checking(true, false, true);
  await park();
  const query = db.drafts.findOne(orderId), read = query.exec.bind(query);
  vi.spyOn(db.drafts, 'findOne').mockReturnValueOnce(query);
  vi.spyOn(query, 'exec').mockImplementationOnce(async () => {
    const doc = await read();
    finish(); await pending;
    await waitFor(async () => expect((await saved(orderId)).providerTaken).toBe(true));
    return doc;
  });
  await restore();
  expect(result.current.order.payments).toEqual([{ ...leg, providerTaken: true }]);
  expect(await saved(orderId)).toBeNull();
});

it.each([false, true])('Y7: a closed resume writes back an answer received after removal, exempt: %s', async exempt => {
  const { orderId, leg, finish, pending, unmount } = await checking(true, true, exempt);
  await waitFor(async () => expect(await saved(orderId)).toEqual(leg));
  unmount();
  const second = screen(false, exempt);
  const doc = await db.drafts.findOne(orderId).exec(), remove = doc.remove.bind(doc);
  Object.defineProperty(doc, 'remove', { configurable: true, writable: true, value: doc.remove });
  vi.spyOn(doc, 'remove').mockImplementationOnce(async () => {
    const removed = await remove();
    finish(); await pending;
    expect(await saved(orderId)).toBeNull();
    second.unmount();
    return removed;
  });
  await act(async () => { expect(await second.result.current.resume(orderId)).toContain('screen closed'); });
  const marked = { ...leg, providerTaken: true };
  expect(await saved(orderId)).toEqual(marked);
  lateTaken.clear();
  const { result } = await resume(orderId, false, exempt);
  expect(result.current.order.payments).toEqual([marked]);
  expect(result.current.releaseUncheckableLeg(leg.id, approval)).toBe(PAYMENT_NOT_RELEASABLE);
  expect(result.current.order.payments[0].status).toBe('pending');
});

it('Y8: writeOrderDraft picks up an answer added during its upsert', async () => {
  const leg = card(), upsert = db.drafts.upsert.bind(db.drafts);
  vi.spyOn(db.drafts, 'upsert').mockImplementationOnce(async draft => {
    lateTaken.add(lateTakenKey(draft.id, leg.id));
    return upsert(draft);
  });
  const orderId = await cart(leg, true);
  const draft = JSON.parse((await db.drafts.findOne(orderId).exec()).toJSON().data);
  expect(draft.payments).toEqual([{ ...leg, providerTaken: true }]);
  expect(draft.exemptedFrom.payments).toEqual(draft.payments);
});

it.each(['Y9', 'Y11'])('%s: two mounted hooks hold the same sale when one hears back', async row => {
  const { orderId, leg, result, finish, pending, park } = await checking();
  await writeOrderDraft(db.drafts, result.current.order);
  const second = await resume(orderId);
  await act(async () => { finish(); await pending; });
  expect(result.current.order.payments[0].providerTaken).toBe(true);
  expect(second.result.current.order.payments).toEqual([leg]);
  if (row === 'Y9') {
    act(() => { expect(second.result.current.releaseUncheckableLeg(leg.id, approval)).toBe(PAYMENT_NOT_RELEASABLE); });
    expect(second.result.current.order.payments[0].status).toBe('pending');
  } else {
    act(() => { expect(result.current.setTenderStatus(leg.id, 'failed')).toBe(true); });
    await park();
    expect(await saved(orderId)).toEqual({ ...leg, status: 'failed' });
  }
});

it('Y10: resume rejects a customer change to a marked draft and leaves the edit intact', async () => {
  const orderId = await cart({ ...card(), providerTaken: true });
  const other = await resume(orderId);
  await writeOrderDraft(db.drafts, other.result.current.order);
  act(() => { other.result.current.setCustomer({ id: '42', name: 'Taylor' }); });
  const { result } = screen();
  const query = db.drafts.findOne(orderId), read = query.exec.bind(query);
  vi.spyOn(db.drafts, 'findOne').mockReturnValueOnce(query);
  vi.spyOn(query, 'exec').mockImplementationOnce(async () => {
    const doc = await read();
    await writeOrderDraft(db.drafts, other.result.current.order);
    return doc;
  });
  await act(async () => { await expect(result.current.resume(orderId)).rejects.toThrow(); });
  const after = (await db.drafts.findOne(orderId).exec()).toJSON().data;
  expect(JSON.parse(after).customer.name).toBe('Taylor');
  expect(after).toBe(JSON.stringify(other.result.current.order));
});
