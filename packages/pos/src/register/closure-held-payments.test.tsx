import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { paymentMethodOf, type OrderCreateEnvelope, type PaymentMethodDescriptor, type RegisterClosureSubmitPayload, type ServerTerminalClient } from '@tallyui/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, PARKED_DISCARD_NEEDS_APPROVAL, useParkedSales } from '../order';
import { couponPricingBasis } from '../order/order-builder';
import { sessionTakenLegs, stampDiscarded } from '../order/order-drafts';
import type { Payment } from '../order/types';
import { createOrderOutbox } from '../outbox/order-outbox';
import { createServerTerminalDriver } from '../payment-driver/server-terminal-driver';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { useSale } from '../sale/use-sale';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { registerCommandCollection } from './register-commands';
import { ensureRegister, markCommandsSince } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { closeSession, openSession } from './session-store';
import { RegisterApprovalRequiredError, useRegisterSession, type UseRegisterSessionOptions } from './use-register-session';

const registerId = 'register', storeKey = 'store', at = '2026-12-24T10:00:00.000Z';
const settings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const capabilities = { orderCreate: 17, register: 7 };
const counted = { cash: 1700 };
let db: RxDatabase, sessionId: string;
beforeEach(async () => {
  db = await createRxDatabase({ name: 'held' + Math.random().toString(36).slice(2),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ sessions: registerSessionCreator(), movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, commands: registerCommandCollection(), drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  await ensureRegister(db.sessions, 'web');
  sessionId = (await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: 1100, countedFloatMinor: 1100,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 } })).id;
});
afterEach(async () => { cleanup(); await db.remove(); });

const cash = { id: 'p', method: 'cash', amountMinor: 600, takenAt: at } as const;
const card = { id: 'q', method: 'external', methodId: 'visa', amountMinor: 400, takenAt: at } as const;
const row = ({ id, method, amountMinor }: Pick<Payment, 'id' | 'method' | 'amountMinor'>) => ({ clientPaymentId: id, method, amountMinor });
const taken = (payment: Payment) => ({ ...payment, sessionId });
const park = (payments: unknown[], extra = {}, id = 'park') =>
  db.drafts.insert({ id, data: JSON.stringify({ currency: 'EUR', payments, ...extra }) });
const refusal = { code: 'unknown_variant', message: 'Refused' };
function order(payments: PosOrder['payments'], overrides: Partial<PosOrder> = {}) {
  const total = payments.reduce((sum, p) => sum + p.amountMinor, 0);
  return db.pos_orders.insert({
    id: 'sale', saleId: 'sale', currency: 'EUR', createdAt: at, updatedAt: at, sessionId,
    lines: [], payments, customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: total, discountMinor: 0, taxMinor: 0, totalMinor: total, commandId: 'sale', syncStatus: 'rejected', ...overrides,
  } satisfies PosOrder);
}

async function register(overrides: Partial<UseRegisterSessionOptions> = {}) {
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.sessions, movements: db.movements, closures: db.closures, orders: db.pos_orders, commands: db.commands,
    register: db.sessions, drafts: db.drafts, liveSale: null, currency: 'EUR', capabilities,
    storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, ...overrides,
  }));
  await waitFor(() => expect(result.current.session?.id).toBe(sessionId));
  return result;
}
type Register = Awaited<ReturnType<typeof register>>;
async function queued(id: string): Promise<RegisterClosureSubmitPayload> {
  const read = () => db.commands.findOne(`closure.submit:${id}`).exec();
  await waitFor(async () => expect((await read())?.version).toBe(7));
  return (await read()).toMutableJSON().payload;
}
async function close(result: Register, input: Parameters<Register['current']['actions']['closeSession']>[0] = { counted }) {
  const id = result.current.session!.id;
  await act(async () => { await result.current.actions.closeSession(input); });
  const payload = await queued(id);
  expect((await db.closures.findOne(id).exec()).toJSON().breakdowns.held_payments).toStrictEqual(payload.heldPayments);
  return payload;
}
async function check(held: ReturnType<typeof row>[], expected: Record<string, number>, legs: Payment[] = []) {
  const result = await register({ liveSale: () => ({ saleId: legs.some(leg => leg.reopened) ? 'sale' : 'live', takenLegs: sessionTakenLegs(legs), saving: false }) });
  const payload = await close(result);
  expect(payload.heldPayments).toStrictEqual(held);
  expect(payload.tillExpected).toEqual(expected);
  return payload;
}

it('A1 parked cash', async () => {
  await park([taken(cash)]);
  await check([row(cash)], counted);
});
it('A2 parked external uses its drawer key', async () => {
  await park([taken(card)]);
  await check([row(card)], { cash: 1100, external: 400 });
});
it('A3 live cash', async () => {
  await check([row(cash)], counted, [taken(cash)]);
});
it('A4 discarded parked cash still counts', async () => {
  await park([taken(cash)], { discarded: { at, approvedBy: 'manager', sessionId } });
  await check([row(cash)], counted);
});
it('A5 parked cash from a different session', async () => {
  await park([{ ...cash, sessionId: 'old' }]);
  await check([], { cash: 1100 });
});
it('A6 finished order carries its own payment', async () => {
  await order([cash], { syncStatus: 'pending' });
  await check([], counted);
});
it.each([['A7', false], ['A8', true]] as const)('%s parked copy with extra payment %s', async (_, more) => {
  await order([cash], { syncStatus: 'applied' });
  await park([taken(cash), ...(more ? [taken(card)] : [])], {}, 'sale');
  await check(more ? [row(card)] : [], more ? { cash: 1700, external: 400 } : counted);
});
it('A9 parked foreign currency', async () => {
  await park([taken(cash)], { currency: 'USD' });
  await check([], { cash: 1100 });
});
it('A10 reader payments that were never captured', async () => {
  await park(['pending', 'failed', 'voided'].map(status => ({ ...taken(card), captureMode: 'server', id: status, status })));
  await check([], { cash: 1100 });
});
it.each([['A11', false], ['A26', true]] as const)('%s reopened copy with extra payment %s', async (_, more) => {
  await order([cash], { reopenedAt: at });
  const copy = { ...taken(cash), reopened: true as const };
  await check(more ? [row(card), row(cash)] : [row(cash)], more ? { cash: 1700, external: 400 } : counted,
    [copy, ...(more ? [taken(card)] : [])]);
});
it('A12 sale order, then live sale, then refused orders', async () => {
  const live = { ...cash, id: 'live' }, first = { ...card, id: 'a' }, last = { ...cash, id: 'b' };
  await park([taken(card), taken(cash)]);
  await order([first]);
  await order([last], { id: 'second', saleId: 'second' });
  await check([card, cash, live, first, last].map(row), { cash: 2900, external: 800 }, [taken(live)]);
});
it('A13 nothing held', async () => { await check([], { cash: 1100 }); });
it('A14 an entered payment was never taken', async () => {
  await park([], { enteredPayment: { paymentId: 'p', method: 'cash', amountMinor: 600, at } });
  await check([], { cash: 1100 });
});
it('A15 refused sale with two payments', async () => {
  await order([cash, card], { error: refusal });
  await check([row(cash), row(card)], { cash: 1700, external: 400 });
});
it.each(['pending', 'applied'] as const)('A16 refused order replaced by a %s successor', async syncStatus => {
  await order([cash, card]);
  await order([cash, card], { id: 'next', syncStatus });
  await check([], { cash: 1700, external: 400 });
});
it('A17 pending with an error is still on the way', async () => {
  await order([cash], { syncStatus: 'pending', error: refusal });
  expect((await check([], counted)).unsyncedCount).toBe(1);
});
it('A18 applied order', async () => {
  await order([cash], { syncStatus: 'applied' });
  await check([], counted);
});
it('A19 the store recorded only the first payment', async () => {
  await order([cash, card], { error: { ...refusal, data: { orderId: 'store', recorded: 1 } } });
  await check([row(card)], { cash: 1700, external: 400 });
});
it('A20 refused update leaves out earlier store money', async () => {
  await order([{ ...card, storePaymentId: 'store-p' }, cash], { storeOrderId: 'store' });
  await check([row(cash)], counted);
});
it('A21 page cash already belongs to the store', async () => {
  await order([{ ...cash, storePaymentId: 'store-p', orderPayAttemptId: 'page' }]);
  await check([], counted);
});
it('A28 a late sale already stored is in neither list', async () => {
  await order([cash], { sessionId: undefined, lateSessionId: sessionId, syncStatus: 'pending' });
  expect((await check([], { cash: 1100 })).orderIds).toStrictEqual([]);
});
const paidBack = { ...cash, amountMinor: 0, paidBackMinor: 600, paidBackKind: 'cash_returned' } as const;
it('A22 admin rejections, settled and paid-back sales count nowhere', async () => {
  await order([cash], { error: { code: 'platform_error', message: 'Rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } });
  await order([card], { id: 'settled', saleId: 'settled', storeSettlement: { kind: 'cancel', state: 'done', attemptId: 'cancel', at } });
  await order([paidBack], { id: 'back', saleId: 'back' });
  await check([], { cash: 1100 });
});
it('A23 refused sale with an earlier payment', async () => {
  await order([{ ...card, sessionId: 'old' }, { ...cash, sessionId }]);
  await check([row(cash)], counted);
});
it('A24 paid back to zero on a refused sale', async () => {
  await order([paidBack, card]);
  await check([row(card)], { cash: 1100, external: 400 });
});
it('A27 the recorded payment skips a payment paid back to zero', async () => {
  await order([{ ...paidBack, id: 'back' }, card, cash], { error: { ...refusal, data: { orderId: 'store', recorded: 1 } } });
  await check([row(cash)], { cash: 1700, external: 400 });
});

const approved = { counted, approvedBy: 'mgr' };
async function refuses(result: Register, approvedHeldPayments: ReturnType<typeof row>[], approvedVariance?: Record<string, number>) {
  const session = () => db.sessions.findOne(sessionId).exec();
  const before = (await session()).toJSON();
  expect(before.status).toBe('open');
  await expect(result.current.actions.closeSession({ ...approved, approvedHeldPayments, approvedVariance }))
    .rejects.toBeInstanceOf(RegisterApprovalRequiredError);
  expect((await session()).toJSON()).toStrictEqual(before);
  expect(await db.closures.count().exec()).toBe(0);
  expect(await db.commands.findOne(`closure.submit:${sessionId}`).exec()).toBeNull();
}
it('D1 the approval and the following closure use the same held payments', async () => {
  await park([taken(cash)]);
  await order([card]);
  const result = await register({ liveSale: () => ({ saving: false, takenLegs: [taken({ ...cash, id: 'live' })] }) });
  const input = await result.current.actions.closureApprovalInput(counted);
  expect(input).toStrictEqual({ variance: { cash: -600 }, heldPayments: [row(cash), { ...row(cash), clientPaymentId: 'live' }, row(card)] });
  expect((await close(result, { ...approved, approvedHeldPayments: input.heldPayments, approvedVariance: input.variance })).heldPayments)
    .toStrictEqual(input.heldPayments);
});
it.each([6, 5, undefined])('D2 contract %s gives only variance', async version => {
  await park([taken(cash)]);
  const result = await register({ capabilities: version ? { ...capabilities, register: version } : undefined });
  expect(await result.current.actions.closureApprovalInput(counted)).toStrictEqual({ variance: { cash: 0 } });
});
it('D3 approval with nothing held', async () => {
  const result = await register();
  expect(await result.current.actions.closureApprovalInput(counted)).toStrictEqual({ variance: { cash: 600 }, heldPayments: [] });
});
it.each(['bad id', 'duplicate'])('D4 omits an unsendable list with %s', async reason => {
  await park([taken(cash), taken({ ...card, id: reason === 'bad id' ? 'p'.repeat(65) : cash.id })]);
  const result = await register();
  expect(await result.current.actions.closureApprovalInput(counted)).toStrictEqual({ variance: { cash: 0 } });
});
it('D5 matching payments in reverse order close', async () => {
  await park([taken(cash), taken(card)]);
  expect((await close(await register(), { ...approved, approvedHeldPayments: [row(card), row(cash)] })).heldPayments)
    .toEqual([row(cash), row(card)]);
});
it('D6 finishing parked cash invalidates approval at unchanged variance', async () => {
  const draft = await park([taken(cash)]);
  const result = await register();
  const before = await result.current.actions.closureVariance(counted);
  const input = await result.current.actions.closureApprovalInput(counted);
  await draft.remove();
  await order([cash], { syncStatus: 'pending' });
  expect(await result.current.actions.closureVariance(counted)).toEqual(before);
  await refuses(result, input.heldPayments!, input.variance);
});
it('D6b pending becomes refused at unchanged variance', async () => {
  const sale = await order([cash], { syncStatus: 'pending' });
  const result = await register();
  const input = await result.current.actions.closureApprovalInput(counted);
  await sale.incrementalPatch({ syncStatus: 'rejected', error: refusal });
  expect(await result.current.actions.closureVariance(counted)).toEqual(input.variance);
  await refuses(result, input.heldPayments!, input.variance);
});
it('D7 movement offsets a changed held amount', async () => {
  const draft = await park([taken(cash)]);
  const result = await register();
  const before = await result.current.actions.closureVariance(counted);
  const input = await result.current.actions.closureApprovalInput(counted);
  await draft.incrementalPatch({ data: JSON.stringify({ payments: [taken({ ...cash, amountMinor: 500 })] }) });
  await act(async () => { await result.current.actions.recordMovement({ type: 'paid_in', amountMinor: 100, reason: 'Extra' }); });
  expect(await result.current.actions.closureVariance(counted)).toEqual(before);
  await refuses(result, input.heldPayments!, input.variance);
});
it.each([6, 7])('D8 an unknown fresh list at contract %i cannot match an approved empty list', async version => {
  if (version === 7) await park([taken({ ...cash, id: 'p'.repeat(65) })]);
  await refuses(await register({ capabilities: { ...capabilities, register: version } }), []);
});
it('D9 checks the method and id without approvedVariance', async () => {
  await park([taken(cash)]);
  const result = await register();
  await refuses(result, [{ ...row(cash), method: 'external' }]);
  await refuses(result, [{ ...row(cash), clientPaymentId: 'other' }]);
});
it('D10 no approved list still closes on matching variance', async () => {
  await park([taken(cash)]);
  await close(await register(), { ...approved, approvedVariance: { cash: 0 } });
});
it('D11 resumes a stored close without checking the approved list', async () => {
  await markCommandsSince(db.sessions, storeKey, registerId, at); // else a session closed before the till first ran is not sent
  await closeSession(db.sessions, sessionId, { counted });
  await close(await register(), { ...approved, approvedHeldPayments: [row(cash)] });
});
it('D14 closureVariance still returns the tender map', async () => {
  await park([taken(cash), taken(card)]);
  const result = await register();
  expect(await result.current.actions.closureVariance({ cash: 1650, external: 420 }, {})).toStrictEqual({ cash: -50, external: 20 });
});
it('D15 approval and closure omit a refused order replaced by a pending successor', async () => {
  await order([cash, card]);
  await order([cash, card], { id: 'next', syncStatus: 'pending' });
  const result = await register();
  const input = await result.current.actions.closureApprovalInput(counted);
  expect(input.heldPayments).toStrictEqual([]);
  expect((await close(result, { ...approved, approvedHeldPayments: input.heldPayments })).heldPayments).toStrictEqual([]);
});

function sale() {
  const hook = renderHook((id: string) => useSale(settings, { registerId, cashierRef: 'cashier', capabilities,
    drafts: db.drafts, orders: db.pos_orders, session: { id, sessions: db.sessions },
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); } }),
  { initialProps: sessionId, wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  const { result } = hook;
  function line() {
    act(() => { expect(result.current.addCustomLine({ name: 'Item', priceMinor: 1000 })).toHaveProperty('id'); });
  }
  function take(amountMinor: number) {
    act(() => { expect(result.current.addTender({ method: 'cash', amountMinor })).toEqual(expect.any(String)); });
    return result.current.order.payments.at(-1)!;
  }
  async function finish(): Promise<PosOrder> {
    await act(() => result.current.complete());
    expect(result.current.stage.kind, result.current.error ?? '').toBe('receipt');
    return (await db.pos_orders.findOne({ selector: { syncStatus: 'pending' } }).exec()).toMutableJSON();
  }
  async function resume(id: string) {
    hook.rerender(sessionId);
    expect(await act(() => result.current.resume(id))).toBeNull();
  }
  return { result, line, take, finish, resume };
}

it('A25 the reader payment survives Back and the order keeps its id', async () => {
  const { result, line, take, finish } = sale();
  line();
  const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'terminal',
    capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
  const client = {
    collect: vi.fn<ServerTerminalClient['collect']>().mockResolvedValue({ ok: true, paymentIntentId: 'pi_1', state: 'authorized' }),
    status: vi.fn<ServerTerminalClient['status']>(), cancel: vi.fn<ServerTerminalClient['cancel']>(),
  };
  const driver = createServerTerminalDriver({ provider: 'stripe_terminal', client, pollMs: 0 });
  await driver.connect!({ id: 'reader', label: 'Reader', transport: 'network' }, null);
  act(() => { result.current.startTender('cash'); });
  await act(async () => {
    expect((await result.current.collectTerminalLeg({ driver, method, transport: 'network', amountMinor: 400 })).outcome).toBe('captured');
  });
  act(() => result.current.cancelTender());
  act(() => result.current.cancelTender());
  const leg = result.current.order.payments[0];
  expect(leg).toMatchObject({ captureMode: 'server', method: 'external', amountMinor: 400 });
  const payload = await close(await register({ liveSale: () => result.current.registerView() }));
  expect(payload.heldPayments).toStrictEqual([row(leg)]);
  expect(payload.tillExpected).toEqual({ cash: 1100, external: 400 });
  take(600);
  expect((await finish()).payments[0].id).toBe(leg.id);
});

async function next(result: Register) {
  await act(async () => {
    await result.current.actions.openSession({ expectedFloatMinor: 0, countedFloatMinor: 0 });
  });
  await waitFor(() => expect(result.current.saleSession?.id).toEqual(expect.any(String)));
  expect(result.current.saleSession!.id).not.toBe(sessionId);
  sessionId = result.current.saleSession!.id;
}
async function sendOrder(max = 17) {
  const sent: OrderCreateEnvelope[] = [];
  const outbox = createOrderOutbox({ collection: db.pos_orders, deviceId: 'device', getMaxOrderCreateVersion: () => max,
    transport: { send: async batch => {
      for (const command of batch) if (command.type === 'order.create') sent.push(command);
      return { kind: 'retry', reason: 'offline' };
    } } });
  try { await outbox.flush(); } finally { outbox.stop(); }
  expect(sent).toHaveLength(1);
  return sent[0].payload;
}

// Store model. The closure's amount wins when a payment also arrives on an order. A payment that names no session counts in
// the closure that lists its order.
type Submit = RegisterClosureSubmitPayload;
type Sale = OrderCreateEnvelope['payload'];
function storeFigures(commands: (Submit | Sale)[]) {
  const figures = new Map<string, Record<string, number>>();
  const orders = commands.filter((command): command is Sale => 'clientOrderId' in command);
  for (const closure of commands) {
    if (!('closureId' in closure)) continue;
    const payments = new Map<string, ReturnType<typeof row>>();
    for (const order of orders) {
      if (!closure.orderIds.includes(order.clientOrderId)) continue;
      for (const p of order.payments) {
        if ((p.sessionId ?? order.sessionId ?? closure.sessionId) === closure.sessionId) payments.set(p.clientPaymentId, p);
      }
    }
    for (const p of closure.heldPayments!) payments.set(p.clientPaymentId, p);
    const expected: Record<string, number> = { cash: closure.openingFloat!.countedMinor };
    for (const p of payments.values()) expected[p.method] = (expected[p.method] ?? 0) + p.amountMinor;
    figures.set(closure.sessionId, expected);
  }
  return figures;
}
function store(...commands: (Submit | Sale)[]) {
  const received: (Submit | Sale)[] = [];
  for (const command of commands) {
    received.push(command);
    const figures = storeFigures(received);
    for (const closure of received) {
      if ('closureId' in closure) expect(figures.get(closure.sessionId)).toEqual(closure.tillExpected);
    }
  }
}
async function parkedSale(amount: number) {
  const cart = sale();
  cart.line();
  const payment = cart.take(amount), id = cart.result.current.order.id;
  expect(await act(() => cart.result.current.park())).toBeNull();
  const result = await register({ liveSale: () => cart.result.current.registerView() });
  return { cart, payment, id, result };
}
it.each([['F1', true], ['F2', false]] as const)('%s split across sessions, order first %s', async (_, first) => {
  const { cart, payment, id, result } = await parkedSale(600);
  const one = await close(result);
  expect(one.tillExpected).toEqual(counted);
  expect(one.heldPayments).toEqual([row(payment)]);
  await next(result);
  await cart.resume(id);
  cart.take(400);
  const saved = await cart.finish();
  const sent = await sendOrder();
  expect((await db.pos_orders.findOne(saved.id).exec()).sentVersion).toBe(17);
  expect(sent.payments[0]).toMatchObject({ ...row(payment), sessionId: one.sessionId });
  const two = await close(result, { counted: { cash: 400 } });
  expect(two.tillExpected).toEqual({ cash: 400 });
  store(...(first ? [sent, one] : [one, sent]), two);
});
it('F3 a later smaller amount cannot change the closed payment in either arrival order', async () => {
  const { cart, payment, id, result } = await parkedSale(1000);
  const one = await close(result, { counted: { cash: 2100 } });
  expect(one.heldPayments).toEqual([row(payment)]);
  await next(result);
  await cart.resume(id);
  const saved = await cart.finish();
  const sent = toOrderCreateEnvelope({ ...saved, payments: [{ ...saved.payments[0], amountMinor: 800 }] }, 'device', 1, { maxVersion: 17 });
  expect(sent.version).toBe(17);
  expect(sent.payload.payments[0]).toMatchObject({ clientPaymentId: payment.id, amountMinor: 800, sessionId: one.sessionId });
  const two = await close(result, { counted: { cash: 0 } });
  store(one, sent.payload, two);
  store(sent.payload, one, two);
});
it('F4 discarded sale only counts on the first closure', async () => {
  const { payment, id, result } = await parkedSale(600);
  const draft = await db.drafts.findOne(id).exec();
  await draft.incrementalPatch({ data: stampDiscarded(draft.data, { at, sessionId, approvedBy: 'mgr' }) });
  const one = await close(result);
  expect(one.heldPayments).toEqual([row(payment)]);
  await next(result);
  const two = await close(result, { counted: { cash: 0 } });
  expect(two.heldPayments).toEqual([]);
  store(one, two);
});
it('F5 late completion after closing on live cash counts once', async () => {
  const cart = sale();
  cart.line();
  const payment = cart.take(1000);
  const one = await close(await register({ liveSale: () => cart.result.current.registerView() }), { counted: { cash: 2100 } });
  expect(one.heldPayments).toEqual([row(payment)]);
  expect((await cart.finish()).lateSessionId).toBe(sessionId);
  const sent = await sendOrder();
  expect(sent.payments[0].clientPaymentId).toBe(payment.id);
  store(one, sent);
});

// Only an exact coupon carry can reopen after the original session closes.
const taxContext = createTaxContext(taxProviderProps(settings));
const couponRefusal = { code: 'coupon_invalid', message: 'Refused' };
async function refusedSale(syncStatus: 'pending' | 'rejected' = 'rejected') {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const lineId = builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1100, currency: 'EUR' } });
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'save', lines: [{ lineId, amountMinor: 100 }] }]]) });
  for (const amountMinor of [600, 400]) builder.addPayment({ method: 'cash', amountMinor, sessionId });
  const saved = { ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId, syncStatus,
    ...(syncStatus === 'rejected' && { error: couponRefusal }) };
  await db.pos_orders.insert(saved);
  return saved;
}
async function redo(saved: PosOrder) {
  const id = await reopenRefusedOrder(saved.id, { orders: db.pos_orders, sessions: db.sessions, drafts: db.drafts,
    closures: db.closures, capabilities, taxContext });
  const cart = sale();
  await cart.resume(id);
  await cart.finish();
  const sent = await sendOrder();
  expect(sent.payments.map(p => p.clientPaymentId)).toEqual(saved.payments.map(p => p.id));
  return sent;
}
it('F6 refused and never reopened', async () => {
  const saved = await refusedSale();
  const one = await close(await register());
  expect(one.heldPayments).toEqual(saved.payments.map(row));
  store(one);
});
it('F7 refused and finished again after close', async () => {
  const saved = await refusedSale();
  const result = await register();
  const one = await close(result);
  expect(one.heldPayments).toEqual(saved.payments.map(row));
  await next(result);
  const sent = await redo(saved);
  expect(sent.payments.map(p => p.sessionId)).toEqual([one.sessionId, one.sessionId]);
  const two = await close(result, { counted: { cash: 0 } });
  expect(two.tillExpected).toEqual({ cash: 0 });
  store(one, sent, two);
});
it('F8 refused and finished again before close', async () => {
  const sent = await redo(await refusedSale());
  const one = await close(await register());
  expect(one.heldPayments).toEqual([]);
  expect(one.tillExpected).toEqual({ cash: 2100 });
  store(sent, one);
});
it.each([['F9', 'applied'], ['F10', 'rejected']] as const)('%s pending at close then %s', async (_, syncStatus) => {
  const cart = sale();
  cart.line();
  cart.take(1000);
  const saved = await cart.finish();
  const result = await register();
  const one = await close(result);
  expect(one).toMatchObject({ heldPayments: [], unsyncedCount: 1, tillExpected: { cash: 2100 } });
  const sent = await sendOrder();
  await (await db.pos_orders.findOne(saved.id).exec()).incrementalPatch({ syncStatus, ...(syncStatus === 'rejected' ? { error: refusal } : {}) });
  if (syncStatus === 'applied') store(sent, one);
  // A later refusal leaves the store short. The closure was already queued.
  expect(await queued(one.sessionId)).toStrictEqual(one);
});
it.each([['F11', 0, 1100], ['F12', 600, 1700]] as const)('%s late sale with %i cash taken before close', async (_, before, cash) => {
  const cart = sale();
  cart.line();
  const held = before ? [row(cart.take(before))] : [];
  const one = await close(await register({ liveSale: () => cart.result.current.registerView() }), { counted: { cash } });
  expect(one.tillExpected).toEqual({ cash });
  expect(one.heldPayments).toStrictEqual(held);
  cart.take(1000 - before);
  expect((await cart.finish()).lateSessionId).toBe(sessionId);
  const sent = await act(() => sendOrder());
  store(one, sent);
  store(sent, one);
});
it.each([['F14', 1], ['F15', 2]] as const)('%s an order sent at version %i names no session and counts in the closure that lists it', async (_, max) => {
  const cart = sale();
  cart.line();
  cart.take(1000);
  const saved = await cart.finish();
  // A custom line needs version 5, so make it a catalogue line: the store's cap then lowers the order from version 3.
  await (await db.pos_orders.findOne(saved.id).exec()).incrementalPatch({
    lines: saved.lines.map(({ custom: _custom, ...line }) => ({ ...line, productId: 'product', variantId: 'variant' })) });
  const sent = await sendOrder(max);
  expect(sent).not.toHaveProperty('sessionId');
  expect(sent.payments[0]).not.toHaveProperty('sessionId');
  const one = await close(await register(), { counted: { cash: 2100 } });
  expect(one).toMatchObject({ tillExpected: { cash: 2100 }, orderIds: [sent.clientOrderId], heldPayments: [], unsyncedCount: 1 });
  for (const commands of [[one, sent], [sent, one]]) expect(storeFigures(commands).get(sessionId)).toEqual(one.tillExpected);
});
it('F13 a sale refused after the close leaves the store short even after it is finished again', async () => {
  const saved = await refusedSale('pending');
  const result = await register();
  const one = await close(result, { counted: { cash: 2100 } });
  expect(one).toMatchObject({ tillExpected: { cash: 2100 }, heldPayments: [], unsyncedCount: 1 });
  await act(async () => {
    await (await db.pos_orders.findOne(saved.id).exec()).incrementalPatch({ syncStatus: 'rejected', error: couponRefusal });
  });
  await next(result);
  const sent = await redo(saved);
  const two = await close(result, { counted: { cash: 0 } });
  expect(two.tillExpected).toEqual({ cash: 0 });
  const figures = storeFigures([one, sent, two]);
  expect(figures.get(one.sessionId)).toEqual({ cash: 1100 });
  expect(figures.get(two.sessionId)).toEqual(two.tillExpected);
});

it('NS14: the close names a stored payment and the live one that were taken with no session known, and counts neither', async () => {
  const { result: live } = renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier', capabilities }),
    { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  const takenAt = new Date().toISOString();
  await order([{ ...cash, takenAt, noSessionRegisterId: registerId }], { sessionId: undefined, syncStatus: 'pending', noSessionTakenAt: takenAt });
  act(() => { expect(live.current.addCustomLine({ name: 'Item', priceMinor: 1000 })).toHaveProperty('id'); });
  act(() => { expect(live.current.addTender({ method: 'cash', amountMinor: 300 })).toEqual(expect.any(String)); });
  const [leg] = live.current.order.payments;
  const payload = await close(await register({ liveSale: () => live.current.registerView() }), { counted: { cash: 1100 } });
  expect(payload).toMatchObject({ tillExpected: { cash: 1100 }, heldPayments: [], orderIds: [] });
  const { taken_outside_session } = (await db.closures.findOne(payload.sessionId).exec()).toJSON().breakdowns;
  expect(taken_outside_session).toHaveLength(2);
  expect(taken_outside_session).toEqual(expect.arrayContaining([
    { payment_id: 'p', sale_id: 'sale', method: 'cash', amount_minor: 600, taken_at: takenAt, counted: false },
    { payment_id: leg.id, sale_id: live.current.order.id, method: 'cash', amount_minor: 300, taken_at: leg.takenAt, counted: false },
  ]));
});

it('NS21: the next close names cash of a sale left open with no session, still on the parked list, and counts it nowhere (#2898)', async () => {
  const off = { registerId, cashierRef: 'cashier', capabilities, drafts: db.drafts, orders: db.pos_orders };
  const till = renderHook(() => useSale(settings, off),
    { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  act(() => { expect(till.result.current.addCustomLine({ name: 'Item', priceMinor: 1000 })).toHaveProperty('id'); });
  act(() => { expect(till.result.current.addTender({ method: 'cash', amountMinor: 1000 })).toEqual(expect.any(String)); });
  const { id } = till.result.current.order, [leg] = till.result.current.order.payments;
  await vi.waitFor(async () => expect(await db.drafts.find().exec()).toHaveLength(1));
  await act(async () => { till.unmount(); }); // the page is gone, the copy is all that is left of the sale
  const payload = await close(await register(), { counted: { cash: 1100 } });
  expect(payload).toMatchObject({ tillExpected: { cash: 1100 }, heldPayments: [], orderIds: [] });
  const closure = (await db.closures.findOne(payload.sessionId).exec()).toJSON();
  expect(closure.breakdowns.taken_outside_session).toEqual([
    { payment_id: leg.id, sale_id: id, method: 'cash', amount_minor: 1000, taken_at: leg.takenAt, counted: false }]);
  expect(closure).toMatchObject({ expected: { cash: 1100 }, variance: { cash: 0 }, period_sales_total_minor: 0, breakdowns: { payment_methods: {}, transaction_count: 0 } });
  expect(await db.drafts.findOne(id).exec()).not.toBeNull();
});

it('NS18: the close reaches back to a session that was taken over', async () => {
  const ended = await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: 1100, countedFloatMinor: 1100,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 }, openedAt: '2026-12-24T09:00:00.000Z' });
  await ended.incrementalPatch({ status: 'superseded' });
  expect(Date.parse(at)).toBeLessThan(Date.parse((await db.sessions.findOne(sessionId).exec()).opened_at_gmt));
  await order([{ ...cash, noSessionRegisterId: registerId }], { sessionId: undefined, syncStatus: 'pending', noSessionTakenAt: at });
  const payload = await close(await register(), { counted: { cash: 1100 } });
  expect(payload).toMatchObject({ tillExpected: { cash: 1100 }, heldPayments: [], orderIds: [] });
  expect((await db.closures.findOne(payload.sessionId).exec()).toJSON().breakdowns.taken_outside_session).toEqual([
    { payment_id: 'p', sale_id: 'sale', method: 'cash', amount_minor: 600, taken_at: at, counted: false },
  ]);
});

it('NS5: a parked sale with cash taken outside a session, discarded with approval, is named by the next close', async () => {
  await park([{ ...cash, status: 'captured', noSessionRegisterId: registerId }]);
  expect(Date.parse(at)).toBeLessThan(Date.parse((await db.sessions.findOne(sessionId).exec()).opened_at_gmt));
  const { result: parked } = renderHook(() => useParkedSales(db.drafts));
  await act(async () => { await expect(parked.current.discard('park')).rejects.toThrow(PARKED_DISCARD_NEEDS_APPROVAL); });
  await act(async () => { await parked.current.discardWithApproval('park', { sessionId, approvedBy: 'mgr' }); });
  const payload = await close(await register(), { counted: { cash: 1100 } });
  expect(payload).toMatchObject({ tillExpected: { cash: 1100 }, heldPayments: [], orderIds: [] });
  expect((await db.closures.findOne(payload.sessionId).exec()).toJSON().breakdowns.taken_outside_session).toEqual([
    { payment_id: 'p', sale_id: 'park', method: 'cash', amount_minor: 600, taken_at: at, counted: false, discarded: true },
  ]);
});
