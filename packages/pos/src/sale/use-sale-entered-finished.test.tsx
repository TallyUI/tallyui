import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type EnteredPayment } from '../order';
import { posOrderCollection } from '../pos-order';
import { deriveExpected, liveLedgerRows, paymentLedgerRows } from '../register/expected';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { finalizeOrder, uuidv7 } from '../pos-order';
import type { PaymentDriver } from '../payment-driver';
import { enteredNotCompleted, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_NOT_TAKEN, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_PAID, SALE_SAVING, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const at = '2026-12-23T10:00:00.000Z', registerId = 'register-1', sessionId = 's1';
const capabilities = { orderCreate: 12, coupons: true, taxExempt: true, cashRounding: true } as const;
const note = { paymentId: 'entry', registerId, method: 'external', amountMinor: 1000, at } as const;
type Options = Partial<Parameters<typeof useSale>[1]>;
let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: `entered${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

function renderSale(options: Options = {}, settings = pricing) {
  return renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier@store.test', capabilities,
    session: { id: sessionId, sessions: db.register_sessions }, drafts: db.pos_drafts, orders: db.pos_orders,
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); }, ...options,
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
}
const data = async (id: string) => JSON.parse((await db.pos_drafts.findOne(id).exec())?.toJSON().data ?? 'null');
function cart(price = 1000) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: price, currency: 'EUR' } });
  return builder;
}
const sentence = enteredNotCompleted('€10.00');
async function copy({ live = false, matched = false, extra = false, reader = false, reopened = true, later = false, legacy = false, entry = note as EnteredPayment } = {}) {
  const b = cart(1400);
  const legId = b.addPayment({ id: uuidv7(), method: reader ? 'external' : 'cash', amountMinor: 400, takenAt: at,
    ...(reader ? { captureMode: 'server', paymentIntentId: 'pi_1' } : {}), ...(reopened ? { reopened: true } : {}) });
  const base = b.getSnapshot();
  b.addPayment({ method: matched ? 'external' : 'cash', amountMinor: 1000, takenAt: '2026-12-23T10:01:00.000Z' });
  const stored = finalizeOrder(b.getSnapshot(), { capabilities, registerId });
  if (!later) await db.pos_orders.insert(stored);
  const own = { id: 'own', method: 'cash', amountMinor: 100, takenAt: '2026-12-23T10:02:00.000Z' };
  const draft = extra ? { ...base, payments: [...base.payments, own], paidMinor: 500, balanceDueMinor: 900 } : base;
  await writeOrderDraft(db.pos_drafts, draft, undefined, { enteredPayment: legacy ? { ...entry, registerId: undefined } : entry,
    ...(live ? { live: { sessionId, registerId, at } } : {}) });
  return { id: base.id, legId, stored, finished: b.getSnapshot() };
}

async function restoredCopy(extra = false) {
  const { id, stored } = await copy({ live: true, matched: true, extra, later: true });
  const { result } = renderSale();
  await waitFor(() => expect(result.current.restored).not.toBeNull());
  expect(result.current).toMatchObject({ order: { id }, enteredPayment: { sentence }, finishedElsewhere: null });
  return { id, result, stored: { ...stored, sessionId } };
}

describe('a sale finished by another copy', () => {
  // #3442: the finished sale takes no new payment, but this money was taken before the restart.
  it.each(['cash', 'external'] as const)('FER T15 %s entered before a restart is recorded on a finished sale, and can be given back', async method => {
    const { id } = await copy({ matched: method === 'cash', entry: { ...note, method } }); // S holds 10.00 paid the other way
    const { result } = renderSale();
    expect(await act(() => result.current.resume(id))).toBeNull();
    await waitFor(() => expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
    act(() => { expect(result.current.settleEnteredPayment(true)).toBeNull(); });
    expect(result.current).toMatchObject({ error: null, enteredPayment: null, finishedElsewhere: SALE_FINISHED_ELSEWHERE_PAID });
    expect(result.current.order.payments).toMatchObject([{ reopened: true }, { id: 'entry', method, amountMinor: 1000 }]);
    // Only the entered payment goes past the refusal: the next one does not.
    act(() => { expect(result.current.addTender({ method, amountMinor: 1 })).toBeNull(); });
    expect(result.current.order.payments).toHaveLength(2);
    act(() => { expect(result.current.voidTender('entry')).toBe(true); });
    expect(result.current.order.payments[1]).toMatchObject({ id: 'entry', status: 'voided' });
    expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN);
  });

  it('FER F6 the entered payment, and another one in the same press on the same sale object: only the first is recorded', async () => {
    const { id } = await copy({ entry: { ...note, amountMinor: 600 } }); // 4.00 stays due, so a second payment has room
    const { result } = renderSale();
    expect(await act(() => result.current.resume(id))).toBeNull();
    await waitFor(() => expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
    const kept = result.current;
    act(() => {
      expect(kept.settleEnteredPayment(true)).toBeNull();
      expect(kept.addTender({ method: 'cash', amountMinor: 100 })).toBeNull();
    });
    expect(result.current).toMatchObject({ error: SALE_FINISHED_ELSEWHERE_NOT_TAKEN, enteredPayment: null, order: { balanceDueMinor: 400 } });
    expect(result.current.order.payments).toHaveLength(2);
    expect(result.current.order.payments[1]).toMatchObject({ id: 'entry', method: 'external', amountMinor: 600 });
  });

  it('FER T16 an entered payment that was not taken is dropped', async () => {
    const { id } = await copy();
    const { result } = renderSale();
    expect(await act(() => result.current.resume(id))).toBeNull();
    await waitFor(() => expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
    act(() => { expect(result.current.settleEnteredPayment(false)).toBeNull(); });
    expect(result.current).toMatchObject({ error: null, enteredPayment: null, finishedElsewhere: SALE_FINISHED_ELSEWHERE_OPEN });
    expect(result.current.order.payments).toMatchObject([{ reopened: true }]);
    expect(result.current.order.payments).toHaveLength(1);
  });

  it.each([['H3', true], ['H4', false]] as const)('(H2) (%s) another register cannot answer the entry, taken %s', async (_, taken) => {
    const { id, result, stored } = await restoredCopy();
    const before = result.current.order;
    await act(async () => { await db.pos_orders.insert({ ...stored, registerId: 'register-2' }); });
    await act(() => result.current.complete());
    expect(result.current.order).toBe(before);
    expect(result.current.error).toBe(sentence);
    expect(result.current.enteredPayment?.sentence).toBe(sentence);
    expect((await data(id)).enteredPayment).toEqual(note);
    await waitFor(() => expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
    act(() => { expect(result.current.settleEnteredPayment(taken)).toBeNull(); });
    expect(result.current.enteredPayment).toBeNull();
    if (taken) {
      expect(result.current.order.payments).toMatchObject([{ reopened: true }, { method: 'external', amountMinor: 1000, takenAt: expect.any(String) }]);
      expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    } else {
      await act(() => result.current.complete());
      expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE);
      expect(result.current.order.id).not.toBe(id);
      expect(await data(id)).toBeNull();
    }
  });

  it.each(['note', 'order'] as const)('(H6) a missing register on the %s still allows a match', async missing => {
    const { id, finished } = await copy({ live: true, matched: true, later: true, legacy: missing === 'note' });
    const { result } = renderSale();
    await waitFor(() => expect(result.current.enteredPayment?.sentence).toBe(sentence));
    await act(async () => {
      await db.pos_orders.insert(finalizeOrder(finished, { capabilities, registerId: missing === 'note' ? 'register-2' : undefined }));
    });
    await act(() => result.current.complete());
    expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE);
    expect(await data(id)).toBeNull();
  });

  it('(H7) matches the writing register among two finished orders', async () => {
    const { id, stored, finished } = await copy({ matched: true, later: true });
    await db.pos_orders.insert(finalizeOrder(finished, { capabilities, registerId: 'register-2' }));
    await db.pos_orders.insert(stored);
    const { result } = renderSale();
    expect(await act(() => result.current.resume(id))).toBe(SALE_FINISHED_ELSEWHERE);
    expect(await data(id)).toBeNull();
  });

  it.each([['H8', true], ['H9', false]] as const)('(%s) keeps the question with another register’s order already stored, live %s', async (_, live) => {
    const { id, stored } = await copy({ live, matched: true, later: true });
    await db.pos_orders.insert({ ...stored, registerId: 'register-2' });
    const { result } = renderSale();
    if (live) await waitFor(() => expect(result.current.restored).not.toBeNull());
    else expect(await act(() => result.current.resume(id))).toBeNull();
    expect(result.current).toMatchObject({ order: { id }, error: sentence, enteredPayment: { sentence } });
    await waitFor(async () => expect((await data(id)).enteredPayment).toEqual(note));
  });

  it.each([['F1', false], ['F12', true]] as const)('(%s) Complete clears the matched copy once, double press %s', async (_, twice) => {
    const { id, result, stored } = await restoredCopy();
    await db.pos_orders.insert(stored);
    await act(async () => {
      const first = result.current.complete();
      if (twice) expect(result.current.complete()).toBe(first);
      await first;
    });
    expect(result.current).toMatchObject({ error: SALE_FINISHED_ELSEWHERE, enteredPayment: null, saving: false, order: { lineItems: [], payments: [] } });
    expect(result.current.order.id).not.toBe(id);
    expect(await data(id)).toBeNull();
    const orders = (await db.pos_orders.find().exec()).map(row => row.toJSON());
    expect(orders).toHaveLength(1);
    const ledgerRowsBySession = [...paymentLedgerRows(orders), ...liveLedgerRows(result.current.registerView().takenLegs)];
    expect(deriveExpected({ session: { id: sessionId, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession })).toEqual({ cash: 400, external: 1000 });
  });

  it('(F2) a matched entry leaves the copy and its own cash to give back', async () => {
    const { id, result, stored } = await restoredCopy(true);
    const before = result.current.order;
    await db.pos_orders.insert(stored);
    await act(() => result.current.complete());
    expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(result.current.order).toBe(before);
    expect(result.current.enteredPayment?.sentence).toBe(sentence);
    expect((await data(id)).enteredPayment).toEqual(note);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('(F4) (F5) keeps the note with no successor and when the read fails', async () => {
    const { id, result } = await restoredCopy();
    const before = result.current.order;
    await act(() => result.current.complete());
    expect(result.current.error).toBe(sentence);
    expect(result.current.enteredPayment?.sentence).toBe(sentence);
    vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
    await act(() => result.current.complete());
    expect(result.current.error).toBe('The sale could not be saved: disk gone');
    expect(result.current.order).toBe(before);
    await act(() => result.current.complete()); // a read that works puts the entry's sentence back
    expect(result.current.error).toBe(sentence);
    expect(result.current.enteredPayment?.sentence).toBe(sentence);
    expect((await data(id)).enteredPayment).toEqual(note);
    expect(await db.pos_orders.find().exec()).toEqual([]);
  });

  it.each([['F6', true], ['F7', false]] as const)('(%s) (H5) the same register holds the entry, taken %s', async (_, taken) => {
    const { id, result, stored } = await restoredCopy();
    const before = result.current.order.payments;
    await db.pos_orders.insert(stored);
    await waitFor(() => expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
    act(() => { expect(result.current.settleEnteredPayment(taken)).toBeNull(); });
    expect(result.current.enteredPayment).toBeNull();
    expect(result.current.order.payments).toEqual(before);
    expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN);
    await act(() => result.current.complete());
    expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE);
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it.each([true, false])('(E1) removes the matched entry, live %s', async live => {
    const { id } = await copy({ live, matched: true });
    const { result } = renderSale();
    if (!live) expect(await act(() => result.current.resume(id))).toBe(SALE_FINISHED_ELSEWHERE);
    await waitFor(async () => expect(await data(id)).toBeNull());
    expect(result.current.order.id).not.toBe(id);
    expect(result.current).toMatchObject({ restored: null, error: null, enteredPayment: null, demoted: [] });
  });

  it('OWC12 the entry still matches the finished sale after a confirmed change of its payment method', async () => {
    const { id, stored } = await copy({ matched: true, later: true });
    const payments = stored.payments.map(payment => payment.amountMinor !== 1000 ? payment : { ...payment, method: 'cash' as const, methodId: 'pos_cash',
      correctedFrom: [{ method: 'external' as const, methodId: 'pos_card', by: '7', at, storePaymentId: 'store-1' }] });
    expect(payments.map(({ method }) => method)).toEqual(['cash', 'cash']);
    await db.pos_orders.insert({ ...stored, payments });
    const { result } = renderSale();
    expect(await act(() => result.current.resume(id))).toBe(SALE_FINISHED_ELSEWHERE);
    await waitFor(async () => expect(await data(id)).toBeNull());
    expect(result.current).toMatchObject({ restored: null, error: null, enteredPayment: null, demoted: [] });
  });

  it.each([[true, false], [true, true], [false, false], [false, true]])('(E2) (E3) (C4) live %s, other money %s', async (live, extra) => {
    const { id } = await copy({ live, extra });
    const { result } = renderSale();
    if (live) await waitFor(() => expect(result.current.restored).not.toBeNull());
    else expect(await act(() => result.current.resume(id))).toBeNull();
    const before = result.current.order;
    expect(before.id).toBe(id);
    expect(before.payments).toHaveLength(extra ? 2 : 1);
    expect(result.current.error).toBe(extra ? `${SALE_FINISHED_ELSEWHERE_PAID} ${sentence}` : sentence);
    const finished = extra ? SALE_FINISHED_ELSEWHERE_PAID : SALE_FINISHED_ELSEWHERE_OPEN;
    await waitFor(() => expect(result.current.finishedElsewhere).toBe(finished));
    act(() => result.current.newSale());
    expect(result.current.error).toBe(finished);
    expect(result.current.closeSale()).toBe(finished);
    await act(() => result.current.complete());
    expect(result.current.error).toBe(sentence);
    expect(result.current.order).toBe(before);
    expect(result.current.enteredPayment?.sentence).toBe(sentence);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
    await waitFor(async () => expect((await data(id)).enteredPayment).toEqual(note));
  });

  it('(E3) (D9) checking a reopened hold does not clear an unmatched entry', async () => {
    const { id, legId } = await copy({ reader: true });
    const { result } = renderSale();
    expect(await act(() => result.current.resume(id))).toBeNull();
    const driver = { void: vi.fn() } as unknown as PaymentDriver;
    await act(async () => {
      const cancel = result.current.cancelReopenedHold({ legId, driver });
      expect(result.current.settleEnteredPayment(false)).toBe(SALE_SAVING);
      expect(await cancel).toEqual({ outcome: 'refused', error: sentence });
    });
    expect(driver.void).not.toHaveBeenCalled();
    expect(result.current.error).toBe(sentence);
    expect(result.current.order.id).toBe(id);
    expect(result.current.enteredPayment).not.toBeNull();
  });

  it('(E4) not taken lets Complete clear the copy', async () => {
    const { id } = await copy();
    const { result } = renderSale();
    expect(await act(() => result.current.resume(id))).toBeNull();
    act(() => { expect(result.current.settleEnteredPayment(false)).toBeNull(); });
    await act(() => result.current.complete());
    expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE);
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order.lineItems).toEqual([]);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('(E5) taken records the full amount as money to give back', async () => {
    const { id } = await copy();
    const { result } = renderSale();
    expect(await act(() => result.current.resume(id))).toBeNull();
    await waitFor(() => expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
    act(() => { expect(result.current.settleEnteredPayment(true)).toBeNull(); });
    expect(result.current.order.payments).toMatchObject([{ reopened: true }, { method: 'external', amountMinor: 1000, takenAt: expect.any(String) }]);
    expect(result.current.enteredPayment).toBeNull();
    expect(result.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(result.current.heldElsewhere).not.toContain(result.current.order.payments[1].id);
    await act(() => result.current.complete());
    expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(result.current.order.id).toBe(id);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });

  it('(E6) keeps an ordinary stored sale with an unmatched entry, and asks about it', async () => {
    const { id } = await copy({ live: true, reopened: false });
    const { result } = renderSale();
    await waitFor(() => expect(result.current.order.id).toBe(id));
    expect(await data(id)).not.toBeNull();
    expect(result.current.enteredPayment).toMatchObject({ method: 'external', amountMinor: 1000 });
    act(() => { expect(result.current.settleEnteredPayment(false)).toBeNull(); });
    await act(() => result.current.complete());
    expect(result.current.error).toBe(SALE_FINISHED_ELSEWHERE);
    expect(result.current.order.id).not.toBe(id);
    expect(await db.pos_orders.find().exec()).toHaveLength(1);
  });
});
