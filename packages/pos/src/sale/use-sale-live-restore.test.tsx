import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import type { LogEntry } from '../logging';
import { createOrderBuilder, type Payment } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { liveRecord, orderDraftSchema, parkedOrderSummaries$, sessionTakenLegs, writeOrderDraft } from '../order/order-drafts';
import type { CashRoundingPart } from '../order/types';
import { finalizeOrder, posOrderCollection, reopenRefusedOrder, type PosOrder } from '../pos-order';
import { closingByRegister } from '../register/closing';
import { countEachSaleOnce, deriveExpected, liveLedgerRows, parkedLedgerRows, paymentLedgerRows } from '../register/expected';
import { registerFactsLogger } from '../register/facts';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { readFresh } from '../rxdb';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { REGISTER_CLOSING, RESTART_LEG_UNCHECKED, RESTART_PAYMENT_UNCHECKED, RESTART_RELEASE_NOT_RECORDED, SALE_SAVING, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const session = { id: 's1', sessions: {} as RegisterSessionCollection };
const capabilities = { orderCreate: 12 };
const early = '2026-12-17T10:00:00.000Z', late = '2026-12-17T11:00:00.000Z';
const cash = { method: 'cash', status: 'captured', amountMinor: 1000 } as const;
const pendingCard = { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', amountMinor: 1000 } as const;
const capturedCard = { ...pendingCard, status: 'captured', paymentIntentId: 'pi_1' } as const;
type Options = Partial<Parameters<typeof useSale>[1]>;

describe('useSale live restore', () => {
  let db: RxDatabase;
  const entries: LogEntry[] = [];
  beforeEach(async () => {
    db = await createRxDatabase({ name: `liverestore${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
    entries.length = 0;
    registerFactsLogger.addSink({ id: 'live-restore-test', levels: ['info'], write: (entry) => entries.push(entry) });
  });
  afterEach(async () => {
    registerFactsLogger.removeSink('live-restore-test');
    cleanup();
    await db.remove();
  });
  function renderSale(initialProps: Options = {}) {
    return renderHook((overrides: Options) => useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities, session, drafts: db.pos_drafts, orders: db.pos_orders, ...overrides,
    }), { initialProps, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
  }
  async function seed(sessionId = 's1', registerId = 'register-1', at = early, legs: Omit<Payment, 'id'>[] = [cash],
    options: { parkedBy?: string; price?: number; parts?: CashRoundingPart[] } = {}) {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: options.price ?? 1000, currency: 'EUR' } });
    const order = { ...builder.getSnapshot(), payments: legs.map((leg, index) => ({ ...leg, sessionId, id: `leg-${index}`, takenAt: at })),
      ...(options.parts ? { cashRoundings: options.parts.map(({ paymentId, minor }) => ({ paymentId, minor })) } : {}) };
    await writeOrderDraft(db.pos_drafts, order, options.parts, options.parkedBy ? { parkedBy: options.parkedBy } : { live: { sessionId, registerId, at } });
    return order;
  }
  const data = async (id: string) => (await db.pos_drafts.findOne(id).exec())?.toJSON().data;
  const summaries = () => firstValueFrom(parkedOrderSummaries$(db.pos_drafts));
  const expectFact = (orderId: string, outcome: string) => {
    expect(entries.map(entry => entry.data?.context).filter(context => (context as { type: string }).type === 'register.sale-restored'))
      .toEqual([{ type: 'register.sale-restored', sessionId: 's1', registerId: 'register-1', orderId, outcome }]);
  };
  async function expectDemoted(id: string, sessionId: string) {
    const unfinished = { sessionId, at: expect.any(String) };
    await waitFor(async () => {
      const saved = JSON.parse(await data(id));
      expect(saved).not.toHaveProperty('live');
      expect(saved.unfinished).toEqual(unfinished);
    });
    expect(await summaries()).toMatchObject([{ id, unfinished }]);
  }

  it('S1: resumes cash in the cart, writes it live again and records one restoration', async () => {
    const order = await seed();
    const { result } = renderSale();
    await waitFor(() => expect(result.current.restored).toEqual({ at: expect.any(String) }));
    expect(result.current.stage.kind).toBe('cart');
    expect(result.current.order).toMatchObject({ id: order.id, payments: order.payments });
    await waitFor(async () => {
      const live = liveRecord(await data(order.id));
      expect(live).toMatchObject({ sessionId: 's1', registerId: 'register-1', at: expect.any(String) });
      expect(live?.at).not.toBe(early);
    });
    expect(await summaries()).toEqual([]);
    expectFact(order.id, 'restored');
  });

  it('S2: deletes the live draft of a stored order instead of restoring it', async () => {
    const order = await seed();
    const stored = finalizeOrder({ ...order, paidMinor: 1000, balanceDueMinor: 0 }, { capabilities });
    await db.pos_orders.insert({ ...stored, id: order.id });
    const { result } = renderSale();
    await waitFor(async () => expect(await data(order.id)).toBeUndefined());
    expect(result.current.order.id).not.toBe(order.id);
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect(result.current.restored).toBeNull();
    expectFact(order.id, 'stored');
  });

  it.each([
    ['S3: other session', 's0', 'register-1', cash],
    ['S4: other register', 's1', 'register-2', cash],
    ['S5/L4: partial server capture', 's1', 'register-1', { ...capturedCard, amountMinor: 600, partial: { chargedMinor: 600, status: 'captured', providerRefs: {} } }],
  ] as const)('%s becomes an unfinished parked sale', async (_label, sessionId, registerId, leg) => {
    const order = await seed(sessionId, registerId, early, [leg]);
    const { result } = renderSale();
    await expectDemoted(order.id, sessionId);
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect(result.current.restored).toBeNull();
    expectFact(order.id, 'unfinished');
    const payments: Payment[] = JSON.parse(await data(order.id)).payments;
    expect(payments).toEqual(order.payments);
    expect(sessionTakenLegs(payments).reduce((sum, payment) => sum + payment.amountMinor, 0)).toBe(leg.amountMinor);
  });

  it('L1: restores the captured card to the register count but refuses completion', async () => {
    const order = await seed('s1', 'register-1', early, [capturedCard]);
    const { result } = renderSale({ onSaleCompleted: async stored => { await db.pos_orders.insert(stored); } });
    await waitFor(() => expect(result.current.restored).not.toBeNull());
    expect(result.current.stage.kind).toBe('cart');
    expect(result.current.order).toMatchObject({ id: order.id, lineItems: [{ name: 'Item' }], payments: order.payments, totalMinor: 1000 });
    expectFact(order.id, 'restored');
    expect(result.current.restartLegs).toEqual({ recheck: ['leg-0'], unknown: [] });
    expect(result.current.registerView().takenLegs).toEqual(order.payments);
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBe(RESTART_PAYMENT_UNCHECKED);
    expect(await db.pos_orders.find().exec()).toEqual([]);
  });

  it('L2/L8: blocks a local void for the unknown card and autosaves its restart id', async () => {
    const order = await seed('s1', 'register-1', early, [pendingCard]);
    const { result } = renderSale();
    await waitFor(() => expect(result.current.restored).not.toBeNull());
    const restart = { recheck: [], unknown: ['leg-0'] };
    expect(result.current.restartLegs).toEqual(restart);
    expect(result.current.registerView().takenLegs).toEqual([]);
    expect(result.current.voidRefusal('leg-0')).toBe('restart_unchecked');
    act(() => { expect(result.current.voidTender('leg-0')).toBe(false); });
    expect(result.current.error).toBe(RESTART_LEG_UNCHECKED);
    expect(result.current.order.payments).toMatchObject([{ id: 'leg-0', status: 'pending' }]);
    await waitFor(async () => expect(JSON.parse(await data(order.id))).toMatchObject({ live: { sessionId: 's1' }, restart }));
  });

  it('L3: restores a pending card with an intent without a restart refusal', async () => {
    await seed('s1', 'register-1', early, [{ ...pendingCard, paymentIntentId: 'pi_1' }]);
    const { result } = renderSale();
    await waitFor(() => expect(result.current.restored).not.toBeNull());
    expect(result.current.restartLegs).toEqual({ recheck: [], unknown: [] });
    expect(result.current.voidRefusal('leg-0')).toBeUndefined();
  });

  it.each([
    ['L5', pendingCard, { recheck: [], unknown: ['leg-0'] }],
    ['L6', capturedCard, { recheck: ['leg-0'], unknown: [] }],
  ] as const)('%s: park and resume in another session retains the restart refusal', async (_label, leg, restart) => {
    const { id } = await seed('s1', 'register-1', early, [leg]);
    const { result, rerender } = renderSale();
    await waitFor(() => expect(result.current.restored).not.toBeNull());
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    const parked = JSON.parse(await data(id));
    expect(parked.restart).toEqual(restart);
    expect(parked).not.toHaveProperty('live');
    expect(result.current.restartLegs).toEqual({ recheck: [], unknown: [] });
    rerender({ session: { ...session, id: 's2' } });
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.restartLegs).toEqual(restart);
    if (leg.status === 'pending') {
      act(() => { expect(result.current.voidTender('leg-0')).toBe(false); });
      expect(result.current.error).toBe(RESTART_LEG_UNCHECKED);
    } else {
      await act(async () => { await result.current.complete(); });
      expect(result.current.error).toBe(RESTART_PAYMENT_UNCHECKED);
    }
  });

  describe('releaseUncheckedLeg', () => {
    const released: LogEntry[] = [], type = 'register.restart-leg-released';
    const facts = () => released.map(entry => entry.data?.context).filter(context => (context as { type?: string })?.type === type);
    const total = (legs: Payment[]) => legs.reduce((sum, leg) => sum + leg.amountMinor, 0);
    async function restoreTwoLegSale() {
      const { id } = await seed('s1', 'register-1', early, [pendingCard, { ...cash, amountMinor: 500 }], { price: 1500 });
      const { result, rerender } = renderSale();
      await waitFor(() => expect(result.current.restored).not.toBeNull());
      return { id, result, rerender };
    }
    beforeEach(() => {
      released.length = 0;
      registerFactsLogger.addSink({ id: 'release-test', levels: ['warn'], write: (entry) => released.push(entry) });
    });
    afterEach(() => {
      registerFactsLogger.removeSink('release-test');
      registerFactsLogger.removeSink('release-throws');
    });

    it('R1: records the release and autosaves the void without changing the 500 taken', async () => {
      const { id, result } = await restoreTwoLegSale();
      expect(total(result.current.registerView().takenLegs)).toBe(500);
      act(() => { expect(result.current.releaseUncheckedLeg('leg-0', { noChargeFound: true })).toBe(true); });
      expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'voided' });
      expect(result.current.restartLegs).toEqual({ recheck: [], unknown: [] });
      expect(total(result.current.registerView().takenLegs)).toBe(500);
      expect(result.current.error).toBeNull();
      expect(facts()).toEqual([{ type, sessionId: 's1', registerId: 'register-1', orderId: id, legId: 'leg-0', amountMinor: 1000, currency: 'EUR', legSessionId: 's1' }]);
      expect(released.filter(entry => (entry.data?.context as { type?: string })?.type === type)
        .map(entry => entry.data?.terminal)).toEqual([{ operationId: 'leg0' }]);
      await waitFor(async () => {
        const { payments } = JSON.parse(await data(id));
        expect(payments[0]).toMatchObject({ id: 'leg-0', status: 'voided' });
        expect(total(sessionTakenLegs(payments))).toBe(500);
      });
    });

    it('R2: a second release does not write another fact', async () => {
      const { result } = await restoreTwoLegSale();
      act(() => { expect(result.current.releaseUncheckedLeg('leg-0', { noChargeFound: true })).toBe(true); });
      act(() => { expect(result.current.releaseUncheckedLeg('leg-0', { noChargeFound: true })).toBe(false); });
      expect(facts()).toHaveLength(1);
      expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'voided' });
      expect(total(result.current.registerView().takenLegs)).toBe(500);
      expect(result.current.error).toBeNull();
    });

    it('R3: a throwing fact sink leaves the unchecked leg pending', async () => {
      const { result } = await restoreTwoLegSale();
      registerFactsLogger.addSink({ id: 'release-throws', levels: ['warn'], write: () => { throw new Error('sink down'); } });
      act(() => { expect(result.current.releaseUncheckedLeg('leg-0', { noChargeFound: true })).toBe(false); });
      expect(result.current.error).toBe(RESTART_RELEASE_NOT_RECORDED);
      expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'pending' });
      expect(result.current.restartLegs.unknown).toEqual(['leg-0']);
      expect(total(result.current.registerView().takenLegs)).toBe(500);
    });

    it('R4: missing or false confirmation leaves the leg pending without a fact', async () => {
      const { result } = await restoreTwoLegSale();
      for (const confirm of [{ noChargeFound: false }, {}]) {
        act(() => { expect(result.current.releaseUncheckedLeg('leg-0', confirm as never)).toBe(false); });
        expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'pending' });
        expect(facts()).toEqual([]);
        expect(result.current.error).toBeNull();
      }
    });

    it('R5: a live pending card still offers local void, not release', () => {
      const { result } = renderSale();
      act(() => { result.current.addCustomLine({ name: 'Item', priceMinor: 1000, taxStatus: 'none' }); });
      act(() => { expect(result.current.addTender(pendingCard)).toEqual(expect.any(String)); });
      const { id } = result.current.order.payments[0];
      act(() => { expect(result.current.releaseUncheckedLeg(id, { noChargeFound: true })).toBe(false); });
      expect(result.current.order.payments[0]).toMatchObject(pendingCard);
      expect(result.current.order.payments[0].paymentIntentId).toBeUndefined();
      expect(result.current.voidRefusal(id)).toBeUndefined();
      expect(facts()).toEqual([]);
    });

    it('R6: a restored pending card with an intent cannot be released', async () => {
      await seed('s1', 'register-1', early, [{ ...pendingCard, paymentIntentId: 'pi_1' }]);
      const { result } = renderSale();
      await waitFor(() => expect(result.current.restored).not.toBeNull());
      act(() => { expect(result.current.releaseUncheckedLeg('leg-0', { noChargeFound: true })).toBe(false); });
      expect(facts()).toEqual([]);
      expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'pending', paymentIntentId: 'pi_1' });
    });

    it('R7: a closing register refuses release without a fact', async () => {
      const { result } = await restoreTwoLegSale();
      closingByRegister.set('register-1', Promise.resolve() as never);
      try {
        act(() => { expect(result.current.releaseUncheckedLeg('leg-0', { noChargeFound: true })).toBe(false); });
        expect(result.current.error).toBe(REGISTER_CLOSING);
        expect(facts()).toEqual([]);
        expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'pending' });
      } finally { closingByRegister.delete('register-1'); }
    });

    it('R8: release after park and resume distinguishes the open session from the leg session', async () => {
      const { id, result, rerender } = await restoreTwoLegSale();
      await act(async () => { expect(await result.current.park()).toBeNull(); });
      rerender({ session: { ...session, id: 's2' } });
      await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
      expect(total(result.current.registerView().takenLegs)).toBe(500);
      act(() => { expect(result.current.releaseUncheckedLeg('leg-0', { noChargeFound: true })).toBe(true); });
      expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'voided' });
      expect(total(result.current.registerView().takenLegs)).toBe(500);
      expect(facts()).toMatchObject([{ sessionId: 's2', legSessionId: 's1', amountMinor: 1000 }]);
    });

    it('R9: release during a pending park reports SALE_SAVING without recording a fact', async () => {
      const { result } = await restoreTwoLegSale();
      let parking!: Promise<string | null>;
      act(() => {
        parking = result.current.park();
        expect(result.current.releaseUncheckedLeg('leg-0', { noChargeFound: true })).toBe(false);
      });
      expect(result.current.error).toBe(SALE_SAVING);
      await act(async () => { await parking; });
      expect(facts()).toEqual([]);
    });
  });

  it('L7: an ordinary park keeps the local void for a pending card without an intent', async () => {
    const { id } = await seed('s1', 'register-1', early, [pendingCard], { parkedBy: 'cashier@store.test' });
    const { result } = renderSale();
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.restartLegs).toEqual({ recheck: [], unknown: [] });
    expect(result.current.voidRefusal('leg-0')).toBeUndefined();
  });

  it('L7b: resuming an ordinary park keeps the captured card without a restart check', async () => {
    const { id } = await seed('s1', 'register-1', early, [capturedCard], { parkedBy: 'cashier@store.test' });
    const { result } = renderSale();
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expect(result.current.restartLegs).toEqual({ recheck: [], unknown: [] });
    expect(result.current.order.payments).toMatchObject([{ id: 'leg-0', status: 'captured', amountMinor: 1000 }]);
  });

  it('L9: parking the restored card and cash preserves the rounding dependency', async () => {
    const parts: CashRoundingPart[] = [{ paymentId: 'leg-1', minor: 2, kind: 'settle', dependsOn: ['leg-0'], rule: { incrementMinor: 5, mode: 'nearest' } }];
    const { id } = await seed('s1', 'register-1', early, [capturedCard, { ...cash, amountMinor: 235 }], { price: 1233, parts });
    const { result } = renderSale();
    await waitFor(() => expect(result.current.restored).not.toBeNull());
    expect(result.current.restartLegs).toEqual({ recheck: ['leg-0'], unknown: [] });
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    expect(JSON.parse(await data(id)).cashRoundingParts).toEqual(parts);
  });

  it.each([['S6: autosave disabled', { autosave: false }], ['S7: orders absent', { orders: undefined }]] as const)(
    '%s leaves the live draft untouched', async (_label, overrides) => {
      const order = await seed();
      const before = await data(order.id);
      const { result } = renderSale(overrides);
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      expect(await data(order.id)).toBe(before);
      expect(liveRecord(before)).toBeDefined();
      expect(result.current.order).toMatchObject({ lineItems: [], payments: [] });
      expect(result.current.restored).toBeNull();
    });

  it('S8: restores the newest till draft and demotes the older one', async () => {
    const older = await seed();
    const newer = await seed('s1', 'register-1', late);
    const { result } = renderSale();
    await expectDemoted(older.id, 's1');
    await waitFor(() => expect(result.current.order.id).toBe(newer.id));
    expect(result.current.restored).not.toBeNull();
  });

  it('S9: preserves pending manual and voided cash legs', async () => {
    const order = await seed('s1', 'register-1', early, [
      { ...cash, method: 'external', status: 'pending', captureMode: 'manual' }, { ...cash, status: 'voided' },
    ]);
    const { result } = renderSale();
    await waitFor(() => expect(result.current.order.id).toBe(order.id));
    expect(result.current.order.payments).toMatchObject(order.payments);
  });

  it('S10: demotes instead of resuming over an existing cart line', async () => {
    const order = await seed();
    const { result, rerender } = renderSale({ session: undefined });
    act(() => { result.current.addCustomLine({ name: 'Already here', priceMinor: 200, taxStatus: 'none' }); });
    const cart = result.current.order;
    expect(cart.lineItems).toMatchObject([{ name: 'Already here' }]);
    rerender({ session });
    const resume = vi.spyOn(result.current, 'resume');
    await expectDemoted(order.id, 's1');
    expect(resume).not.toHaveBeenCalled();
    expect(result.current.order).toEqual(cart);
    expect(result.current.restored).toBeNull();
  });

  it.each(['dismiss', 'new sale'] as const)('S11: %s clears the restored marker', async (action) => {
    const order = await seed('s1', 'register-1', early, [action === 'dismiss' ? cash : { ...cash, status: 'voided' }]);
    const { result } = renderSale();
    await waitFor(() => expect(result.current.restored).not.toBeNull());
    act(() => {
      if (action === 'dismiss') result.current.dismissRestored();
      else expect(result.current.newSale()).toBeUndefined();
    });
    expect(result.current.order.id === order.id).toBe(action === 'dismiss');
    expect(result.current.restored).toBeNull();
  });

  it('S12: leaves a mounted sale and its live cash draft untouched', async () => {
    const first = renderSale().result;
    act(() => { first.current.addCustomLine({ name: 'Item', priceMinor: 1000, taxStatus: 'none' }); });
    act(() => { first.current.startTender('cash'); });
    act(() => { expect(first.current.addTender({ method: 'cash', amountMinor: 500 })).toEqual(expect.any(String)); });
    const { id, payments } = first.current.order;
    await waitFor(async () => expect(liveRecord(await data(id))).toBeDefined());

    const second = renderSale().result;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(second.current.restored).toBeNull();
    expect(second.current.order.id).not.toBe(id);
    expect(first.current.order.id).toBe(id);
    expect(first.current.order.payments).toEqual(payments);
    const saved = await data(id);
    expect(liveRecord(saved)).toBeDefined();
    expect(JSON.parse(saved)).not.toHaveProperty('unfinished');
    expect(entries.map(entry => entry.data?.context)).not.toContainEqual(expect.objectContaining({ type: 'register.sale-restored' }));
  });

  it('S13: restores a live draft again after its holder unmounts', async () => {
    const { id } = await seed();
    const first = renderSale();
    await waitFor(() => expect(first.result.current.restored).not.toBeNull());
    await waitFor(async () => {
      const live = liveRecord(await data(id));
      expect(live).toBeDefined();
      expect(live?.at).not.toBe(early);
    });
    expectFact(id, 'restored');
    first.unmount();

    const second = renderSale().result;
    await waitFor(() => expect(second.current.restored).not.toBeNull());
    expect(second.current.order.id).toBe(id);
    const fact = { type: 'register.sale-restored', sessionId: 's1', registerId: 'register-1', orderId: id, outcome: 'restored' };
    expect(entries.map(entry => entry.data?.context).filter(context => (context as { type: string }).type === fact.type)).toEqual([fact, fact]);
  });

  it("S14: a reopened sale's new cash leg survives a restart: 10 stored, 5 new, 15 counted", async () => {
    const { register_sessions: sessions } = await db.addCollections({ register_sessions: registerSessionCreator() });
    const registerId = 'register-1', sessionId = session.id;
    await sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: early, counted_float_minor: 0 });
    const options = { session: { id: sessionId, sessions } };
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    const lineId = builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1500, currency: 'EUR' } });
    builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([['save', { couponId: 'save', lines: [{ lineId, amountMinor: 500 }] }]]) });
    builder.addPayment({ ...cash, sessionId });
    const refused: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId,
      syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'Coupon refused' } };
    expect(refused).toMatchObject({ totalMinor: 1000, payments: [{ method: 'cash', amountMinor: 1000 }] });
    await db.pos_orders.insert(refused);
    const id = await reopenRefusedOrder(refused.id, { orders: db.pos_orders, drafts: db.pos_drafts, sessions, capabilities, taxContext }, { withoutCoupons: true });
    const first = renderSale(options);
    await act(async () => { expect(await first.result.current.resume(id)).toBeNull(); });
    expect(first.result.current.order).toMatchObject({ id: refused.id, balanceDueMinor: 500 });
    expect(refused.saleId).not.toBe(id);
    act(() => { first.result.current.startTender('cash'); });
    act(() => { expect(first.result.current.addTender({ method: 'cash', amountMinor: 500 })).toEqual(expect.any(String)); });
    const newCash = { method: 'cash', amountMinor: 500, sessionId };
    await waitFor(async () => {
      const saved = await data(id);
      expect(liveRecord(saved)).toMatchObject({ sessionId, registerId });
      expect(JSON.parse(saved).payments.filter((leg: Payment) => !leg.reopened)).toMatchObject([newCash]);
    });
    first.unmount();

    const second = renderSale(options).result;
    await waitFor(async () => {
      if (second.current.order.id === id && second.current.restored) {
        expect(second.current.order.payments.filter(leg => !leg.reopened)).toMatchObject([newCash]);
      } else {
        expect(await summaries()).toContainEqual(expect.objectContaining({ id, unfinished: expect.objectContaining({ sessionId }) }));
      }
    });
    expect(entries.map(entry => entry.data?.context)).not.toContainEqual(expect.objectContaining({ type: 'register.sale-restored', orderId: id, outcome: 'stored' }));
    expect((await data(id)) !== undefined || second.current.order.id === id).toBe(true);

    const orders = await readFresh<PosOrder>(db.pos_orders, { selector: { sessionId } });
    const drafts = await readFresh<{ id: string; data: string }>(db.pos_drafts, { selector: {} });
    const view = second.current.registerView();
    const counted = countEachSaleOnce({ sessionId, orders, drafts, currency: 'EUR', liveSaleId: view.saleId, liveLegs: view.takenLegs, liveRoundings: view.cashRoundings });
    const stored = paymentLedgerRows(orders), extra = [...parkedLedgerRows(counted.drafts), ...liveLedgerRows(counted.liveLegs)];
    const expected = deriveExpected({ session: { id: sessionId, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession: [...stored, ...extra] });
    expect({ stored: stored.map(row => row.amountMinor), extra: extra.map(row => row.amountMinor), cash: expected.cash })
      .toEqual({ stored: [1000], extra: [500], cash: 1500 });
  });
});
