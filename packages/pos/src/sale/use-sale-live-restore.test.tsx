import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createRxDatabase, type RxDatabase, type RxDocument } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { firstValueFrom } from 'rxjs';
import { paymentMethodOf } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { createOrderBuilder, type Payment } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { demoteLiveDraft, liveRecord, orderDraftSchema, parkedOrderSummaries$, sessionTakenLegs, stampDiscarded, writeOrderDraft, type EnteredPayment } from '../order/order-drafts';
import type { CashRoundingPart } from '../order/types';
import { PARKED_SALE_GONE } from '../order/parked-cash';
import { useParkedSales } from '../order/use-parked-sales';
import { PAYMENT_STATE_UNKNOWN, PaymentStateUnknownError, type CollectResult, type PaymentDriver } from '../payment-driver';
import { finalizeOrder, posOrderCollection, reopenRefusedOrder, type PosOrder } from '../pos-order';
import { closingByRegister } from '../register/closing';
import { countEachSaleOnce, deriveExpected, liveLedgerRows, parkedLedgerRows, paymentLedgerRows } from '../register/expected';
import { registerFactsLogger } from '../register/facts';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { readFresh } from '../rxdb';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { tillCanVoidLeg } from '../tender/payment-legs';
import { markLeft, paymentMadeFrom, unmarkLeft } from './mounted-sales';
import { PARKED_SALE_UNCHECKED, REGISTER_CLOSING, RESTART_LEG_UNCHECKED, RESTART_PAYMENT_UNCHECKED, RESTART_RELEASE_NOT_RECORDED, RESTART_REVERSAL_NOT_RECORDED, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_PAID, SALE_FINISHED_ELSEWHERE_STORE_ORDER, SALE_SAVING, useSale } from './use-sale';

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
  async function seed(sessionId = 's1', registerId = 'register-1', at = early, legs: (Omit<Payment, 'id'> & { id?: string })[] = [cash],
    options: { parkedBy?: string; price?: number; parts?: CashRoundingPart[] } = {}) {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: options.price ?? 1000, currency: 'EUR' } });
    const order = { ...builder.getSnapshot(), payments: legs.map((leg, index) => ({ id: `leg-${index}`, sessionId, takenAt: at, ...leg })),
      ...(options.parts ? { totalMinor: options.parts.reduce((sum, { minor }) => sum + minor, builder.getSnapshot().totalMinor),
        cashRoundings: options.parts.map(({ paymentId, minor }) => ({ paymentId, minor })) } : {}) };
    await writeOrderDraft(db.pos_drafts, order, options.parts, options.parkedBy ? { parkedBy: options.parkedBy } : { live: { sessionId, registerId, at } });
    return order;
  }
  const data = async (id: string) => (await db.pos_drafts.findOne(id).exec())?.toJSON().data;
  const summaries = () => firstValueFrom(parkedOrderSummaries$(db.pos_drafts));
  /** What happens to the stored drafts from now on: a removal, or a write with its live copy's session and register. */
  function writes(): string[] {
    const seen: string[] = [];
    const watch = db.pos_drafts.$.subscribe(({ operation, documentData }) => {
      const copy = liveRecord(documentData.data);
      seen.push(operation === 'DELETE' ? operation : `${operation} ${copy?.sessionId} ${copy?.registerId}`);
    });
    onTestFinished(() => watch.unsubscribe());
    return seen;
  }

  function wrapRead(wait?: Promise<void>, onDoc?: (doc: RxDocument) => void) {
    const findOne = db.pos_drafts.findOne.bind(db.pos_drafts);
    vi.spyOn(db.pos_drafts, 'findOne').mockImplementationOnce(((id: string) => {
      const query = findOne(id);
      const exec = query.exec;
      query.exec = (async () => {
        query.exec = exec;
        if (wait) await wait;
        const doc = await query.exec();
        if (doc) onDoc?.(doc);
        return doc;
      }) as typeof query.exec;
      return query;
    }) as typeof findOne);
  }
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
    expect(result.current.demoted).toEqual([]);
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
    expect(result.current.demoted).toEqual([]);
  });

  it.each([
    ['S3: other session', 's0', 'register-1', cash, 'other-session'],
    ['S4: other register', 's1', 'register-2', cash, 'other-register'],
    ['S5/L4: partial server capture', 's1', 'register-1', { ...capturedCard, amountMinor: 600, partial: { chargedMinor: 600, status: 'captured', providerRefs: {} } }, 'card-payment'],
  ] as const)('%s becomes an unfinished parked sale', async (_label, sessionId, registerId, leg, reason) => {
    const order = await seed(sessionId, registerId, early, [leg]);
    const { result } = renderSale();
    await expectDemoted(order.id, sessionId);
    await waitFor(() => expect(result.current.demoted).toEqual([{ id: order.id, reason }]));
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect(result.current.restored).toBeNull();
    expectFact(order.id, 'unfinished');
    const payments: Payment[] = JSON.parse(await data(order.id)).payments;
    expect(payments).toEqual(order.payments);
    expect(sessionTakenLegs(payments).reduce((sum, payment) => sum + payment.amountMinor, 0)).toBe(leg.amountMinor);
  });

  it('D1: with no session the scan waits, and the notice entries appear once a session opens', async () => {
    const order = await seed('s0');
    const { result, rerender } = renderSale({ session: undefined });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(result.current.demoted).toEqual([]);
    expect(liveRecord(await data(order.id))).toMatchObject({ sessionId: 's0' });
    rerender({ session });
    await expectDemoted(order.id, 's0');
    await waitFor(() => expect(result.current.demoted).toEqual([{ id: order.id, reason: 'other-session' }]));
  });

  it('D2: dismissDemoted() clears the entries and a new sale does not', async () => {
    const order = await seed('s0');
    const { result } = renderSale();
    const expected = [{ id: order.id, reason: 'other-session' }];
    await waitFor(() => expect(result.current.demoted).toEqual(expected));
    act(() => result.current.newSale());
    expect(result.current.demoted).toEqual(expected);
    act(() => result.current.dismissDemoted());
    expect(result.current.demoted).toEqual([]);
  });

  it("D3: a later session's scan adds to the entries", async () => {
    const first = await seed('s0');
    const { result, rerender } = renderSale({ session });
    await waitFor(() => expect(result.current.demoted).toEqual([{ id: first.id, reason: 'other-session' }]));
    const second = await seed('s0', 'register-1', late);
    rerender({ session: { ...session, id: 's2' } });
    await waitFor(() => expect(result.current.demoted).toEqual([
      { id: first.id, reason: 'other-session' }, { id: second.id, reason: 'other-session' },
    ]));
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

  const total = (legs: Payment[]) => legs.reduce((sum, leg) => sum + leg.amountMinor, 0);

  describe('re-read of a restored captured leg', () => {
    const method = { ...paymentMethodOf('external'), capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
    const press = { legId: 'leg-0', method, transport: 'network' } as const;
    const settleInput = { legId: 'leg-0', providerRefs: { paymentIntentId: 'pi_1' }, amountMinor: 1000, currency: 'EUR', transport: 'network' };
    const base = { legId: 'leg-0', amountMinor: 1000, outcome: 'held', collect: null, failureReason: null, chargedMinor: null };
    const warn: LogEntry[] = [];
    const driver = {
      provider: 'stripe_terminal', capabilities: { discovery: 'harness', cancel: 'app', refund: false },
      availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} },
      collect: vi.fn<PaymentDriver['collect']>(), settle: vi.fn<NonNullable<PaymentDriver['settle']>>(),
    } satisfies PaymentDriver;
    beforeEach(() => {
      driver.collect.mockReset(); driver.settle.mockReset(); warn.length = 0;
      registerFactsLogger.addSink({ id: 'recheck-test', levels: ['warn'], write: entry => warn.push(entry) });
    });
    afterEach(() => {
      registerFactsLogger.removeSink('recheck-test');
      expect(driver.collect).not.toHaveBeenCalled();
    });
    const answer = (outcome: CollectResult['outcome'], amountMinor: number | null = null): CollectResult =>
      ({ outcome, amountMinor, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
    async function restoredSale() {
      const { id } = await seed('s1', 'register-1', early, [capturedCard, { ...cash, amountMinor: 500 }], { price: 1500 });
      const { result, rerender } = renderSale();
      await waitFor(() => expect(result.current.restored).not.toBeNull());
      await waitFor(async () => expect(JSON.parse(await data(id)).restart.recheck).toEqual(['leg-0']));
      function expectLeg(status: 'captured' | 'voided', taken: number, recheck: string[]) {
        expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status, amountMinor: 1000 });
        expect(total(result.current.registerView().takenLegs)).toBe(taken);
        expect(result.current.restartLegs.recheck).toEqual(recheck);
      }
      expectLeg('captured', 1500, ['leg-0']);
      return { id, result, rerender, expectLeg, check: (reader: PaymentDriver = driver) => act(() => result.current.settleTerminalLeg({ ...press, driver: reader })) };
    }

    it.each([['K1', 'captured', 1000], ['K2', 'authorized', null]] as const)('%s: %s confirms the recorded amount', async (_label, outcome, amount) => {
      const { id, result, expectLeg, check } = await restoredSale();
      const collect = answer(outcome, amount);
      driver.settle.mockResolvedValue(collect);
      expect(await check()).toEqual({ ...base, collect, outcome: 'captured' });
      expect(driver.settle.mock.calls).toEqual([[settleInput]]);
      expectLeg('captured', 1500, []);
      expect(warn).toEqual([]);
      await waitFor(async () => {
        const saved = JSON.parse(await data(id));
        expect(saved).not.toHaveProperty('restart');
        expect(saved.payments[0]).toMatchObject({ id: 'leg-0', status: 'captured', amountMinor: 1000 });
      });
      await act(() => result.current.complete());
      expect(result.current.error).not.toBe(RESTART_PAYMENT_UNCHECKED);
    });

    it.each([
      ['K3', new PaymentStateUnknownError('pi_1'), PAYMENT_STATE_UNKNOWN], ['K4', new Error('offline'), 'offline'], ['K5', null, 'settle_unsupported'],
    ] as const)('%s: %s leaves completion blocked', async (_label, error, failureReason) => {
      const { id, result, expectLeg, check } = await restoredSale();
      if (error) driver.settle.mockRejectedValue(error);
      expect(await check(error ? driver : { ...driver, settle: undefined })).toEqual({ ...base, failureReason });
      expect(driver.settle).toHaveBeenCalledTimes(error ? 1 : 0);
      expectLeg('captured', 1500, ['leg-0']);
      await act(() => result.current.complete());
      expect(result.current.error).toBe(RESTART_PAYMENT_UNCHECKED);
      await waitFor(async () => expect(JSON.parse(await data(id)).restart.recheck).toEqual(['leg-0']));
      expect(warn).toEqual([]);
    });

    it.each([['K6', 'declined'], ['K7', 'cancelled']] as const)('%s: %s leaves only the cash counted', async (_label, outcome) => {
      const { id, expectLeg, check } = await restoredSale();
      const collect = answer(outcome);
      driver.settle.mockResolvedValue(collect);
      expect(await check()).toEqual({ ...base, collect, outcome: 'voided' });
      expect(driver.settle.mock.calls).toEqual([[settleInput]]);
      expectLeg('voided', 500, []);
      expect(warn).toEqual([]);
      await waitFor(async () => {
        const { payments } = JSON.parse(await data(id));
        expect(payments[0]).toMatchObject({ id: 'leg-0', status: 'voided' });
        expect(total(sessionTakenLegs(payments))).toBe(500);
      });
    });

    it.each([['K8', false], ['K9', true]] as const)('%s: a closed-session reversal needs its fact (sink throws: %s)', async (_label, throws) => {
      const { id, result, rerender, expectLeg, check } = await restoredSale();
      await act(async () => { expect(await result.current.park()).toBeNull(); });
      rerender({ session: { ...session, id: 's2' } });
      await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
      expectLeg('captured', 1500, ['leg-0']);
      if (throws) registerFactsLogger.addSink({ id: 'recheck-test', levels: ['warn'], write: () => { throw new Error('sink down'); } });
      const collect = answer('declined');
      driver.settle.mockResolvedValue(collect);
      const reply = await check();
      expect(driver.settle.mock.calls).toEqual([[settleInput]]);
      if (throws) {
        expect(reply).toEqual({ ...base, collect, outcome: 'unrecorded', failureReason: 'fact_unrecorded' });
        expect(result.current.error).toBe(RESTART_REVERSAL_NOT_RECORDED);
        expectLeg('captured', 1500, ['leg-0']);
        expect(warn).toEqual([]);
      } else {
        expect(reply).toEqual({ ...base, collect, outcome: 'voided' });
        expectLeg('voided', 500, []);
        expect(warn.map(entry => entry.data?.context)).toEqual([{ type: 'register.restart-leg-reversed-after-close', sessionId: 's2', registerId: 'register-1',
          orderId: id, legId: 'leg-0', amountMinor: 1000, currency: 'EUR', legSessionId: 's1' }]);
        expect(warn[0].data?.terminal).toEqual({ operationId: 'leg0' });
      }
    });

    it('K10: an answer after park cannot void the parked card', async () => {
      const { id, result } = await restoredSale();
      let resolve!: (value: CollectResult) => void;
      driver.settle.mockReturnValue(new Promise(done => { resolve = done; }));
      const pending = result.current.settleTerminalLeg({ ...press, driver });
      expect(driver.settle.mock.calls).toEqual([[settleInput]]);
      await act(async () => { expect(await result.current.park()).toBeNull(); });
      resolve(answer('declined'));
      expect(await act(() => pending)).toEqual({ ...base, outcome: 'refused', failureReason: 'not_held' });
      const saved = JSON.parse(await data(id));
      expect(saved).not.toHaveProperty('live');
      expect(saved.payments[0]).toMatchObject({ id: 'leg-0', status: 'captured', amountMinor: 1000 });
      expect(warn).toEqual([]);
    });

    it('K11: register closing prevents the reversal', async () => {
      const { result, expectLeg, check } = await restoredSale();
      const collect = answer('declined');
      driver.settle.mockResolvedValue(collect);
      closingByRegister.set('register-1', new Map([[db, Promise.resolve() as never]]));
      try {
        expect(await check()).toEqual({ ...base, collect, failureReason: 'register_closing' });
        expect(result.current.error).toBe(REGISTER_CLOSING);
        expectLeg('captured', 1500, ['leg-0']);
        expect(warn).toEqual([]);
      } finally { closingByRegister.delete('register-1'); }
    });

    it('K12: an ordinary parked capture is refused without calling settle', async () => {
      const { id } = await seed('s1', 'register-1', early, [capturedCard], { parkedBy: 'cashier@store.test' });
      const { result } = renderSale();
      await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
      expect(result.current.restartLegs.recheck).toEqual([]);
      expect(await act(() => result.current.settleTerminalLeg({ ...press, driver }))).toMatchObject({ outcome: 'refused', failureReason: 'not_held' });
      expect(driver.settle).not.toHaveBeenCalled();
      expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'captured', amountMinor: 1000 });
      expect(warn).toEqual([]);
    });

    it('K12b: an answer during park leaves the captured leg for re-check', async () => {
      const { id, result } = await restoredSale();
      let resolve!: (value: CollectResult) => void;
      driver.settle.mockReturnValue(new Promise(done => { resolve = done; }));
      const pending = result.current.settleTerminalLeg({ ...press, driver });
      expect(driver.settle.mock.calls).toEqual([[settleInput]]);
      const collect = answer('declined');
      const reply = await act(async () => {
        const parking = result.current.park();
        resolve(collect);
        const settled = await pending;
        expect(await parking).toBeNull();
        return settled;
      });
      expect(reply).toEqual({ ...base, collect, failureReason: 'saving' });
      expect(warn).toEqual([]);
      const saved = JSON.parse(await data(id));
      expect(saved.payments[0]).toMatchObject({ id: 'leg-0', status: 'captured', amountMinor: 1000 });
      expect(saved.restart.recheck).toEqual(['leg-0']);
    });

    it('K13: a successful retry clears the reversal record error', async () => {
      const { id, result, rerender, expectLeg, check } = await restoredSale();
      await act(async () => { expect(await result.current.park()).toBeNull(); });
      rerender({ session: { ...session, id: 's2' } });
      await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
      registerFactsLogger.addSink({ id: 'recheck-test', levels: ['warn'], write: () => { throw new Error('sink down'); } });
      driver.settle.mockResolvedValue(answer('declined'));
      expect(await check()).toMatchObject({ outcome: 'unrecorded' });
      expect(result.current.error).toBe(RESTART_REVERSAL_NOT_RECORDED);
      registerFactsLogger.addSink({ id: 'recheck-test', levels: ['warn'], write: entry => warn.push(entry) });
      expect(await check()).toMatchObject({ outcome: 'voided' });
      expect(result.current.error).toBeNull();
      expectLeg('voided', 500, []);
      expect(warn.map(entry => entry.data?.context)).toEqual([expect.objectContaining({ type: 'register.restart-leg-reversed-after-close', amountMinor: 1000 })]);
    });
  });

  describe('releaseUncheckedLeg', () => {
    const released: LogEntry[] = [], type = 'register.restart-leg-released';
    const facts = () => released.map(entry => entry.data?.context).filter(context => (context as { type?: string })?.type === type);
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
      closingByRegister.set('register-1', new Map([[db, Promise.resolve() as never]]));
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

  it('L11: resuming an unfinished sale refuses a local void of its pending card', async () => {
    const order = await seed('s0', 'register-1', early, [pendingCard, { ...cash, amountMinor: 500 }], { price: 1500 });
    const { result } = renderSale();
    await expectDemoted(order.id, 's0');
    await act(async () => { expect(await result.current.resume(order.id)).toBeNull(); });
    expect(result.current.restartLegs).toEqual({ recheck: [], unknown: ['leg-0'] });
    expect(result.current.voidRefusal('leg-0')).toBe('restart_unchecked');
    act(() => { expect(result.current.voidTender('leg-0')).toBe(false); });
    expect(result.current.error).toBe(RESTART_LEG_UNCHECKED);
    expect(result.current.order.payments[0]).toMatchObject({ id: 'leg-0', status: 'pending' });
  });

  it('L12: resuming an unfinished sale requires a captured card recheck before completion', async () => {
    const order = await seed('s0', 'register-1', early, [capturedCard]);
    const { result } = renderSale({ onSaleCompleted: async stored => { await db.pos_orders.insert(stored); } });
    await expectDemoted(order.id, 's0');
    await act(async () => { expect(await result.current.resume(order.id)).toBeNull(); });
    expect(result.current.restartLegs).toEqual({ recheck: ['leg-0'], unknown: [] });
    await act(() => result.current.complete());
    expect(result.current.error).toBe(RESTART_PAYMENT_UNCHECKED);
    expect(await db.pos_orders.find().exec()).toEqual([]);
  });

  it('L13: resuming an unfinished sale leaves a pending partial without a restart mark', async () => {
    const leg = { ...pendingCard, amountMinor: 600, partial: { chargedMinor: 600, status: 'captured', providerRefs: {} } } as const;
    const order = await seed('s0', 'register-1', early, [leg]);
    const { result } = renderSale();
    await expectDemoted(order.id, 's0');
    await act(async () => { expect(await result.current.resume(order.id)).toBeNull(); });
    expect(result.current.restartLegs).toEqual({ recheck: [], unknown: [] });
    expect(result.current.voidRefusal('leg-0')).toBe('partial_unresolved');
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
    await waitFor(() => expect(result.current.demoted).toEqual([{ id: older.id, reason: 'not-restored' }]));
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
    await waitFor(() => expect(result.current.demoted).toEqual([{ id: order.id, reason: 'not-restored' }]));
    expect(result.current.order).toEqual(cart);
    expect(result.current.restored).toBeNull();
  });

  it.each(['dismiss', 'new sale'] as const)('S11: %s clears the restored marker', async (action) => {
    const order = await seed('s1', 'register-1', early, [action === 'dismiss' ? cash : { ...cash, locked: true }]);
    const { result } = renderSale();
    await waitFor(() => expect(result.current.restored).not.toBeNull());
    act(() => {
      if (action === 'dismiss') result.current.dismissRestored();
      else expect(result.current.newSale()).toBeNull();
    });
    expect(result.current.order.id === order.id).toBe(action === 'dismiss');
    expect(result.current.restored).toBeNull();
  });

  describe('the restored notice needs a payment that stands (#3563)', () => {
    const voidedCash = { ...cash, status: 'voided' } as const, failedCard = { ...capturedCard, status: 'failed' } as const;
    const settled = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    /** The sale is back with its payments and its register fact, and whatever the till sets after that is rendered. */
    async function broughtBack(legs: Omit<Payment, 'id'>[]) {
      const order = await seed('s1', 'register-1', early, legs);
      const { result } = renderSale();
      await waitFor(() => expectFact(order.id, 'restored'));
      await settled();
      expect(result.current.order).toMatchObject({ id: order.id, lineItems: [{ name: 'Item' }], payments: order.payments });
      return result;
    }
    type Sale = Awaited<ReturnType<typeof broughtBack>>;
    const cancel = (sale: Sale, id = 'leg-0') => {
      act(() => { expect(sale.current.voidTender(id)).toBe(true); });
      expect(sale.current.order.payments.find(leg => leg.id === id)).toMatchObject({ status: 'voided' });
    };
    async function takeCash(sale: Sale) {
      let id!: string | null;
      act(() => { id = sale.current.addTender({ method: 'cash', amountMinor: 1000 }); });
      expect(id).toEqual(expect.any(String));
      expect(sale.current.order.payments).toMatchObject([{ id: 'leg-0' }, { id, method: 'cash', amountMinor: 1000, takenAt: expect.any(String) }]);
      await settled();
    }

    it.each([['RN2', 'voided cash', voidedCash], ['RN3', 'failed card', failedCard]] as const)(
      '(%s) a sale with only a %s payment comes back without the notice', async (_row, _label, leg) => {
        const sale = await broughtBack([leg]);
        expect(sale.current.restored).toBeNull();
      });

    it.each([
      ['RN4', 'a captured payment beside a voided one', [voidedCash, cash]],
      ['RN5', 'an authorized payment', [{ ...capturedCard, status: 'authorized' }]],
    ] as const)('(%s) %s keeps the notice', async (_row, _label, legs) => {
      const sale = await broughtBack([...legs]);
      expect(sale.current.restored).toEqual({ at: expect.any(String) });
    });

    it('(RN8) cancelling the only payment clears the notice', async () => {
      const sale = await broughtBack([cash]);
      expect(sale.current.restored).not.toBeNull();
      cancel(sale);
      expect(sale.current.restored).toBeNull();
    });

    it('(RN9) a payment taken after the cancelled one does not bring the notice back', async () => {
      const sale = await broughtBack([cash]);
      expect(sale.current.restored).not.toBeNull();
      cancel(sale);
      await takeCash(sale);
      expect(sale.current.restored).toBeNull();
    });

    it('(RN10) cancelling one of two payments keeps the notice', async () => {
      const sale = await broughtBack([{ ...cash, amountMinor: 400 }, { ...cash, amountMinor: 600 }]);
      cancel(sale, 'leg-1');
      await settled();
      expect(sale.current.restored).not.toBeNull();
    });

    it.each([['voided cash', voidedCash], ['failed card', failedCard]] as const)(
      '(RN11) a payment taken on a sale brought back with only a %s payment sets no notice', async (_label, leg) => {
        const sale = await broughtBack([leg]);
        await takeCash(sale);
        expect(sale.current.restored).toBeNull();
      });

    it('(RN12) an amount the tender screen filled in does not keep the notice', async () => {
      const sale = await broughtBack([{ ...cash, amountMinor: 400 }]);
      act(() => { sale.current.startTender('external'); });
      const filled = { method: 'external', amountMinor: 600 };
      expect(sale.current.order.payments).toMatchObject([{ id: 'leg-0' }, filled]);
      expect(sale.current.restored).not.toBeNull();
      cancel(sale);
      expect(sale.current.order.payments).toMatchObject([{ id: 'leg-0' }, filled]);
      expect(sale.current.order.payments[1].takenAt).toBeUndefined();
      expect(sale.current.restored).toBeNull();
    });

    it.each([['RN13', 'not taken clears', false], ['RN13b', 'taken keeps', true]] as const)(
      '(%s) answering that the entered payment was %s the notice', async (_row, _label, taken) => {
        const order = await seed('s1', 'register-1', early, []);
        await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-1', at: early },
          enteredPayment: { paymentId: 'entry', registerId: 'register-1', method: 'external', amountMinor: 1000, at: early } });
        const { result } = renderSale();
        await waitFor(() => expect(result.current.restored).not.toBeNull());
        await settled();
        expect(result.current.restored).not.toBeNull();
        expect(result.current).toMatchObject({ order: { id: order.id, payments: [] }, enteredPayment: { amountMinor: 1000 } });
        act(() => { expect(result.current.settleEnteredPayment(taken)).toBeNull(); });
        expect(result.current.enteredPayment).toBeNull();
        expect(result.current.order.payments).toMatchObject(taken ? [{ id: 'entry', takenAt: expect.any(String) }] : []);
        await settled();
        expect(result.current.restored === null).toBe(!taken);
      });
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

  it('S15: a mount scan racing a cashier resume demotes the live draft and keeps it resumable', async () => {
    const live = await seed();
    const parked = await seed('s1', 'register-1', early, [], { parkedBy: 'cashier@store.test' });
    const { result, rerender } = renderSale({ session: undefined });
    let release!: () => void, cashier!: Promise<string | null>;
    wrapRead(new Promise<void>((resolve) => { release = resolve; }));
    act(() => { rerender({ session }); });
    await act(async () => {
      cashier = result.current.resume(parked.id);
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    try {
      const unfinished = { sessionId: 's1', at: expect.any(String) };
      await waitFor(async () => {
        const saved = JSON.parse(await data(live.id));
        expect(saved).not.toHaveProperty('live');
        expect(saved.unfinished).toEqual(unfinished);
      });
      const parkedSummaries = await summaries();
      expect(parkedSummaries).toHaveLength(2);
      expect(parkedSummaries).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: live.id, unfinished }), expect.objectContaining({ id: parked.id }),
      ]));
      expect(result.current.error).toBe(SALE_SAVING);
      expect(result.current.restored).toBeNull();
      expectFact(live.id, 'unfinished');
    } finally {
      release();
      await act(async () => { expect(await cashier).toBeNull(); });
    }
    expect(result.current.order.id).toBe(parked.id);
    expect(result.current.error).toBeNull();
    expect(result.current.restored).toBeNull();
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    await act(async () => { expect(await result.current.resume(live.id)).toBeNull(); });
    expect(result.current.order.id).toBe(live.id);
    expect(result.current.order.payments).toEqual(live.payments);
  });

  describe('a live draft resumed without a session (#3591)', () => {
    const off = { session: undefined };
    const resume = async (till: ReturnType<typeof renderSale>, id: string) => {
      let answer: string | null = 'not answered';
      await act(async () => { answer = await till.result.current.resume(id); });
      return answer;
    };
    const live = async (id: string) => liveRecord(await data(id));
    /** The page is loaded again: nothing of the first till is left but its stored copies. */
    const reload = async (till: ReturnType<typeof renderSale>, props: Options) => {
      await act(async () => { till.unmount(); });
      return renderSale(props);
    };

    it.each([
      ['RN14', 'cash', cash], ['RN15', 'a card not decided yet', pendingCard], ['RN16', 'a captured card', capturedCard],
      ['RN17', 'a failed card', { ...pendingCard, status: 'failed' }], ['RN18', 'cancelled cash', { ...cash, status: 'voided' }],
    ] as const)('%s keeps the copy of a sale with %s, under its own session and register', async (_row, _label, leg) => {
      const order = await seed('s1', 'register-1', early, [leg]);
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order).toMatchObject({ id: order.id, payments: [{ id: 'leg-0', status: leg.status }] });
      expect(await live(order.id)).toMatchObject({ sessionId: 's1', registerId: 'register-1' });
      expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ id: 'leg-0', status: leg.status, sessionId: 's1' }]);
    });

    it('RN19 the sale can be resumed again after each reload', async () => {
      const order = await seed();
      let till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      till = await reload(till, off);
      expect(await resume(till, order.id)).toBeNull();
      till = await reload(till, off);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toMatchObject([{ id: 'leg-0', status: 'captured', amountMinor: 1000 }]);
    });

    it('RN20 a change of the resumed sale reaches the copy', async () => {
      const order = await seed();
      // An app with register sessions switched off answers this: cash of an earlier session can then be cancelled here.
      const till = renderSale({ ...off, earlierCash: { earlierCashReturned: async () => false, returnEarlierCash: vi.fn(), sessionsOff: () => true } });
      expect(await resume(till, order.id)).toBeNull();
      act(() => { till.result.current.setNote('call first'); });
      await waitFor(async () => expect(JSON.parse(await data(order.id)).note).toBe('call first'));
      await act(async () => { expect(await till.result.current.voidTender('leg-0')).toBe(true); });
      await waitFor(async () => expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ status: 'voided' }]));
      expect(await live(order.id)).toMatchObject({ sessionId: 's1', registerId: 'register-1' });
    });

    it('RN21 a copy of another register keeps that register', async () => {
      const order = await seed('s1', 'register-2');
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      act(() => { till.result.current.setNote('here'); });
      await waitFor(async () => expect(JSON.parse(await data(order.id)).note).toBe('here'));
      expect(await live(order.id)).toMatchObject({ sessionId: 's1', registerId: 'register-2' });
    });

    it('RN22 a copy that names no register gets the one of this till', async () => {
      const order = await seed();
      const doc = await db.pos_drafts.findOne(order.id).exec();
      await doc.incrementalModify((row: { data: string }) => {
        const { live: { registerId: _, ...kept }, ...rest } = JSON.parse(row.data);
        return { ...row, data: JSON.stringify({ ...rest, live: kept }) };
      });
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      expect(await live(order.id)).toMatchObject({ sessionId: 's1', registerId: 'register-1' });
    });

    it.each([['RN23', 's1', 'the same'], ['RN24', 's2', 'a new']])('%s sessions on again after a reload: the sale is there once, in %s, %s session', async (row, id) => {
      const order = await seed();
      let till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      till = await reload(till, { session: { ...session, id } });
      if (row === 'RN23') {
        await waitFor(() => expect(till.result.current.restored).toEqual({ at: expect.any(String) }));
        expect(till.result.current.order).toMatchObject({ id: order.id, payments: [{ id: 'leg-0', sessionId: 's1' }] });
      } else {
        await expectDemoted(order.id, 's1');
        expect(till.result.current.order.payments).toEqual([]);
      }
      expect(await db.pos_drafts.count().exec()).toBe(1);
    });

    it('RN25 a session that opens while the sale is open takes the copy over, the payment keeps its own', async () => {
      const order = await seed();
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      till.rerender({ session: { ...session, id: 's2' } });
      act(() => { till.result.current.setNote('go on'); });
      await waitFor(async () => expect(await live(order.id)).toMatchObject({ sessionId: 's2', registerId: 'register-1' }));
      expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ id: 'leg-0', sessionId: 's1' }]);
      expect(till.result.current.order.id).toBe(order.id);
      expect(await db.pos_drafts.count().exec()).toBe(1);
    });

    it('RN26 the finished sale is stored once with its payment, and its copy is gone after the receipt', async () => {
      // A stored payment keeps its id only when it is a UUID, as every id the till makes is.
      const id = '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a8b';
      const order = await seed('s1', 'register-1', early, [{ ...cash, id }]);
      const till = renderSale({ ...off, onSaleCompleted: async stored => { await db.pos_orders.insert(stored); } });
      expect(await resume(till, order.id)).toBeNull();
      await act(async () => { await till.result.current.complete(); });
      const stored = await db.pos_orders.find().exec();
      expect(stored.map(row => row.toJSON())).toMatchObject([{ saleId: order.id, payments: [{ id, sessionId: 's1', amountMinor: 1000 }] }]);
      await act(async () => { await till.result.current.newSale(); });
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
    });

    it('RN27 a sale already finished is not opened, and its copy is removed', async () => {
      const order = await seed();
      const stored = finalizeOrder({ ...order, paidMinor: 1000, balanceDueMinor: 0 }, { capabilities });
      await db.pos_orders.insert(stored);
      const till = renderSale(off);
      expect(await resume(till, order.id)).toEqual(expect.any(String));
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBeUndefined();
    });

    it('RN28 when the copy cannot be written the sale is not opened and the copy stays', async () => {
      const order = await seed(), before = await data(order.id);
      const till = renderSale(off);
      wrapRead(undefined, doc => { vi.spyOn(doc, 'patch').mockRejectedValue(new Error('disk full')); vi.spyOn(doc, 'remove').mockRejectedValue(new Error('disk full')); });
      const failed = async () => { await act(async () => { await till.result.current.resume(order.id); }); };
      await expect(failed()).rejects.toThrow();
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBe(before);
    });

    it('RN29 a live copy without a payment is taken out as before', async () => {
      const order = await seed('s1', 'register-1', early, []);
      const till = renderSale(off), seen = writes();
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.lineItems).toHaveLength(1);
      expect(await data(order.id)).toBeUndefined();
      // Taken out at once, never written first: a crash in between must not bring an open sale back.
      expect(seen).toEqual(['DELETE']);
    });

    it('RN31 an app that turned autosave off still takes the copy out', async () => {
      const order = await seed();
      const till = renderSale({ ...off, autosave: false });
      expect(await resume(till, order.id)).toBeNull();
      expect(await data(order.id)).toBeUndefined();
    });

    it('RN32 with a session in force the copy moves to that session, as before', async () => {
      const order = await seed('s1', 'register-2');
      const till = renderSale({ session: { ...session, id: 's2' } });
      await expectDemoted(order.id, 's1');
      await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-2', at: early } });
      const seen = writes();
      expect(await resume(till, order.id)).toBeNull();
      expect(await live(order.id)).toMatchObject({ sessionId: 's2', registerId: 'register-1' });
      expect(new Set(seen)).toEqual(new Set(['UPDATE s2 register-1']));
    });

    it('RN33 an amount entered but not completed keeps the copy too', async () => {
      const order = await seed('s1', 'register-1', early, []);
      const enteredPayment = { paymentId: 'entered', registerId: 'register-1', method: 'external' as const, methodId: 'terminal', amountMinor: 1000, at: early };
      await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-1', at: early }, enteredPayment });
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      expect(await live(order.id)).toMatchObject({ sessionId: 's1', registerId: 'register-1' });
      expect(JSON.parse(await data(order.id)).enteredPayment).toMatchObject({ amountMinor: 1000 });
    });

    it('RN34 a copy whose only payment came with a reopened sale is taken out as before', async () => {
      const order = await seed('s1', 'register-1', early, [{ ...cash, reopened: true }]);
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toMatchObject([{ id: 'leg-0', reopened: true }]);
      expect(await data(order.id)).toBeUndefined();
    });

    it('RN35 when only the write fails the copy is not removed instead', async () => {
      const order = await seed(), before = await data(order.id);
      const till = renderSale(off);
      wrapRead(undefined, doc => { vi.spyOn(doc, 'patch').mockRejectedValue(new Error('disk full')); });
      const failed = async () => { await act(async () => { await till.result.current.resume(order.id); }); };
      await expect(failed()).rejects.toThrow();
      expect(await data(order.id)).toBe(before);
    });
  });

  describe('a parked sale resumed without a session (#3606)', () => {
    const off = { session: undefined }, parkedBy = 'cashier@store.test';
    const resume = async (till: ReturnType<typeof renderSale>, id: string) => {
      let answer: string | null = 'not answered';
      await act(async () => { answer = await till.result.current.resume(id); });
      return answer;
    };
    const parked = (legs: Parameters<typeof seed>[3] = [cash], options: Parameters<typeof seed>[4] = {}) => seed('s1', 'register-1', early, legs, { parkedBy, ...options });
    /** The page is loaded again: nothing of the first till is left but its stored copies. */
    const reload = async (till: ReturnType<typeof renderSale>, props: Options) => {
      await act(async () => { till.unmount(); });
      return renderSale(props);
    };
    const listed = async () => (await summaries()).map(({ id }) => id);

    it.each([
      ['RN36', 'cash of a session', cash],
      ['RN37', 'cash taken without a session', { ...cash, sessionId: undefined, noSessionRegisterId: 'register-1' }],
      ['RN38', 'a card not decided yet', pendingCard],
      ['RN39', 'a captured card', capturedCard],
    ])('%s with %s it is on the parked list after a reload, with its payment', async (_row, _label, leg) => {
      const order = await parked([leg as typeof cash]);
      let till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      till = await reload(till, off);
      expect(await summaries()).toMatchObject([{ id: order.id, parkedBy }]);
      expect(await resume(till, order.id)).toBeNull();
      const [payment] = till.result.current.order.payments;
      expect(till.result.current.order.payments).toHaveLength(1);
      expect(payment).toMatchObject({ id: 'leg-0', status: leg.status, amountMinor: 1000 });
      expect(payment!.sessionId).toBe('sessionId' in leg ? undefined : 's1');
    });

    it('RN30 the copy stays a parked sale: it names no live session', async () => {
      const order = await parked();
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toHaveLength(1);
      expect(JSON.parse(await data(order.id))).toMatchObject({ parkedBy, payments: [{ id: 'leg-0', amountMinor: 1000 }] });
      expect(liveRecord(await data(order.id))).toBeUndefined();
    });

    it('RN40 it can be resumed again after each reload, and keeps who parked it', async () => {
      const order = await parked();
      let till = renderSale(off);
      for (let round = 0; round < 3; round++) {
        expect(await resume(till, order.id)).toBeNull();
        expect(till.result.current.order.payments).toMatchObject([{ id: 'leg-0', amountMinor: 1000 }]);
        till = await reload(till, off);
        expect(await summaries()).toMatchObject([{ id: order.id, parkedBy }]);
      }
    });

    it('RN41 a change of the resumed sale is there after the reload', async () => {
      const order = await parked();
      let till = renderSale({ ...off, earlierCash: { earlierCashReturned: async () => false, returnEarlierCash: vi.fn(), sessionsOff: () => true } });
      expect(await resume(till, order.id)).toBeNull();
      act(() => { till.result.current.setNote('call first'); });
      await act(async () => { expect(await till.result.current.voidTender('leg-0')).toBe(true); });
      await waitFor(async () => expect(JSON.parse(await data(order.id))).toMatchObject({ note: 'call first', payments: [{ status: 'voided' }] }));
      till = await reload(till, off);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order).toMatchObject({ note: 'call first', payments: [{ status: 'voided' }] });
    });

    it('RN42 while it is open it is not on the list and cannot be opened twice; when the till leaves the screen it is back', async () => {
      const order = await parked(), other = await parked([]);
      let seen: string[] = [];
      const list = parkedOrderSummaries$(db.pos_drafts).subscribe(rows => { seen = rows.map(({ id }) => id); });
      try {
        await waitFor(() => expect(seen).toHaveLength(2));
        const till = renderSale(off), second = renderSale(off);
        expect(await resume(till, order.id)).toBeNull();
        await waitFor(() => expect(seen).toEqual([other.id]));
        expect(await resume(second, order.id)).toBe('That parked sale is no longer there');
        expect(second.result.current.order.payments).toEqual([]);
        expect(await data(order.id)).toBeDefined();
        // Nothing is written to the drafts here: the list must hear of it by itself.
        await act(async () => { till.unmount(); });
        await waitFor(() => expect(seen).toContain(order.id));
        expect(await resume(second, order.id)).toBeNull();
        expect(second.result.current.order.payments).toMatchObject([{ id: 'leg-0', amountMinor: 1000 }]);
      } finally { list.unsubscribe(); }
    });

    it('RN51 while it is open the parked list can neither delete nor discard it', async () => {
      const order = await parked();
      const till = renderSale(off), list = renderHook(() => useParkedSales(db.pos_drafts));
      expect(await resume(till, order.id)).toBeNull();
      await act(async () => { await list.result.current.discard(order.id); });
      const approved = async () => { await list.result.current.discardWithApproval(order.id, { sessionId: 's1', approvedBy: '7' }); };
      await expect(approved()).rejects.toThrow(PARKED_SALE_GONE);
      expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ id: 'leg-0', status: 'captured', amountMinor: 1000 }]);
      expect(JSON.parse(await data(order.id)).discarded).toBeUndefined();
    });

    it('RN43 the finished sale is stored once with its payment, and its copy is gone after the receipt', async () => {
      const id = '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a8c';
      const order = await parked([{ ...cash, id }]);
      const till = renderSale({ ...off, onSaleCompleted: async stored => { await db.pos_orders.insert(stored); } });
      expect(await resume(till, order.id)).toBeNull();
      await act(async () => { await till.result.current.complete(); });
      const stored = await db.pos_orders.find().exec();
      expect(stored.map(row => row.toJSON())).toMatchObject([{ saleId: order.id, payments: [{ id, sessionId: 's1', amountMinor: 1000 }] }]);
      await act(async () => { await till.result.current.newSale(); });
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      expect(await listed()).toEqual([]);
    });

    it('RN44 parked again it is one ordinary parked sale, on the list at once, and can be resumed in the same page', async () => {
      const order = await parked();
      const till = renderSale(off);
      const before = Object.keys(JSON.parse(await data(order.id))).sort();
      expect(await resume(till, order.id)).toBeNull();
      await act(async () => { expect(await till.result.current.park()).toBeNull(); });
      await waitFor(async () => expect(await listed()).toEqual([order.id]));
      // Neither a mark of the open copy nor a removal still queued may outlive the park.
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
      expect(Object.keys(JSON.parse(await data(order.id))).filter(key => key !== 'restart').sort()).toEqual(before.filter(key => key !== 'restart'));
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toMatchObject([{ id: 'leg-0', amountMinor: 1000 }]);
    });

    it('RN45 a session that opens while the sale is open makes the copy its live draft, the payment keeps its own', async () => {
      const order = await parked();
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      await act(async () => { till.rerender({ session: { ...session, id: 's2' } }); });
      act(() => { till.result.current.setNote('later'); });
      await waitFor(async () => expect(liveRecord(await data(order.id))).toMatchObject({ sessionId: 's2' }));
      expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ id: 'leg-0', sessionId: 's1', amountMinor: 1000 }]);
      expect(await db.pos_drafts.find().exec()).toHaveLength(1);
    });

    it('RN46 a sale from an earlier session marked unfinished is kept too, with its mark (#3596 item 1)', async () => {
      const order = await seed();
      await demoteLiveDraft(db.pos_drafts, order.id, early);
      let till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      till = await reload(till, off);
      expect(await summaries()).toMatchObject([{ id: order.id, unfinished: { sessionId: 's1', at: early } }]);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toMatchObject([{ id: 'leg-0', amountMinor: 1000 }]);
    });

    it('RN47 a parked sale without a payment is taken out as before', async () => {
      const order = await parked([]);
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.lineItems).toHaveLength(1);
      expect(await data(order.id)).toBeUndefined();
    });

    it('RN48 an app that turned autosave off still takes the parked sale out', async () => {
      const order = await parked();
      const till = renderSale({ ...off, autosave: false });
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toHaveLength(1);
      expect(await data(order.id)).toBeUndefined();
    });

    it('RN49 when the copy cannot be written the sale is not opened and stays parked', async () => {
      const order = await parked(), before = await data(order.id);
      const till = renderSale(off);
      wrapRead(undefined, doc => { vi.spyOn(doc, 'patch').mockRejectedValue(new Error('disk full')); vi.spyOn(doc, 'remove').mockRejectedValue(new Error('disk full')); });
      const failed = async () => { await resume(till, order.id); };
      await expect(failed()).rejects.toThrow('disk full');
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBe(before);
      expect(await listed()).toEqual([order.id]);
    });

    it('RN50 a card taken after the resume is asked about again after a reload', async () => {
      const order = await parked([cash], { price: 3000 });
      let till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      act(() => { expect(till.result.current.addTender({ ...pendingCard, amountMinor: 2000 })).toEqual(expect.any(String)); });
      await waitFor(async () => expect(JSON.parse(await data(order.id)).payments).toHaveLength(2));
      const [, added] = till.result.current.order.payments;
      till = await reload(till, off);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toMatchObject([{ amountMinor: 1000, status: 'captured' }, { id: added!.id, amountMinor: 2000, status: 'pending' }]);
      const { recheck, unknown } = JSON.parse(await data(order.id)).restart;
      expect([...recheck, ...unknown]).toEqual([added!.id]);
    });

    it('RN52 a finished sale whose receipt was never left is not on the parked list and cannot be opened again', async () => {
      const id = '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a8d';
      const order = await parked([{ ...cash, id }]);
      // No `orders`: nothing else could tell the next till that this sale is stored.
      const props: Options = { ...off, orders: undefined, onSaleCompleted: async stored => { await db.pos_orders.insert(stored); } };
      let till = renderSale(props);
      expect(await resume(till, order.id)).toBeNull();
      await act(async () => { await till.result.current.complete(); });
      expect(till.result.current.stage.kind).toBe('receipt');
      expect(await db.pos_orders.find().exec()).toHaveLength(1);
      till = await reload(till, props);
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      expect(await listed()).toEqual([]);
      expect(await resume(till, order.id)).toBe('That parked sale is no longer there');
      expect(till.result.current.order.payments).toEqual([]);
    });

    it('RN53 while the last change of a till that left is still being written, the sale stays off the list and cannot be opened or deleted', async () => {
      const order = await parked();
      const till = renderSale(off), second = renderSale(off), list = renderHook(() => useParkedSales(db.pos_drafts));
      expect(await resume(till, order.id)).toBeNull();
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const upsert = db.pos_drafts.upsert.bind(db.pos_drafts);
      const writes = vi.spyOn(db.pos_drafts, 'upsert').mockImplementationOnce(async row => { await gate; return upsert(row); });
      act(() => { till.result.current.setNote('call first'); });
      await waitFor(() => expect(writes).toHaveBeenCalledOnce());
      await act(async () => { till.unmount(); });
      try {
        expect(await listed()).toEqual([]);
        expect(await resume(second, order.id)).toBe('That parked sale is no longer there');
        await act(async () => { await list.result.current.discard(order.id); });
        expect(await data(order.id)).toBeDefined();
      } finally { release(); }
      await waitFor(async () => expect(await listed()).toEqual([order.id]));
      expect(await resume(second, order.id)).toBeNull();
      expect(second.result.current.order).toMatchObject({ note: 'call first', payments: [{ id: 'leg-0', amountMinor: 1000 }] });
    });

    it('RN54 the list hears of the end of that write by itself, also when it failed', async () => {
      const order = await parked();
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      let seen: string[] = [], fail!: (error: Error) => void;
      const gate = new Promise<never>((_resolve, reject) => { fail = reject; });
      const writes = vi.spyOn(db.pos_drafts, 'upsert').mockImplementation(() => gate);
      act(() => { till.result.current.setNote('call first'); });
      await waitFor(() => expect(writes).toHaveBeenCalledOnce());
      const rows = parkedOrderSummaries$(db.pos_drafts).subscribe(next => { seen = next.map(({ id }) => id); });
      try {
        await act(async () => { till.unmount(); });
        expect(seen).toEqual([]);
        fail(new Error('disk full'));
        await waitFor(() => expect(seen).toEqual([order.id]));
      } finally { rows.unsubscribe(); }
      expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ id: 'leg-0', amountMinor: 1000 }]);
    });

    /** Every removal of a draft fails until the returned function is called. */
    function failRemovals() {
      const findOne = db.pos_drafts.findOne.bind(db.pos_drafts), removal = vi.fn(), restores: (() => void)[] = [];
      let failing = true;
      const spy = vi.spyOn(db.pos_drafts, 'findOne').mockImplementation(((id: string) => {
        const query = findOne(id), own = query.exec, exec = own.bind(query);
        restores.push(() => { query.exec = own; }); // RxDB hands out the same query again
        query.exec = (async () => {
          const doc = await exec();
          if (doc) {
            // Not a spy: a document binds its methods when they are read, and a restored spy calls them without the document.
            const remove = doc.remove;
            Object.defineProperty(doc, 'remove', { configurable: true, value: async () => {
              if (!failing) return remove(); // RxDB hands out the same document again
              removal();
              throw new Error('disk full');
            } });
          }
          return doc;
        }) as typeof query.exec;
        return query;
      }) as typeof findOne);
      return { removal, end: () => { failing = false; spy.mockRestore(); restores.reverse().forEach(restore => restore()); } };
    }

    it('RN55 a finished sale whose copy could not be removed stays off the parked list after New sale and after the till left', async () => {
      const id = '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a8e';
      const order = await parked([{ ...cash, id }]);
      const till = renderSale({ ...off, orders: undefined, onSaleCompleted: async stored => { await db.pos_orders.insert(stored); } });
      const second = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      const { removal, end } = failRemovals();
      try {
        await act(async () => { await till.result.current.complete(); });
        await waitFor(() => expect(removal).toHaveBeenCalled());
        act(() => { till.result.current.newSale(); });
        expect(await listed()).toEqual([]);
        await act(async () => { till.unmount(); });
      } finally { end(); }
      expect(await data(order.id)).toBeDefined();
      expect(await listed()).toEqual([]);
      expect(await resume(second, order.id)).toBe('That parked sale is no longer there');
    });

    it('RN56 the same with a register session, after a change that could not be saved: the next till does not restore the finished sale', async () => {
      const id = '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a8f';
      const order = await seed('s1', 'register-1', early, [{ ...cash, id }]);
      // The finished order is not where the next till looks, so only the left mark can stop that till from restoring the copy.
      const onSaleCompleted = vi.fn(async () => undefined), props: Options = { onSaleCompleted };
      const till = renderSale(props);
      await waitFor(() => expect(till.result.current.order.id).toBe(order.id));
      const writes = vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('disk full'));
      act(() => { till.result.current.setNote('not saved'); });
      await waitFor(() => expect(writes).toHaveBeenCalledOnce());
      const { removal, end } = failRemovals();
      try {
        await act(async () => { await till.result.current.complete(); });
        expect(till.result.current.stage.kind).toBe('receipt');
        expect(onSaleCompleted).toHaveBeenCalledOnce();
        await waitFor(() => expect(removal).toHaveBeenCalled());
        await act(async () => { till.unmount(); }); // the receipt is never left: only the finish itself can have marked the copy
      } finally { end(); }
      const next = renderSale(props);
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      expect(next.result.current.order.payments).toEqual([]);
    });

    const inMotion = { method: 'external', methodId: 'terminal', captureMode: 'manual', status: 'pending', amountMinor: 1000, takenAt: undefined } as const;
    /** Resumed with one payment that never took money; that payment is cancelled and the cashier is back in the cart. */
    async function lastPaymentGone() {
      const order = await parked([inMotion]);
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      act(() => { expect(till.result.current.voidTender('leg-0')).toBe(true); });
      act(() => { till.result.current.cancelTender(); });
      expect(till.result.current.order.payments).toEqual([]);
      return { order, till };
    }
    const cashAfterReload = async (first: ReturnType<typeof renderSale>, id: string) => {
      act(() => { expect(first.result.current.addTender(cash)).toEqual(expect.any(String)); });
      await waitFor(async () => expect(JSON.parse(await data(id)).payments).toMatchObject([{ method: 'cash', status: 'captured' }]));
      const till = await reload(first, off);
      expect(await summaries()).toMatchObject([{ id, parkedBy }]);
      expect(await resume(till, id)).toBeNull();
      expect(till.result.current.order.payments).toMatchObject([{ method: 'cash', status: 'captured', amountMinor: 1000 }]);
    };

    it('RN57 cash taken after the last payment was cancelled is there after the reload', async () => {
      const { order, till } = await lastPaymentGone();
      await waitFor(async () => expect(JSON.parse(await data(order.id)).payments).toEqual([]));
      expect(await listed()).toEqual([]);
      await cashAfterReload(till, order.id);
    });

    it('RN58 cash taken after an entered amount was answered "not taken" is there after the reload', async () => {
      const order = await parked([]);
      const enteredPayment = { paymentId: 'entered', registerId: 'register-1', method: 'external' as const, methodId: 'terminal', amountMinor: 1000, at: early };
      await writeOrderDraft(db.pos_drafts, order, undefined, { parkedBy, enteredPayment });
      const till = renderSale(off);
      expect(await resume(till, order.id)).toBeNull();
      act(() => { expect(till.result.current.settleEnteredPayment(false)).toBeNull(); });
      await waitFor(async () => expect(JSON.parse(await data(order.id)).enteredPayment).toBeUndefined());
      await cashAfterReload(till, order.id);
    });

    it('RN61 finished with cash after its last payment was cancelled: one stored order, and no copy left', async () => {
      const order = await parked([inMotion]);
      const till = renderSale({ ...off, onSaleCompleted: async stored => { await db.pos_orders.insert(stored); } });
      expect(await resume(till, order.id)).toBeNull();
      act(() => { expect(till.result.current.voidTender('leg-0')).toBe(true); });
      act(() => { till.result.current.cancelTender(); });
      act(() => { expect(till.result.current.addTender(cash)).toEqual(expect.any(String)); });
      await act(async () => { await till.result.current.complete(); });
      const stored = await db.pos_orders.find().exec();
      expect(stored.map(row => row.toJSON())).toMatchObject([{ saleId: order.id, payments: [{ method: 'cash', amountMinor: 1000 }] }]);
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      expect(await listed()).toEqual([]);
    });

    it('RN62 parked again after its last payment was cancelled it is an ordinary parked sale', async () => {
      const { order, till } = await lastPaymentGone();
      await act(async () => { expect(await till.result.current.park()).toBeNull(); });
      await waitFor(async () => expect(await listed()).toEqual([order.id]));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
      const copy = JSON.parse(await data(order.id));
      expect(copy).not.toHaveProperty('open');
      expect(copy.payments).toEqual([]);
    });

    it('RN63 a session that opens after the last payment was cancelled makes the copy its live draft', async () => {
      const { order, till } = await lastPaymentGone();
      await act(async () => { till.rerender({ session: { ...session, id: 's2' } }); });
      await waitFor(async () => expect(liveRecord(await data(order.id))).toMatchObject({ sessionId: 's2' }));
      act(() => { expect(till.result.current.addTender(cash)).toEqual(expect.any(String)); });
      await waitFor(async () => expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ method: 'cash', sessionId: 's2' }]));
      expect(await db.pos_drafts.find().exec()).toHaveLength(1);
    });

    it('RN59 a sale left after its last payment was cancelled is taken out, and the next sale is not stored', async () => {
      const { order, till } = await lastPaymentGone();
      act(() => { expect(till.result.current.newSale()).toBeNull(); });
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      act(() => { till.result.current.setNote('next'); });
      await act(async () => { till.unmount(); });
      expect(await db.pos_drafts.find().exec()).toEqual([]);
    });

    it('RN60 a left store order opened after such a sale does not become a parked copy', async () => {
      const { till } = await lastPaymentGone();
      act(() => { expect(till.result.current.newSale()).toBeNull(); });
      const b = createOrderBuilder({ currency: 'EUR', taxContext, storeOrder: { id: '41', revision: '1' } });
      b.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 1000, currency: 'EUR' } });
      const stored = b.getSnapshot();
      await writeOrderDraft(db.pos_drafts, stored, undefined, { live: { sessionId: 's1', registerId: 'register-1', at: early } });
      markLeft(db.pos_drafts, stored.id);
      act(() => { expect(till.result.current.openStoreOrder(stored)).toBeNull(); });
      await waitFor(async () => expect(await data(stored.id)).toBeUndefined());
      await act(async () => { till.unmount(); });
      expect(await listed()).toEqual([]);
      expect(await data(stored.id)).toBeUndefined();
    });

    // #3627: the sale is finished, but its open copy is still stored when the app starts again. The copy holds 4.00 of a sale of 10.00.
    const half = { ...cash, id: '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a90', amountMinor: 400, sessionId: 's1', takenAt: early };
    const rest = { ...half, id: '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a91', amountMinor: 600, takenAt: late };
    const unheld = { ...half, id: '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a92', amountMinor: 200, takenAt: '2026-12-17T12:00:00.000Z' };
    const locked = { id: 'store-leg', method: 'external', status: 'captured', amountMinor: 600, storePaymentId: 'p1', locked: true, reopened: true } as const;
    const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    const saveOrder = async (stored: PosOrder) => { await db.pos_orders.insert(stored); };
    /** What a till that stopped before the removal leaves behind; `store` makes it a reopened store order. */
    async function openCopy(payments: Payment[], store = false) {
      const builder = createOrderBuilder({ currency: 'EUR', taxContext, ...(store ? { storeOrder: { id: '41', revision: '1' } } : {}) });
      builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 1000, currency: 'EUR' } });
      const order = { ...builder.getSnapshot(), payments };
      await writeOrderDraft(db.pos_drafts, order, undefined, { parkedBy, open: { at: early } });
      return order;
    }
    /** The order that finished the sale, holding these payments, under a new id of its own. */
    const finishedBy = (order: Awaited<ReturnType<typeof openCopy>>, payments: Payment[] = [half, rest]) =>
      finalizeOrder({ ...order, payments, paidMinor: 1000, balanceDueMinor: 0 }, { capabilities });
    /** The till resumes the 4.00, takes the other 6.00 and stores the order, but every removal of the copy fails; then the page is gone. */
    async function strandedCopy() {
      const order = await parked([half]);
      const till = renderSale({ ...off, onSaleCompleted: saveOrder });
      expect(await resume(till, order.id)).toBeNull();
      act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 600 })).toEqual(expect.any(String)); });
      const { removal, end } = failRemovals();
      await act(async () => { await till.result.current.complete(); });
      expect(till.result.current.stage.kind).toBe('receipt');
      await waitFor(() => expect(removal).toHaveBeenCalled());
      await act(async () => { till.unmount(); });
      const restart = () => { unmarkLeft(db.pos_drafts, order.id); paymentMadeFrom.clear(); };
      return { order, removal, end, restart };
    }

    it.each([['RN64', 'without a session', off], ['RN65', 'with a session', {}]])('%s after a restart the copy of a finished sale is removed, %s', async (_row, _label, props) => {
      const { order, end, restart } = await strandedCopy();
      end();
      restart();
      expect(await listed()).toEqual([order.id]);
      const next = renderSale(props);
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      expect(await listed()).toEqual([]);
      expect(await db.pos_orders.find().exec()).toHaveLength(1);
      expect(next.result.current.order.payments).toEqual([]);
    });

    it('RN66 when that removal fails too the sale stays listed, and it never opens with its payment', async () => {
      const { order, removal, end, restart } = await strandedCopy();
      restart();
      removal.mockClear();
      const next = renderSale(off);
      try {
        await waitFor(() => expect(removal).toHaveBeenCalled());
        expect(await listed()).toEqual([order.id]);
        const refused = async () => { await resume(next, order.id); };
        await expect(refused()).rejects.toThrow('disk full');
        expect(next.result.current.order.payments).toEqual([]);
      } finally { end(); }
      expect(await resume(next, order.id)).toBe(SALE_FINISHED_ELSEWHERE);
      expect(next.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBeUndefined();
      expect(await db.pos_orders.find().exec()).toHaveLength(1);
    });

    it.each([
      ['RN67', 'with 4.00 of the till', [half], [half, rest]],
      ['RN69', 'with a payment the store holds and 4.00 of the till', [locked, half], [locked, half]],
    ])('%s the copy of a finished store order is removed at the start, %s', async (_row, _label, payments, stored) => {
      const order = await openCopy(payments, true);
      await saveOrder(finishedBy(order, stored));
      expect(await listed()).toEqual([order.id]);
      renderSale(off);
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      expect(await listed()).toEqual([]);
    });

    it.each(['the check has not seen its order', 'the check could not remove it'])('RN68 a finished store order does not open from its copy when %s', async when => {
      const order = await openCopy([half], true), seen = when === 'the check could not remove it';
      let till: ReturnType<typeof renderSale>;
      if (seen) {
        await saveOrder(finishedBy(order));
        const { removal, end } = failRemovals();
        till = renderSale(off);
        try { await waitFor(() => expect(removal).toHaveBeenCalled()); } finally { end(); }
      } else {
        till = renderSale(off);
        await settle();
        await saveOrder(finishedBy(order));
      }
      expect(await listed()).toEqual([order.id]);
      expect(await resume(till, order.id)).toBe(SALE_FINISHED_ELSEWHERE);
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBeUndefined();
    });

    it('RN70 a copy no order finished stays listed and resumes with its payment', async () => {
      const order = await openCopy([half]), till = renderSale(off);
      await settle();
      expect(await listed()).toEqual([order.id]);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order).toMatchObject({ payments: [{ id: half.id, amountMinor: 400 }], balanceDueMinor: 600 });
    });

    it('RN71 a copy with a payment the finished order does not hold stays listed, opens, and the cashier is told', async () => {
      const order = await openCopy([half, unheld]);
      await saveOrder(finishedBy(order));
      const till = renderSale(off);
      await settle();
      expect(await listed()).toEqual([order.id]);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toMatchObject([{ id: half.id }, { id: unheld.id, amountMinor: 200 }]);
      expect(till.result.current.error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    });

    it('RN72 the same copy of a store order stays listed and does not open', async () => {
      const order = await openCopy([half, unheld], true), before = await data(order.id);
      await saveOrder(finishedBy(order));
      const till = renderSale(off);
      await settle();
      expect(await listed()).toEqual([order.id]);
      expect(await resume(till, order.id)).toBe(SALE_FINISHED_ELSEWHERE_STORE_ORDER);
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBe(before);
    });

    it('RN73 the order a copy was reopened from does not finish it', async () => {
      const order = await openCopy([half]);
      await saveOrder({ ...finishedBy(order), id: order.id });
      const till = renderSale(off);
      await settle();
      expect(await listed()).toEqual([order.id]);
      expect(await resume(till, order.id)).toBeNull();
      expect(till.result.current.order.payments).toMatchObject([{ id: half.id, amountMinor: 400 }]);
    });

    it.each([['no order stored', false], ['its order stored', true]])('RN74 a copy another till holds open is not touched, %s', async (_label, stored) => {
      const order = await parked([half]), first = renderSale(off);
      expect(await resume(first, order.id)).toBeNull();
      if (stored) await saveOrder(finishedBy(order));
      const seen = writes();
      renderSale(off);
      await settle();
      expect(seen).not.toContain('DELETE');
      expect(JSON.parse(await data(order.id))).toMatchObject({ open: { at: expect.any(String) }, payments: [{ id: half.id, amountMinor: 400 }] });
      expect(first.result.current.order.payments).toMatchObject([{ id: half.id, amountMinor: 400 }]);
    });

    it('RN75 a copy another till opens while the check reads the orders is not touched', async () => {
      const order = await openCopy([half]);
      await saveOrder(finishedBy(order));
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const { storageInstance } = db.pos_orders, query = storageInstance.query.bind(storageInstance);
      const read = vi.spyOn(storageInstance, 'query').mockImplementationOnce(async prepared => { await gate; return query(prepared); });
      renderSale(off);
      await waitFor(() => expect(read).toHaveBeenCalledOnce());
      const opener = renderSale({ ...off, orders: undefined });
      expect(await resume(opener, order.id)).toBeNull();
      release();
      await settle();
      expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ id: half.id, amountMinor: 400 }]);
    });

    it('RN76 an app that does not pass its orders keeps the copy listed', async () => {
      const order = await openCopy([half]);
      await saveOrder(finishedBy(order));
      renderSale({ ...off, orders: undefined });
      await settle();
      expect(await listed()).toEqual([order.id]);
    });

    it('RN77 the open copy of a store order does not open while the orders are not ready', async () => {
      const order = await openCopy([half], true), before = await data(order.id);
      const till = renderSale({ ...off, orders: null });
      expect(await resume(till, order.id)).toBe(PARKED_SALE_UNCHECKED);
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBe(before);
    });

    /** Resumed from `pos_drafts`; then the app passes no drafts, or another collection, and the other 6.00 is taken. */
    async function draftsSwapped(to: 'none' | 'another') {
      const order = await parked([half]), props: Options = { ...off, onSaleCompleted: saveOrder }, till = renderSale(props);
      expect(await resume(till, order.id)).toBeNull();
      const { other_drafts: other } = await db.addCollections({ other_drafts: { schema: orderDraftSchema } });
      const events: string[] = [], watch = other.$.subscribe(({ operation }) => { events.push(operation); });
      onTestFinished(() => watch.unsubscribe());
      till.rerender({ ...props, drafts: to === 'none' ? undefined : other });
      act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 600 })).toEqual(expect.any(String)); });
      await settle();
      expect(JSON.parse(await data(order.id)).payments).toMatchObject([{ id: half.id, amountMinor: 400 }]); // the sale is not finished yet
      return { order, till, events };
    }
    it.each([['RN78', 'no drafts', 'none'], ['RN79', 'another collection', 'another']] as const)('%s finished while the app passes %s, the copy is removed from where it was', async (_row, _label, to) => {
      const { order, till, events } = await draftsSwapped(to);
      await act(async () => { await till.result.current.complete(); });
      expect(till.result.current.stage.kind).toBe('receipt');
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      expect(await db.pos_orders.find().exec()).toHaveLength(1);
      expect(events).toEqual([]);
    });

    it.each(['none', 'another'] as const)('RN80 finished like that (%s) with a removal that fails, the copy is off the list, and the next till removes it', async to => {
      const { order, till } = await draftsSwapped(to), { removal, end } = failRemovals();
      try {
        await act(async () => { await till.result.current.complete(); });
        await waitFor(() => expect(removal).toHaveBeenCalled());
        await act(async () => { till.unmount(); });
      } finally { end(); }
      expect(await data(order.id)).toBeDefined();
      expect(await listed()).toEqual([]);
      renderSale(off);
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
    });

    it.each([['is removed', false], ['is off the list when its removal fails', true]])('RN81 left with New sale while the app passes no drafts, the copy %s', async (_label, fails) => {
      const { order, till } = await lastPaymentGone();
      till.rerender({ ...off, drafts: undefined });
      if (!fails) {
        act(() => { expect(till.result.current.newSale()).toBeNull(); });
        await waitFor(async () => expect(await data(order.id)).toBeUndefined());
        return;
      }
      const { removal, end } = failRemovals();
      try {
        act(() => { expect(till.result.current.newSale()).toBeNull(); });
        await waitFor(() => expect(removal).toHaveBeenCalled());
        await act(async () => { till.unmount(); });
      } finally { end(); }
      expect(await data(order.id)).toBeDefined();
      expect(await listed()).toEqual([]);
    });

    it('RN82 the check waits for a completion an earlier till still runs, and removes the copy after it', async () => {
      const order = await parked([half]);
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      // The save fails after the order is stored, so the till that left never removes the copy itself.
      const first = renderSale({ ...off, orders: undefined, onSaleCompleted: async stored => { await saveOrder(stored); await gate; throw new Error('printer gone'); } });
      expect(await resume(first, order.id)).toBeNull();
      act(() => { expect(first.result.current.addTender({ method: 'cash', amountMinor: 600 })).toEqual(expect.any(String)); });
      let done!: Promise<void>;
      act(() => { done = first.result.current.complete(); });
      await waitFor(async () => expect(await db.pos_orders.find().exec()).toHaveLength(1));
      await act(async () => { first.unmount(); });
      try {
        const impatient = renderSale({ ...off, saveTimeoutMs: 10 }); // its wait ends first: it leaves the copy alone
        await settle();
        expect(await data(order.id)).toBeDefined();
        impatient.unmount();
        renderSale(off);
        await settle();
        expect(await data(order.id)).toBeDefined();
      } finally { release(); }
      await act(async () => { await done; });
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
    });

    /** A manager approves the discard of the copy; `givenBack` is the payment whose cash the customer got back. Returns the stored data. */
    async function discardCopy(id: string, givenBack?: Payment) {
      const doc = await db.pos_drafts.findOne(id).exec();
      await doc!.incrementalPatch({ data: stampDiscarded(doc!.toJSON().data, { at: late, sessionId: 's1', approvedBy: 'manager', reason: 'Customer left',
        ...(givenBack ? { cash: { givenBackMinor: givenBack.amountMinor, keptMinor: 0 } } : {}) }, givenBack && new Set([givenBack.id])) });
      return data(id);
    }

    it('RN84 the record of an approved discard stays, though an order holds every payment of the copy', async () => {
      const order = await openCopy([half]);
      await saveOrder(finishedBy(order));
      const before = await discardCopy(order.id);
      expect(JSON.parse(before)).toMatchObject({ open: { at: early }, discarded: { approvedBy: 'manager', reason: 'Customer left' } });
      renderSale(off);
      await settle();
      expect(await data(order.id)).toBe(before);
    });

    it('RN85 the record of an approved discard stays with the cash that was given back', async () => {
      const order = await openCopy([half, unheld]);
      await saveOrder(finishedBy(order));
      const before = await discardCopy(order.id, unheld);
      expect(JSON.parse(before)).toMatchObject({ open: { at: early }, discarded: { cash: { givenBackMinor: 200, keptMinor: 0 } },
        payments: [{ id: half.id, status: 'captured' }, { id: unheld.id, status: 'voided' }] });
      renderSale(off);
      await settle();
      expect(await data(order.id)).toBe(before);
    });

    /** An open copy with 4.00 on it and an amount entered but never completed, and the order that finished the sale with 4.00 and 6.00. */
    async function enteredCopy({ id, amountMinor }: Payment, store = false) {
      const order = await openCopy([half], store);
      const enteredPayment: EnteredPayment = { paymentId: id, registerId: 'register-1', method: 'cash', amountMinor, at: late };
      await writeOrderDraft(db.pos_drafts, order, undefined, { parkedBy, open: { at: early }, enteredPayment });
      await saveOrder(finishedBy(order));
      return { id: order.id, before: await data(order.id) };
    }

    it('RN86 a copy with an entered amount the finished order does not hold stays', async () => {
      const { id, before } = await enteredCopy(unheld);
      renderSale(off);
      await settle();
      expect(await data(id)).toBe(before);
      expect(await listed()).toEqual([id]);
    });

    it('RN87 a copy whose entered amount is a payment of the finished order is removed', async () => {
      const { id, before } = await enteredCopy(rest);
      expect(JSON.parse(before).enteredPayment).toMatchObject({ paymentId: rest.id, amountMinor: 600 });
      renderSale(off);
      await waitFor(async () => expect(await data(id)).toBeUndefined());
    });

    it('RN88 a copy this page already left is removed though no order holds its sale', async () => {
      const order = await openCopy([half]);
      markLeft(db.pos_drafts, order.id);
      expect(await listed()).toEqual([]);
      renderSale(off);
      await waitFor(async () => expect(await data(order.id)).toBeUndefined());
      expect(await db.pos_orders.find().exec()).toEqual([]);
    });

    it('RN89 the open copy of a store order does not open when the orders cannot be read', async () => {
      const order = await openCopy([half], true), before = await data(order.id), till = renderSale(off);
      await settle(); // the check has read the orders: the next read is resume()'s
      await saveOrder(finishedBy(order));
      const read = vi.spyOn(db.pos_orders.storageInstance, 'query').mockRejectedValueOnce(new Error('disk gone'));
      expect(await resume(till, order.id)).toBe(PARKED_SALE_UNCHECKED);
      expect(read).toHaveBeenCalledOnce();
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBe(before);
    });

    // #3630 item 3: 2.00 on a card that the order which finished the store order does not hold.
    const readerTaken = { ...unheld, ...capturedCard, amountMinor: 200 };
    const readerPending = { ...pendingCard, id: '0190b3f5-7c1e-7a10-8a2b-3c4d5e6f7a93', amountMinor: 200, sessionId: 's1' };
    /** A till resumes the open copy of a finished store order that holds these payments: nothing opens, and the copy stays as it was, listed. */
    async function refusedWith(sentence: string, payments: Payment[], stored?: Payment[]) {
      const order = await openCopy(payments, true), before = await data(order.id);
      await saveOrder(finishedBy(order, stored));
      const till = renderSale(off);
      await settle();
      expect(await resume(till, order.id)).toBe(sentence);
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(order.id)).toBe(before);
      expect(await listed()).toEqual([order.id]);
    }

    it('RN90 the copy of a finished store order with a reader payment the till can not void says so', async () => {
      expect(tillCanVoidLeg(readerTaken)).toBe(false);
      await refusedWith(SALE_FINISHED_ELSEWHERE_STORE_ORDER, [half, readerTaken]);
    });

    it.each([
      ['the till can void', readerPending, true],
      ['the till can not void', { ...readerPending, status: 'authorized' as const }, false],
    ])('RN91 a payment in motion that %s, not in the finished order, keeps the old answer', async (_label, leg, voidable) => {
      expect(tillCanVoidLeg(leg)).toBe(voidable);
      await refusedWith(PARKED_SALE_UNCHECKED, [half, leg]);
    });

    it('RN92 a captured and a pending payment, neither in the finished order, keep the old answer', async () => {
      await refusedWith(PARKED_SALE_UNCHECKED, [half, unheld, readerPending]);
    });

    it('RN93 an entered amount alone, not in the finished order, keeps the old answer', async () => {
      const { id, before } = await enteredCopy(unheld, true), till = renderSale(off);
      await settle();
      expect(await resume(till, id)).toBe(PARKED_SALE_UNCHECKED);
      expect(till.result.current.order.payments).toEqual([]);
      expect(await data(id)).toBe(before);
    });

    it('RN94 a captured payment the finished order lacks and one in motion that it holds keep the old answer', async () => {
      const moving = { ...readerPending, amountMinor: 600 };
      await refusedWith(PARKED_SALE_UNCHECKED, [half, unheld, moving], [half, { ...moving, status: 'captured' }]);
    });
  });
});
