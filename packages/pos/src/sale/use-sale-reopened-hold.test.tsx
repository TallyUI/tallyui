import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { createSimulatedDriver, type PaymentDriver } from '../payment-driver';
import { AFTER_CLOSE_PAYMENTS_CHANGED, finalizeOrder, posOrderCollection, readHoldEndReason, reopenRefusedOrder, uuidv7, type PosOrder } from '../pos-order';
import { countedTillPayments, countsAsZTransaction } from '../pos-order/till-payments';
import { closingByRegister } from '../register/closing';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import { legStatus } from '../tender/payment-legs';
import { DISCARD_SERVER_LEG, HOLD_CANCEL_NOT_SAVED, HOLD_CANCEL_UNFINISHED, HOLD_RELEASE_UNCONFIRMED, HOLD_RELEASE_NOT_SAVED, REGISTER_CLOSING, REOPEN_SESSION_CLOSED, useSale } from './use-sale';

const currency = 'EUR', registerId = 'register-a', sessionId = 'session-a', capabilities = { orderCreate: 12 };
const tax = { pricesIncludeTax: false, ratesPpm: { default: 0 } };
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; drafts: RxCollection; sessions: RegisterSessionCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `hold${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ pos_orders: posOrderCollection(), drafts: { schema: orderDraftSchema }, sessions: registerSessionCreator() });
  await db.sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-06T08:00:00Z', counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); await db.remove(); });

async function reopened({ cash = 0, card = 0, gone = false, noIntent = false, afterClose = false, legSession = sessionId, soldIn = '' } = {}) {
  const legId = uuidv7(), taxContext = createTaxContext(tax);
  const builder = createOrderBuilder({ currency, taxContext });
  builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 100, currency } });
  if (cash) builder.addPayment({ method: 'cash', amountMinor: cash });
  if (card > 0) builder.addPayment({ method: 'external', amountMinor: card, reference: 'Card' });
  builder.addPayment({ id: legId, method: 'external', captureMode: 'server', amountMinor: 100 - cash - card,
    ...(soldIn ? { noSessionRegisterId: registerId, takenAt: '2026-12-06T07:00:00.000Z', sentWithoutSession: true as const, soldInSessionIds: [soldIn] } : { sessionId: legSession }),
    ...(!noIntent && { paymentIntentId: 'pi_hold' }) });
  const doc = await db.pos_orders.insert({ ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId,
    syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
  const id = await reopenRefusedOrder(doc.id, { orders: db.pos_orders, drafts: db.drafts, sessions: db.sessions, taxContext, variantGone: () => gone });
  if (afterClose) {
    const draft = JSON.parse(String((await db.drafts.findOne(id).exec())!.data));
    await writeOrderDraft(db.drafts, { ...draft, afterClose: { sessionId, createdAt: doc.createdAt, payments: doc.payments, taxMinor: 0, fees: [], shipping: [] } });
  }
  const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...tax}>{children}</TaxProvider>;
  const sale = renderHook(() => useSale({ currency }, { registerId, cashierRef: 'cashier', capabilities, orders: db.pos_orders, drafts: db.drafts,
    session: { id: sessionId, sessions: db.sessions }, onSaleCompleted: async order => { await db.pos_orders.insert(order); } }), { wrapper }).result;
  await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
  const reverse = vi.fn<NonNullable<PaymentDriver['void']>>().mockResolvedValue({ ok: true });
  const driver = { ...createSimulatedDriver(), void: reverse };
  const cancel = async () => await act(async () => sale.current.cancelReopenedHold({ legId, driver }));
  const original = async () => (await db.pos_orders.findOne(id).exec())!.toMutableJSON();
  const leg = () => sale.current.order.payments.find(payment => payment.id === legId)!;
  const release = async () => await act(async () => sale.current.releaseReopenedHold({ legId }));
  const cancelUnknown = async () => {
    reverse.mockResolvedValueOnce({ ok: false, reason: 'unknown_payment' });
    expect(await cancel()).toEqual({ outcome: 'provider', reason: 'unknown_payment' });
  };
  return { doc, sale, leg, legId, reverse, cancel, original, release, cancelUnknown };
}

it('H1: a confirmed single hold leaves the Z and the draft can close', async () => {
  const { doc, sale, leg, legId, reverse, cancel, original } = await reopened();
  expect(await cancel()).toEqual({ outcome: 'cancelled' });
  expect(reverse.mock.calls).toEqual([[{ legId, providerRefs: { paymentIntentId: 'pi_hold' }, amountMinor: 100, currency }]]);
  const row = await original();
  expect(row.payments).toMatchObject([{ id: legId, amountMinor: 0, holdCancelledMinor: 100, holdEndReason: 'cancelled' }]);
  expect(readHoldEndReason(row.payments[0])).toBe('cancelled');
  expect(row.attentionHandledFor).toBe(doc.commandId);
  expect(countedTillPayments(row)).toEqual([]);
  expect(countsAsZTransaction(row)).toBe(false);
  expect(leg().status).toBe('voided');
  act(() => { expect(sale.current.closeSale()).toBeNull(); });
});

it('H2: discard recomputes the pay-back for cash alone after the hold is cancelled', async () => {
  const { sale, cancel, original } = await reopened({ cash: 40, gone: true });
  const before = await original();
  expect(sale.current.discardPayBack()).toEqual({ refusal: DISCARD_SERVER_LEG });
  expect(await cancel()).toEqual({ outcome: 'cancelled' });
  const row = await original();
  expect(row.payments[0]).toStrictEqual(before.payments[0]);
  expect(row.payments[1]).toMatchObject({ amountMinor: 0, holdCancelledMinor: 60 });
  expect(row.attentionHandledFor).toBeUndefined();
  expect(sale.current.discardPayBack()).toHaveProperty('totalMinor', 40);
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBeNull(); });
  expect(countsAsZTransaction(await original())).toBe(false);
});

it.each(['already_captured', 'payment_recorded', 'reader_busy'])('H3: provider refusal %s keeps the original unchanged', async reason => {
  const { leg, reverse, cancel, original } = await reopened(), before = await original(), draft = leg();
  reverse.mockResolvedValueOnce({ ok: false, reason });
  expect(await cancel()).toEqual({ outcome: 'provider', reason });
  expect(await original()).toStrictEqual(before);
  expect(leg()).toStrictEqual(reason === 'reader_busy' ? { ...draft, captureBarred: true } : draft);
});

it('H4: an unreachable provider keeps the hold and original unchanged', async () => {
  const { sale, leg, reverse, cancel, original } = await reopened(), before = await original(), draft = leg();
  reverse.mockRejectedValueOnce(new Error('offline'));
  expect(await cancel()).toEqual({ outcome: 'provider', reason: 'offline' });
  expect(await original()).toStrictEqual(before);
  expect(leg()).toStrictEqual({ ...draft, captureBarred: true });
  expect(sale.current.error).toBeNull();
});

it('H5: a reopened leg without an intent stays locked', async () => {
  const { reverse, cancel } = await reopened({ noIntent: true });
  expect(await cancel()).toEqual({ outcome: 'refused', error: 'leg_locked' });
  expect(reverse).not.toHaveBeenCalled();
});

it('H6: a counted after-close leg cannot be cancelled', async () => {
  const { sale, reverse, cancel } = await reopened({ afterClose: true });
  expect(await cancel()).toEqual({ outcome: 'refused', error: 'after_close' });
  expect(sale.current.error).toBe(AFTER_CLOSE_PAYMENTS_CHANGED);
  expect(reverse).not.toHaveBeenCalled();
});

it('H7: the original leg must belong to the open session', async () => {
  const { sale, reverse, cancel, original } = await reopened({ legSession: 'other' }), before = await original(), draft = sale.current.order;
  expect(await cancel()).toEqual({ outcome: 'refused', error: REOPEN_SESSION_CLOSED });
  expect(reverse).not.toHaveBeenCalled();
  expect(await original()).toStrictEqual(before);
  expect(sale.current.order).toStrictEqual(draft);
});

it('H8: a changed original refuses the write; a confirmed cancel from a new driver records it', async () => {
  const { sale, doc, leg, legId, reverse, cancel, original } = await reopened();
  reverse.mockImplementationOnce(async () => { await doc.incrementalPatch({ syncStatus: 'pending' }); return { ok: true }; });
  expect(await cancel()).toEqual({ outcome: 'refused', error: HOLD_CANCEL_NOT_SAVED });
  expect(sale.current.error).toBe(HOLD_CANCEL_NOT_SAVED);
  expect(leg().status).not.toBe('voided');
  expect((await original()).payments[0].amountMinor).toBe(100);
  await doc.incrementalPatch({ syncStatus: 'rejected' });
  const again = vi.fn<NonNullable<PaymentDriver['void']>>().mockResolvedValue({ ok: true });
  expect(await act(async () => sale.current.cancelReopenedHold({ legId, driver: { ...createSimulatedDriver(), void: again } }))).toEqual({ outcome: 'cancelled' });
  expect(reverse).toHaveBeenCalledTimes(1);
  expect(again.mock.calls).toEqual(reverse.mock.calls);
  expect((await original()).payments[0]).toMatchObject({ amountMinor: 0, holdCancelledMinor: 100 });
  expect(leg().status).toBe('voided');
  expect(sale.current.error).toBeNull();
});

it('H9: voidTender cannot release a reopened hold locally', async () => {
  const { sale, legId, original } = await reopened(), before = await original(), draft = sale.current.order;
  act(() => { expect(sale.current.voidTender(legId)).toBe(false); });
  expect(sale.current.order).toStrictEqual(draft);
  expect(await original()).toStrictEqual(before);
  expect(sale.current.error).toBeNull();
});

it('H10: completing with replacement cash stores only cash on the successor', async () => {
  const { doc, sale, cancel } = await reopened();
  expect(await cancel()).toEqual({ outcome: 'cancelled' });
  act(() => { sale.current.addTender({ method: 'cash', amountMinor: 100 }); });
  await act(async () => sale.current.complete());
  const successor = (await db.pos_orders.find().exec()).find(row => row.id !== doc.id);
  expect(successor?.saleId).toBe(doc.id);
  expect(successor?.payments).toMatchObject([{ method: 'cash', amountMinor: 100 }]);
});

it('H13: completing a mixed sale carries the original cash and only adds replacement cash', async () => {
  const { doc, sale, legId, cancel, original } = await reopened({ cash: 40 }), before = await original();
  expect(await cancel()).toEqual({ outcome: 'cancelled' });
  act(() => { sale.current.addTender({ method: 'cash', amountMinor: 60 }); });
  await act(async () => sale.current.complete());
  const successor = (await db.pos_orders.find().exec()).find(row => row.id !== doc.id);
  expect(successor?.saleId).toBe(doc.id);
  expect(successor?.payments).toMatchObject([{ method: 'cash', amountMinor: 40 }, { method: 'cash', amountMinor: 60 }]);
  const row = await original();
  expect(row.payments[0]).toStrictEqual(before.payments[0]);
  expect(row.payments[1]).toMatchObject({ id: legId, captureMode: 'server', amountMinor: 0, holdCancelledMinor: 60 });
});

it('H14: cancelling a reopened hold refuses during a register close and succeeds afterward', async () => {
  const { sale, reverse, cancel, original } = await reopened(), before = await original();
  try {
    closingByRegister.set(registerId, new Map([[db, new Promise(() => {}) as never]]));
    expect(await cancel()).toEqual({ outcome: 'refused', error: REGISTER_CLOSING });
    expect(reverse).not.toHaveBeenCalled();
    expect(await original()).toStrictEqual(before);
    expect(sale.current.error).toBe(REGISTER_CLOSING);
  } finally {
    closingByRegister.delete(registerId);
  }
  expect(await cancel()).toEqual({ outcome: 'cancelled' });
});

const failures = ['refused', 'throws', 'write refused', 'write lands'] as const;

async function unfinishedCancel({ doc, leg, legId, reverse, cancel, original }: Awaited<ReturnType<typeof reopened>>, failure: typeof failures[number]) {
  if (failure === 'refused' || failure === 'throws') {
    if (failure === 'refused') reverse.mockResolvedValueOnce({ ok: false, reason: 'reader_busy' });
    else reverse.mockRejectedValueOnce(new Error('offline'));
    expect(await cancel()).toEqual({ outcome: 'provider', reason: failure === 'refused' ? 'reader_busy' : 'offline' });
  } else if (failure === 'write refused') {
    reverse.mockImplementationOnce(async () => { await doc.incrementalPatch({ syncStatus: 'pending' }); return { ok: true }; });
    expect(await cancel()).toEqual({ outcome: 'refused', error: HOLD_CANCEL_NOT_SAVED });
    await doc.incrementalPatch({ syncStatus: 'rejected' });
  } else {
    const latest = doc.getLatest(), modify = latest.incrementalModify.bind(latest), amount = leg().amountMinor;
    const spy = vi.spyOn(latest, 'incrementalModify').mockImplementationOnce(async modifier => {
      await modify(modifier);
      throw new Error('save rejected after write');
    });
    try {
      expect(await cancel()).toEqual({ outcome: 'refused', error: HOLD_CANCEL_NOT_SAVED });
    } finally {
      spy.mockRestore();
    }
    expect((await original()).payments.find(payment => payment.id === legId)).toMatchObject({ amountMinor: 0, holdCancelledMinor: amount });
  }
  expect(leg().captureBarred).toBe(true);
  expect(legStatus(leg())).toBe('captured');
}

it.each(['hold', 'cash', 'card'].flatMap(mix => failures.map(failure => ({ mix, failure }))))('H15: $mix / $failure', async ({ mix, failure }) => {
  const setup = await reopened({ cash: mix === 'cash' ? 40 : 0, card: mix === 'card' ? 30 : 0 });
  const { sale, doc } = setup;
  await unfinishedCancel(setup, failure);
  const payments = sale.current.order.payments.map(payment => ({ ...payment }));
  await act(async () => sale.current.complete());
  expect(sale.current.error).toBe(HOLD_CANCEL_UNFINISHED);
  expect(sale.current.saving).toBe(false);
  expect((await db.pos_orders.find().exec()).map(row => row.id)).toEqual([doc.id]);
  expect(sale.current.order.payments).toStrictEqual(payments);
});

it.each([{ test: 'H16', failure: 'write lands' }, { test: 'H17', failure: 'throws' }] as const)('$test: retry after $failure completes with cash only', async ({ failure }) => {
  const setup = await reopened({ cash: 40 }), { sale, doc, legId, reverse, original } = setup;
  await unfinishedCancel(setup, failure);
  const again = vi.fn<NonNullable<PaymentDriver['void']>>().mockResolvedValue({ ok: true });
  expect(await act(async () => sale.current.cancelReopenedHold({ legId, driver: { ...createSimulatedDriver(), void: again } }))).toEqual({ outcome: 'cancelled' });
  expect(again.mock.calls).toEqual(reverse.mock.calls);
  act(() => { sale.current.addTender({ method: 'cash', amountMinor: 60 }); });
  await act(async () => sale.current.complete());
  const successor = (await db.pos_orders.find().exec()).find(row => row.id !== doc.id);
  expect(successor?.payments).toMatchObject([{ method: 'cash', amountMinor: 40 }, { method: 'cash', amountMinor: 60 }]);
  expect((await original()).payments.find(payment => payment.id === legId)).toMatchObject({ amountMinor: 0, holdCancelledMinor: 60 });
});

it('H18: a barred voided hold does not block completion', async () => {
  const { sale, doc, leg, cancel } = await reopened({ cash: 40 });
  expect(await cancel()).toEqual({ outcome: 'cancelled' });
  expect(leg()).toMatchObject({ captureBarred: true, status: 'voided' });
  act(() => { sale.current.addTender({ method: 'cash', amountMinor: 60 }); });
  await act(async () => sale.current.complete());
  expect(sale.current.error).toBeNull();
  expect((await db.pos_orders.find().exec()).find(row => row.id !== doc.id)?.saleId).toBe(doc.id);
});

it.each(['already_captured', 'payment_recorded', 'reader_busy', 'payment_cancelled'])('H19: complete after provider refusal %s', async reason => {
  const { sale, doc, leg, legId, reverse, cancel, original } = await reopened({ cash: 40 }), before = await original();
  reverse.mockResolvedValueOnce({ ok: false, reason });
  expect(await cancel()).toEqual({ outcome: 'provider', reason });
  expect(await original()).toStrictEqual(before);
  if (reason === 'reader_busy' || reason === 'payment_cancelled') {
    expect(leg().captureBarred).toBe(true);
    await act(async () => sale.current.complete());
    expect(sale.current.error).toBe(HOLD_CANCEL_UNFINISHED);
    expect(sale.current.saving).toBe(false);
    expect((await db.pos_orders.find().exec()).map(row => row.id)).toEqual([doc.id]);
    return;
  }
  expect(leg()).not.toHaveProperty('captureBarred');
  await act(async () => sale.current.complete());
  expect(sale.current.error).toBeNull();
  const successor = (await db.pos_orders.find().exec()).find(row => row.id !== doc.id);
  expect(successor?.payments).toMatchObject([{ method: 'cash', amountMinor: 40 }, { id: legId, captureMode: 'server', amountMinor: 60 }]);
  expect(successor?.payments[1]).not.toHaveProperty('captureBarred');
  const hold = (await original()).payments.find(payment => payment.id === legId);
  expect(hold?.amountMinor).toBe(60);
  expect(hold).not.toHaveProperty('holdCancelledMinor');
});

it('H20: retry after a throw carries the hold when the provider confirms capture', async () => {
  const setup = await reopened({ cash: 40 }), { sale, doc, leg, legId, reverse, cancel, original } = setup;
  await unfinishedCancel(setup, 'throws');
  reverse.mockResolvedValueOnce({ ok: false, reason: 'already_captured' });
  expect(await cancel()).toEqual({ outcome: 'provider', reason: 'already_captured' });
  expect(leg()).not.toHaveProperty('captureBarred');
  await act(async () => sale.current.complete());
  expect(sale.current.error).toBeNull();
  const successor = (await db.pos_orders.find().exec()).find(row => row.id !== doc.id);
  expect(successor?.payments).toMatchObject([{ method: 'cash', amountMinor: 40 }, { id: legId, captureMode: 'server', amountMinor: 60 }]);
  expect(successor?.payments[1]).not.toHaveProperty('captureBarred');
  const hold = (await original()).payments.find(payment => payment.id === legId);
  expect(hold?.amountMinor).toBe(60);
  expect(hold).not.toHaveProperty('holdCancelledMinor');
});

it('H21: releasing an unknown single hold removes it from the till and Z and allows close', async () => {
  const { doc, sale, leg, legId, reverse, cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  expect(await release()).toEqual({ outcome: 'cancelled' });
  const row = await original();
  expect(row.payments).toMatchObject([{ id: legId, amountMinor: 0, holdCancelledMinor: 100, holdEndReason: 'released' }]);
  expect(readHoldEndReason(row.payments[0])).toBe('released');
  expect(row.attentionHandledFor).toBe(doc.commandId);
  expect(countedTillPayments(row)).toEqual([]);
  expect(countsAsZTransaction(row)).toBe(false);
  expect(leg()).toMatchObject({ status: 'voided', captureBarred: true });
  expect(reverse).toHaveBeenCalledOnce();
  act(() => { expect(sale.current.closeSale()).toBeNull(); });
});

it('H22: a mixed sale completes with just the carried and replacement cash', async () => {
  const { doc, sale, legId, cancelUnknown, release, original } = await reopened({ cash: 40 });
  await cancelUnknown();
  expect(await release()).toEqual({ outcome: 'cancelled' });
  const row = await original();
  expect(row.payments.find(payment => payment.id === legId)).toMatchObject({ amountMinor: 0, holdCancelledMinor: 60, holdEndReason: 'released' });
  expect(row.payments.find(payment => payment.method === 'cash')).not.toHaveProperty('holdEndReason');
  act(() => { sale.current.addTender({ method: 'cash', amountMinor: 60 }); });
  await act(async () => sale.current.complete());
  expect(sale.current.error).toBeNull();
  const successor = (await db.pos_orders.find().exec()).find(row => row.id !== doc.id);
  expect(successor?.payments).toMatchObject([{ method: 'cash', amountMinor: 40 }, { method: 'cash', amountMinor: 60 }]);
});

it('H22b: discarding after release pays back only the carried cash', async () => {
  const { sale, cancelUnknown, release } = await reopened({ cash: 40, gone: true });
  await cancelUnknown();
  expect(await release()).toEqual({ outcome: 'cancelled' });
  expect(sale.current.discardPayBack()).toHaveProperty('totalMinor', 40);
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBeNull(); });
});

it('H23: release without a provider cancel leaves both legs untouched', async () => {
  const { sale, leg, reverse, release, original } = await reopened(), before = await original(), draft = leg();
  expect(await release()).toEqual({ outcome: 'refused', error: HOLD_RELEASE_UNCONFIRMED });
  expect(sale.current.error).toBe(HOLD_RELEASE_UNCONFIRMED);
  expect(await original()).toStrictEqual(before);
  expect(leg()).toStrictEqual(draft);
  expect(reverse).not.toHaveBeenCalled();
});

it.each(['reader_busy', 'declined', 'offline'])('H24: a later cancel answering %s disarms release', async reason => {
  const { reverse, cancel, cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  if (reason === 'offline') reverse.mockRejectedValueOnce(new Error(reason));
  else reverse.mockResolvedValueOnce({ ok: false, reason });
  expect(await cancel()).toEqual({ outcome: 'provider', reason });
  const before = await original();
  expect(await release()).toEqual({ outcome: 'refused', error: HOLD_RELEASE_UNCONFIRMED });
  expect(await original()).toStrictEqual(before);
});

it('H25: a successful second cancel writes the cancelled amount only once', async () => {
  const { cancel, cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  expect(await cancel()).toEqual({ outcome: 'cancelled' });
  const before = await original();
  expect(before.payments).toMatchObject([{ amountMinor: 0, holdCancelledMinor: 100, holdEndReason: 'cancelled' }]);
  expect((await release()).outcome).toBe('refused');
  expect(await original()).toStrictEqual(before);
});

it('H26: a successful release cannot be repeated', async () => {
  const { cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  expect(await release()).toEqual({ outcome: 'cancelled' });
  const before = await original();
  expect((await release()).outcome).toBe('refused');
  expect(await original()).toStrictEqual(before);
});

it('H27: a register close refuses release without disarming it', async () => {
  const { cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  const before = await original();
  closingByRegister.set(registerId, new Map([[db, new Promise(() => {}) as never]]));
  try {
    expect(await release()).toEqual({ outcome: 'refused', error: REGISTER_CLOSING });
    expect(await original()).toStrictEqual(before);
  } finally { closingByRegister.delete(registerId); }
  expect(await release()).toEqual({ outcome: 'cancelled' });
});

it('H28: a closed session refuses release and keeps the original', async () => {
  const { cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  await (await db.sessions.findOne(sessionId).exec())!.incrementalPatch({ status: 'closed' });
  const before = await original();
  expect(await release()).toEqual({ outcome: 'refused', error: REOPEN_SESSION_CLOSED });
  expect(await original()).toStrictEqual(before);
});

it('H29: release cannot cancel a different intent on the original', async () => {
  const { doc, legId, cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  await doc.incrementalModify(data => {
    data.payments.find(payment => payment.id === legId)!.paymentIntentId = 'pi_other';
    return data;
  });
  expect(await release()).toEqual({ outcome: 'refused', error: HOLD_RELEASE_NOT_SAVED });
  const hold = (await original()).payments.find(payment => payment.id === legId);
  expect(hold).toMatchObject({ paymentIntentId: 'pi_other', amountMinor: 100 });
  expect(hold).not.toHaveProperty('holdCancelledMinor');
});

it('H30: a release whose write throws refuses, keeps the original, and stays armed', async () => {
  const { doc, sale, leg, legId, cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  const latest = doc.getLatest(), modify = latest.incrementalModify.bind(latest);
  vi.spyOn(latest, 'incrementalModify').mockImplementation(modify).mockImplementationOnce(async () => { throw new Error('write failed'); });
    expect(await release()).toEqual({ outcome: 'refused', error: HOLD_RELEASE_NOT_SAVED });
    expect(sale.current.error).toBe(HOLD_RELEASE_NOT_SAVED);
    expect(sale.current.saving).toBe(false);
    const hold = (await original()).payments.find(payment => payment.id === legId);
    expect(hold).toMatchObject({ amountMinor: 100 });
    expect(hold).not.toHaveProperty('holdCancelledMinor');
    expect(leg().status).not.toBe('voided');
  expect(await release()).toEqual({ outcome: 'cancelled' });
  expect((await original()).payments.find(payment => payment.id === legId)).toMatchObject({ amountMinor: 0, holdCancelledMinor: 100 });
});

it('H31: park and resume forget an armed release', async () => {
  const { sale, legId, cancelUnknown, release, original } = await reopened();
  await cancelUnknown();
  const id = sale.current.order.id;
  await act(async () => { expect(await sale.current.park()).toBeNull(); });
  await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
  expect(await release()).toEqual({ outcome: 'refused', error: HOLD_RELEASE_UNCONFIRMED });
  const hold = (await original()).payments.find(payment => payment.id === legId);
  expect(hold).toMatchObject({ amountMinor: 100 });
  expect(hold).not.toHaveProperty('holdCancelledMinor');
  await cancelUnknown();
  expect(await release()).toEqual({ outcome: 'cancelled' });
  expect((await original()).payments.find(payment => payment.id === legId)).toMatchObject({ amountMinor: 0, holdCancelledMinor: 100 });
});

it('H32: a cancel after a release keeps the release', async () => {
  const { cancelUnknown, release, original, cancel } = await reopened();
  await cancelUnknown();
  expect(await release()).toEqual({ outcome: 'cancelled' });
  const before = await original();
  expect(before.payments[0]).toMatchObject({ holdCancelledMinor: 100, holdEndReason: 'released' });
  await cancel();
  expect(await original()).toStrictEqual(before);
});

it('PW77: a hold sent without a session is not cancelled when another session first sold it, though its order\'s own is open', async () => {
  const { sale, legId, reverse, cancel, original } = await reopened({ soldIn: 'other' }), before = await original(), draft = sale.current.order;
  expect(before).toMatchObject({ sessionId, payments: [{ id: legId, sentWithoutSession: true, soldInSessionIds: ['other'] }] });
  expect(before.payments[0]).not.toHaveProperty('sessionId');
  expect(await cancel()).toEqual({ outcome: 'refused', error: REOPEN_SESSION_CLOSED });
  expect(reverse).not.toHaveBeenCalled();
  expect(await original()).toStrictEqual(before);
  expect(sale.current.order).toStrictEqual(draft);
});

it('PW78: nor is it released', async () => {
  const { doc, legId, cancelUnknown, release, original } = await reopened({ soldIn: sessionId });
  await cancelUnknown();
  // The cancel that arms the release asks the same session, so the release's own question needs the other one after it.
  await doc.incrementalModify(data => {
    data.payments.find(payment => payment.id === legId)!.soldInSessionIds = ['other'];
    return data;
  });
  const before = await original();
  expect(before.sessionId).toBe(sessionId);
  expect(before.payments[0]).not.toHaveProperty('sessionId');
  expect(await release()).toEqual({ outcome: 'refused', error: REOPEN_SESSION_CLOSED });
  expect(await original()).toStrictEqual(before);
});

it.each([
  ['PW88: not cancelled', 'cancel', 'the refused order is of another session', 'other', [sessionId]],
  ['PW88: not cancelled', 'cancel', 'another session completed it in between', sessionId, [sessionId, 'other']],
  ['PW89: not released', 'release', 'the refused order is of another session', 'other', [sessionId]],
  ['PW89: not released', 'release', 'another session completed it in between', sessionId, [sessionId, 'other']],
] as const)('%s (%s): the open session first sold the hold, but %s', async (_, how, _why, orderSession, soldIn) => {
  const { doc, legId, reverse, cancel, cancelUnknown, release, original } = await reopened({ soldIn: sessionId });
  if (how === 'release') await cancelUnknown();
  await doc.incrementalModify(data => {
    data.sessionId = orderSession;
    data.payments.find(payment => payment.id === legId)!.soldInSessionIds = [...soldIn];
    return data;
  });
  const before = await original(), asked = reverse.mock.calls.length;
  expect(await (how === 'release' ? release : cancel)()).toEqual({ outcome: 'refused', error: REOPEN_SESSION_CLOSED });
  expect(reverse).toHaveBeenCalledTimes(asked);
  expect(await original()).toStrictEqual(before);
});

it.each(['cancelled', 'released'] as const)('PW79: a hold sent without a session is %s in the session that first sold it', async how => {
  const { legId, cancel, cancelUnknown, release, original } = await reopened({ soldIn: sessionId });
  if (how === 'released') await cancelUnknown();
  expect(await (how === 'released' ? release : cancel)()).toEqual({ outcome: 'cancelled' });
  const row = await original();
  expect(row.payments).toMatchObject([{ id: legId, soldInSessionIds: [sessionId], amountMinor: 0, holdCancelledMinor: 100, holdEndReason: how }]);
  expect(row.payments[0]).not.toHaveProperty('sessionId');
});
