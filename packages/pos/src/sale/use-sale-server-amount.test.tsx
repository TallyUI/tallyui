import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { createOrderBuilder, type Payment } from '../order';
import { orderDraftSchema, writeOrderDraft } from '../order/order-drafts';
import { createPaymentDriverRegistry, type PaymentDriver } from '../payment-driver';
import { posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { closingByRegister } from '../register/closing';
import { registerFactsLogger } from '../register/facts';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { REGISTER_CLOSING, RESTART_AMOUNT_NOT_RECORDED, RESTART_RELEASE_NOT_RECORDED, SALE_SAVING, SERVER_AMOUNT_OVER, SERVER_LEG_BEFORE_UPDATE, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const registerId = 'register-1', at = '2026-12-17T10:00:00.000Z';
const card = { method: 'external', methodId: 'card', captureMode: 'server', status: 'captured', amountMinor: 1000, paymentIntentId: 'pi_1' } as const;
const cash = { method: 'cash', status: 'captured', amountMinor: 500, tenderedMinor: 500, changeMinor: 0 } as const;
const method = { ...paymentMethodOf('external'), capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
const driver = {
  provider: 'stripe_terminal', capabilities: { discovery: 'harness', cancel: 'app', refund: false },
  availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} },
  collect: vi.fn<PaymentDriver['collect']>(), settle: vi.fn<NonNullable<PaymentDriver['settle']>>(),
} satisfies PaymentDriver;
const amountFact = 'register.restart-leg-amount-changed', releaseFact = 'register.restart-leg-released';
const warn: LogEntry[] = [], facts = () => warn.map(entry => entry.data?.context);
const confirm = { serverAmountDiffers: true } as const;
let db: RxDatabase;

beforeEach(async () => {
  db = await createRxDatabase({ name: `serveramount${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  await db.register_sessions.insert({ id: 's1', register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
  driver.collect.mockReset(); driver.settle.mockReset(); warn.length = 0;
  registerFactsLogger.addSink({ id: 'server-amount', levels: ['warn'], write: entry => warn.push(entry) });
});
afterEach(async () => {
  registerFactsLogger.removeSink('server-amount'); registerFactsLogger.removeSink('at-write');
  closingByRegister.delete(registerId);
  cleanup(); await db.remove();
});

function renderSale(sessions: RegisterSessionCollection = db.register_sessions, option = true) {
  const session = { id: 's1', sessions };
  const drivers = createPaymentDriverRegistry(); drivers.register(driver);
  return renderHook((props: { session: typeof session }) => useSale(pricing, { ...props, registerId, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 },
    ...(option && { restartLookup: { drivers, methods: [method] } }),
    drafts: db.pos_drafts, orders: db.pos_orders, onSaleCompleted: async order => { await db.pos_orders.insert(order); } }),
  { initialProps: { session }, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider> });
}
async function seed(legs: Payment[]) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 1500, currency: 'EUR' } });
  for (const leg of legs) builder.addPayment({ ...leg, sessionId: 's1', takenAt: at });
  await writeOrderDraft(db.pos_drafts, builder.getSnapshot(), undefined, { live: { sessionId: 's1', registerId, at } });
}
async function restored(cashLeg: Omit<Payment, 'id'> | null = cash, cardLeg: Omit<Payment, 'id'> & { id?: string } = card, sessions?: RegisterSessionCollection, option = true) {
  const cardId = cardLeg.id ?? uuidv7(), cashId = uuidv7();
  await seed([{ ...cardLeg, id: cardId }, ...(cashLeg ? [{ ...cashLeg, id: cashId }] : [])]);
  const { result, rerender } = renderSale(sessions, option);
  await waitFor(() => expect(result.current.restored).not.toBeNull());
  const check = (amountMinor: number | null) => {
    driver.settle.mockResolvedValue({ outcome: 'captured', amountMinor, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
    return act(() => result.current.settleTerminalLeg({ legId: cardId, method, transport: 'network', driver }));
  };
  const expectCard = (amountMinor: number, status: string, inRecheck: boolean) => {
    expect(result.current.order.payments[0]).toMatchObject({ id: cardId, amountMinor, status });
    expect(result.current.restartLegs.recheck).toEqual(inRecheck ? [cardId] : []);
  };
  return { cardId, cashId, result, rerender, check, expectCard, release: () => act(() => result.current.releaseUncheckedLeg(cardId, confirm)) };
}
async function stored(): Promise<PosOrder[]> { return (await db.pos_orders.find().exec()).map((doc: { toJSON(): PosOrder }) => doc.toJSON()); }
async function blocked() {
  const sale = await restored();
  const stage = sale.result.current.stage;
  expect(await sale.check(1200)).toMatchObject({ outcome: 'captured' });
  sale.expectCard(1200, 'captured', false);
  await act(() => sale.result.current.complete());
  expect(sale.result.current.error).toBe(SERVER_AMOUNT_OVER);
  expect(sale.result.current.stage).toEqual(stage);
  expect(await stored()).toEqual([]);
  return sale;
}
async function closedSession() {
  const find = vi.fn(), findOne = vi.fn(), findDocumentsById = vi.fn();
  const sessions = { find, findOne, storageInstance: { findDocumentsById } } as unknown as RegisterSessionCollection;
  const sale = await restored(cash, card, sessions);
  sale.rerender({ session: { id: 's2', sessions } });
  expect(await sale.check(1200)).toMatchObject({ outcome: 'captured' });
  return { ...sale, expectNoSessionCalls: () => { for (const method of [find, findOne, findDocumentsById]) expect(method).not.toHaveBeenCalled(); } };
}
function failWrite() {
  registerFactsLogger.addSink({ id: 'at-write', levels: ['warn'], write: () => { throw new Error('sink down'); } });
}

it.each([['A1', 1000], ['A2', null]] as const)('%s: confirms the old amount for a server answer of %s', async (_row, amount) => {
  const { check, expectCard } = await restored();
  expect(await check(amount)).toMatchObject({ outcome: 'captured' });
  expectCard(1000, 'captured', false);
  expect(facts()).toEqual([]);
});

it('A3: a smaller capture leaves money due and reduces the register count', async () => {
  const { check, expectCard, cardId, result } = await restored();
  expect(await check(800)).toMatchObject({ outcome: 'captured' });
  expect(facts()).toEqual([{ type: amountFact, oldAmountMinor: 1000, serverAmountMinor: 800, legId: cardId,
    orderId: result.current.order.id, currency: 'EUR', legSessionId: 's1', sessionId: 's1', registerId }]);
  expectCard(800, 'captured', false);
  expect(result.current.order.balanceDueMinor).toBe(200);
  expect(result.current.registerView().takenLegs.reduce((sum, leg) => sum + leg.amountMinor, 0)).toBe(1300);
});
it('A4: a larger capture blocks completion without storing the sale', async () => { await blocked(); });
it('A5: an unrecorded amount change remains in recheck at the old amount', async () => {
  const { check, expectCard, result } = await restored();
  failWrite();
  expect(await check(800)).toMatchObject({ outcome: 'unrecorded', failureReason: 'fact_unrecorded' });
  expect(result.current.error).toBe(RESTART_AMOUNT_NOT_RECORDED);
  expectCard(1000, 'captured', true);
});
it('A6: the fact sink reads the old leg amount during the write', async () => {
  const { result, check } = await restored(), seen: number[] = [];
  registerFactsLogger.addSink({ id: 'at-write', levels: ['warn'], write: () => { seen.push(result.current.order.payments[0].amountMinor); } });
  await check(1200);
  expect(seen).toEqual([1000]);
});
it.each([0, -5, 12.5, Number.NaN])('A7: invalid amount %s leaves the leg in recheck without a fact', async amount => {
  const { check, expectCard } = await restored();
  expect(await check(amount)).toMatchObject({ outcome: 'held', failureReason: 'invalid_amount' });
  expectCard(1000, 'captured', true);
  expect(facts()).toEqual([]);
});
it('A8: closing refuses an amount change without a fact', async () => {
  const { result, expectCard, check } = await restored();
  closingByRegister.set(registerId, new Map([[db, Promise.resolve() as never]]));
  expect(await check(1200)).toMatchObject({ outcome: 'held', failureReason: 'register_closing' });
  expect(result.current.error).toBe(REGISTER_CLOSING);
  expectCard(1000, 'captured', true);
  expect(facts()).toEqual([]);
});
it('A9: the amount change names both sessions without looking them up', async () => {
  const { expectCard, expectNoSessionCalls } = await closedSession();
  expect(facts()).toMatchObject([{ type: amountFact, legSessionId: 's1', sessionId: 's2' }]);
  expectCard(1200, 'captured', false);
  expectNoSessionCalls();
});
it('A10: replacing the cash leg clears the block without releasing the card', async () => {
  const { cashId, result } = await blocked();
  expect(await act(() => result.current.voidTender(cashId))).toBe(true);
  expect(result.current.order.balanceDueMinor).toBe(300);
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 300 })).toEqual(expect.any(String)); });
  await act(() => result.current.complete());
  expect(await stored()).toMatchObject([{ payments: [{ method: 'external', amountMinor: 1200 }, { method: 'cash', amountMinor: 300, tenderedMinor: 300 }] }]);
  expect(facts()).toMatchObject([{ type: amountFact }]);
});
it.each([
  ['cash only', [[1500, 2000, 500]], 500], ['equal card then cash', [[1000, undefined, undefined], [500, 1000, 500]], 500],
  ['seeded gross cash', [[1000, undefined, undefined], [500, 700, 200]], 200],
] as const)('A11: ordinary change is preserved for %s', async (scenario, amounts, change) => {
  const result = await (async () => {
    if (scenario === 'cash only') {
      const { result } = renderSale();
      act(() => { result.current.addCustomLine({ name: 'Item', priceMinor: 1500, taxStatus: 'none' }); });
      act(() => { result.current.addTender({ method: 'cash', amountMinor: 2000 }); });
      return result;
    }
    const { result, check } = await restored(scenario === 'seeded gross cash' ? { method: 'cash', amountMinor: 700 } : null);
    await check(1000);
    if (scenario === 'equal card then cash') act(() => { result.current.addTender({ method: 'cash', amountMinor: 1000 }); });
    return result;
  })();
  await act(() => result.current.complete());
  expect(result.current.error).toBeNull();
  const [order] = await stored();
  expect(order.payments.map(leg => [leg.amountMinor, leg.tenderedMinor, leg.changeMinor])).toEqual(amounts);
  expect(order.payments.reduce((sum, leg) => sum + (leg.changeMinor ?? 0), 0)).toBe(change);
});
it('A12: captured release records both amounts and does not contact the driver', async () => {
  const { release, expectCard, result, cardId } = await blocked();
  expect(await release()).toBe(true);
  expect(facts()).toEqual([expect.objectContaining({ type: amountFact }), { type: releaseFact, orderId: result.current.order.id, legId: cardId,
    sessionId: 's1', registerId, legStatus: 'captured', amountMinor: 1200, tillAmountMinor: 1000, serverAmountMinor: 1200, paymentIntentId: 'pi_1', currency: 'EUR', legSessionId: 's1' }]);
  expectCard(1200, 'voided', false);
  expect(driver.collect).not.toHaveBeenCalled(); expect(driver.settle).toHaveBeenCalledTimes(1);
});
it('A13: unrecorded release leaves the card captured', async () => {
  const { release, expectCard, result } = await blocked();
  failWrite();
  expect(await release()).toBe(false);
  expect(result.current.error).toBe(RESTART_RELEASE_NOT_RECORDED);
  expectCard(1200, 'captured', false);
});
it.each(['inactive gate', 'no charge found', 'unknown leg', 'missing confirmation', 'wrong confirmation'] as const)('A14: refuses %s without a release fact', async scenario => {
  const unknown = scenario === 'unknown leg', inactive = scenario === 'inactive gate';
  const { result, check, cardId, expectCard } = await restored(cash, unknown ? { ...card, status: 'pending', paymentIntentId: undefined } : card);
  if (unknown) expect(result.current.restartLegs.unknown).toEqual([cardId]);
  else await check(inactive ? 1000 : 1200);
  const before = facts();
  const confirmation = scenario === 'no charge found' ? { noChargeFound: true } as const : scenario === 'missing confirmation' ? undefined
    : scenario === 'wrong confirmation' ? { serverAmountDiffers: false } : confirm;
  expect(await act(() => result.current.releaseUncheckedLeg(cardId, confirmation as Parameters<typeof result.current.releaseUncheckedLeg>[1]))).toBe(false);
  expect(facts()).toEqual(before);
  expectCard(unknown || inactive ? 1000 : 1200, unknown ? 'pending' : 'captured', false);
});
it('A15: release names the original session without looking it up', async () => {
  const { release, expectCard, expectNoSessionCalls } = await closedSession();
  expect(await release()).toBe(true);
  expect(facts()).toMatchObject([{ type: amountFact }, { type: releaseFact, legSessionId: 's1', sessionId: 's2' }]);
  expectCard(1200, 'voided', false);
  expectNoSessionCalls();
});
it('A16: release after park and resume omits the forgotten till amount', async () => {
  const { result, release, expectCard } = await blocked(), id = result.current.order.id;
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
  expectCard(1200, 'captured', false);
  expect(await release()).toBe(true);
  expect(facts()).toMatchObject([{ type: amountFact }, { type: releaseFact, amountMinor: 1200, serverAmountMinor: 1200 }]);
  expect(facts()[1]).not.toHaveProperty('tillAmountMinor');
  expect(driver.settle).toHaveBeenCalledTimes(1);
});
it.each(['saving', 'closing'] as const)('A17: refuses release while %s without a fact', async reason => {
  const { result, cardId, release } = await blocked();
  if (reason === 'saving') {
    let parking!: ReturnType<typeof result.current.park>;
    act(() => {
      parking = result.current.park();
      expect(result.current.releaseUncheckedLeg(cardId, confirm)).toBe(false);
    });
    expect(result.current.error).toBe(SALE_SAVING);
    await act(() => parking);
  } else {
    closingByRegister.set(registerId, new Map([[db, Promise.resolve() as never]]));
    expect(await release()).toBe(false);
    expect(result.current.error).toBe(REGISTER_CLOSING);
  }
  expect(facts()).toMatchObject([{ type: amountFact }]);
});
it('A18: a voided cash leg cannot hide an over-capture or prevent its release', async () => {
  const { result, cashId, check, release } = await restored({ method: 'cash', amountMinor: 500 });
  await check(1700);
  expect(await act(() => result.current.voidTender(cashId))).toBe(true);
  await act(() => result.current.complete());
  expect(result.current.error).toBe(SERVER_AMOUNT_OVER);
  expect(await stored()).toEqual([]);
  expect(await release()).toBe(true);
});

it('A19: without restart lookup a recheck confirms the leg without changing its amount', async () => {
  const { result, cardId, check, expectCard } = await restored(null, { ...card, amountMinor: 1500 }, undefined, false);
  expect(await check(1200)).toMatchObject({ outcome: 'captured' });
  expectCard(1500, 'captured', false); expect(facts()).toEqual([]);
  expect(result.current.restartRelease(cardId)).toBeNull();
});

it('A20: a legacy over-capture keeps the pre-update refusal and can be voided', async () => {
  const { result, check } = await restored(null, { ...card, id: 'leg-0', amountMinor: 1500 });
  expect(await check(1600)).toMatchObject({ outcome: 'captured' });
  await act(() => result.current.complete());
  expect(result.current.error).toBe(SERVER_LEG_BEFORE_UPDATE);
  expect(result.current.restartRelease('leg-0')).toBeNull(); expect(result.current.voidRefusal('leg-0')).toBeUndefined();
});

it('A21: a one-unit card over-capture with no cash blocks completion and offers release', async () => {
  const { result, cardId, check } = await restored(null, { ...card, amountMinor: 1500 });
  expect(await check(1501)).toMatchObject({ outcome: 'captured' });
  await act(() => result.current.complete());
  expect(result.current.error).toBe(SERVER_AMOUNT_OVER);
  expect(result.current.restartRelease(cardId)).toBe('server_amount_differs');
});

it('A22: the amount change is specific to the changed leg and forgotten on park and resume', async () => {
  const { result, check, cardId, cashId } = await restored(), id = result.current.order.id;
  expect(await check(800)).toMatchObject({ outcome: 'captured' });
  expect(result.current.restartAmountChange(cardId)).toEqual({ tillMinor: 1000, serverMinor: 800 });
  expect(result.current.restartAmountChange(cashId)).toBeNull();
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
  expect(result.current.restartAmountChange(cardId)).toBeNull();
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  const fresh = await restored();
  expect(await fresh.check(1000)).toMatchObject({ outcome: 'captured' });
  expect(fresh.result.current.restartAmountChange(fresh.cardId)).toBeNull();
});
