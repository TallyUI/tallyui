import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf } from '@tallyui/core';
import type { LogEntry, LogSink } from '../logging';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order, type Payment } from '../order';
import { createPaymentDriverRegistry, type PaymentDriver } from '../payment-driver';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { refundDueOf, terminalRefundOwedMinor } from '../pos-order/refund-due';
import { buildReceiptDataFromPosOrder } from '../receipt/reprint';
import { renderReceiptHtml } from '../receipt-template/render-receipt';
import { closingByRegister } from '../register/closing';
import { buildXReportDocument, createClosureContext } from '../register/closure-document';
import { registerFactsLogger } from '../register/facts';
import { registerCommandCollection } from '../register/register-commands';
import { ensureRegister } from '../register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from '../register/schemas';
import { openSession } from '../register/session-store';
import { useRegisterSession } from '../register/use-register-session';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { lateTaken } from './mounted-sales';
import { PAYMENT_NOT_RELEASABLE, PAYMENT_RELEASE_NOT_RECORDED, REGISTER_CLOSING, RELEASE_NEEDS_REASON, SALE_FINISHED, SALE_SAVING, useSale } from './use-sale';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const capabilities = { orderCreate: 17, register: 7 };
const registerId = 'register', storeKey = 'store', at = '2026-12-24T10:00:00.000Z';
const card = (patch: Partial<Payment> = {}): Payment => ({ id: uuidv7(), method: 'external', methodId: 'card', captureMode: 'server',
  amountMinor: 400, status: 'pending', paymentIntentId: 'pi_hidden', ...patch });
const approval = { reason: '  Provider offline  ', approvedBy: '7', approvedByName: 'Pat', check: 'not_possible' as const };
const method = { ...paymentMethodOf('external'), id: 'card', capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
const settle = vi.fn<NonNullable<PaymentDriver['settle']>>();
const driver: PaymentDriver = {
  provider: 'stripe_terminal', captureModes: ['server'], capabilities: { discovery: 'harness', cancel: 'app', refund: false, lookup: true },
  availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} },
  collect: vi.fn<PaymentDriver['collect']>().mockRejectedValue(new Error('offline')), settle,
};
const drivers = createPaymentDriverRegistry(); drivers.register(driver);
let db: RxDatabase, sessionId: string;
const entries: LogEntry[] = [];
const sink: LogSink = { id: 'releases', levels: ['warn'], write: entry => entries.push(entry) };
async function open() {
  sessionId = (await openSession(db.sessions, { registerId, storeKey, expectedFloatMinor: 1100, countedFloatMinor: 1100,
    openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 } })).id;
}
beforeEach(async () => {
  db = await createRxDatabase({ name: 'releases' + uuidv7().replaceAll('-', ''),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ sessions: registerSessionCreator(), movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema }, commands: registerCommandCollection(), drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  await ensureRegister(db.sessions, 'web');
  await open();
  settle.mockReset().mockRejectedValue(new Error('offline'));
  entries.length = 0;
  registerFactsLogger.addSink(sink);
});
afterEach(async () => {
  registerFactsLogger.removeSink(sink.id); registerFactsLogger.removeSink('throws');
  closingByRegister.delete(registerId);
  cleanup(); lateTaken.clear(); await db.remove();
});

type Options = Partial<Parameters<typeof useSale>[1]>;
type Sale = { current: ReturnType<typeof useSale> };
function renderSale(options: Options = {}, settings = pricing) {
  return renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier', capabilities, drafts: db.drafts,
    orders: db.pos_orders, autosave: false, session: { id: sessionId, sessions: db.sessions },
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); }, ...options,
  }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
}
function cart(legs: Payment[], fee = false) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(fee ? { ...pricing, taxRatesPpm: { default: 190000 } } : pricing)) });
  builder.addLine({ productId: 'shirt', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  if (fee) builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' });
  for (const leg of legs) builder.addPayment(leg);
  return builder.getSnapshot();
}
async function resume(order: Order, draft?: Parameters<typeof writeOrderDraft>[3], options?: Options, settings = pricing) {
  await writeOrderDraft(db.drafts, order, undefined, draft);
  const hook = renderSale(options, settings);
  await act(async () => { expect(await hook.result.current.resume(order.id)).toBeNull(); });
  return hook;
}
function refuse(sale: Sale, id: string, answer = PAYMENT_NOT_RELEASABLE, input = approval) {
  const before = structuredClone(sale.current.order.payments), facts = entries.length, error = sale.current.error;
  act(() => { expect(sale.current.releaseUncheckableLeg(id, input)).toBe(answer); });
  expect(entries).toHaveLength(facts);
  expect(sale.current.order.payments).toStrictEqual(before);
  expect(sale.current.error).toBe(error);
}
function release(sale: Sale, id: string, input: Parameters<Sale['current']['releaseUncheckableLeg']>[1] = approval) {
  act(() => { expect(sale.current.releaseUncheckableLeg(id, input)).toBeNull(); });
  expect(sale.current.order.payments.find(p => p.id === id)).toMatchObject({ status: 'voided', release: expect.any(Object) });
}
async function finish(sale: Sale, amountMinor = 1000): Promise<PosOrder> {
  act(() => { expect(sale.current.addTender({ method: 'cash', amountMinor })).toBeTruthy(); });
  await act(() => sale.current.complete());
  expect(sale.current.stage.kind).toBe('receipt');
  return (await db.pos_orders.findOne().exec()).toMutableJSON();
}

it.each(['not_settled', 'not_possible'] as const)('R1 R2: a mark prevents %s release before the reason is read', async check => {
  const leg = card(), other = card(), { result } = await resume(cart([leg, other]));
  act(() => { expect(result.current.noteTenderTaken(leg.id)).toBe(true); });
  lateTaken.clear(); // After an app restart only the mark on the payment is left.
  const before = result.current.order;
  expect(before.payments[0].providerTaken).toBe(true);
  for (const reason of ['', approval.reason]) {
    expect(result.current.releaseUncheckableLeg(leg.id, { ...approval, check, reason })).toBe(PAYMENT_NOT_RELEASABLE);
    expect(result.current.order).toBe(before);
    expect(entries).toEqual([]);
  }
  release(result, other.id, { ...approval, check });
  expect(entries).toHaveLength(1);
});

it.each(['pending', 'authorized'] as const)('G1: the release fact records %s', async status => {
  const leg = card({ status }), { result } = await resume(cart([leg]));
  release(result, leg.id);
  expect(entries.map(entry => entry.data?.context)).toMatchObject([{ type: 'register.payment-released', legStatus: status }]);
});

it.each(['moving', 'saving'])('T15: the sale remembers money taken while %s', async state => {
  const leg = card(), { result } = await resume(cart([leg]));
  await act(async () => {
    const saving = state === 'moving' ? result.current.park() : result.current.discardAndPayBack();
    expect(result.current.barTenderCapture(leg.id)).toBe(false);
    expect(result.current.noteTenderTaken(leg.id)).toBe(true);
    await saving;
  });
  expect(result.current.order.payments[0]).toMatchObject({ id: leg.id, providerTaken: true });
  const { order, error } = result.current;
  expect(result.current.noteTenderTaken('missing')).toBe(false);
  expect(result.current.order).toBe(order);
  expect(result.current.error).toBe(error);
});

it.each([true, false])('W16 G2: a late capture cannot mark a finished sale, barred: %s', async barred => {
  const leg = card({ amountMinor: 1000, captureBarred: barred ? true : undefined }), { result } = await resume(cart([leg]));
  let finishCheck!: () => void;
  settle.mockReturnValueOnce(new Promise(resolve => {
    finishCheck = () => resolve({ outcome: 'captured', amountMinor: 1000, providerRefs: {}, receipt: {}, transport: 'network' });
  }));
  const pending = result.current.settleTerminalLeg({ legId: leg.id, driver, method, transport: 'network' });
  act(() => { expect(result.current.voidTender(leg.id)).toBe(true); });
  await finish(result);
  expect(result.current.stage.kind).toBe('receipt');
  const before = result.current.order, error = result.current.error;
  await act(async () => { finishCheck(); await pending; });
  expect(result.current.error).toBe(error);
  expect(result.current.noteTenderTaken(leg.id, before.id)).toBe(false);
  expect(result.current.noteTenderTaken(leg.id)).toBe(false);
  expect(result.current.order).toBe(before);
  expect(result.current.order.payments[0].providerTaken).toBeUndefined();
});

it('K1 K3 T15: the mark survives parking without changing totals, order, receipt or payload', async () => {
  const leg = card({ amountMinor: 1000 }), order = cart([leg]), { result } = await resume(order);
  const ids = [uuidv7(), uuidv7(), uuidv7()];
  const completed = (sale: Order) => {
    let i = 0;
    const stored = finalizeOrder(sale, { capabilities, newId: () => ids[i++], now: new Date(at) });
    const payload = toOrderCreateEnvelope(stored, 'till', 1, { maxVersion: 17 }).payload;
    return { stored, payload, printed: renderReceiptHtml(buildReceiptDataFromPosOrder(stored, { storeName: 'Shop' })) };
  };
  const parked = async () => {
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    lateTaken.clear(); // After an app restart only the mark in the draft is left.
    const { total, data } = (await db.drafts.findOne(order.id).exec()).toJSON();
    await act(async () => { expect(await result.current.resume(order.id)).toBeNull(); });
    const { paidMinor, balanceDueMinor, totalMinor, taxMinor } = JSON.parse(data);
    return { total, paidMinor, balanceDueMinor, totalMinor, taxMinor, due: result.current.order.balanceDueMinor };
  };
  const totals = await parked();
  act(() => { expect(result.current.noteTenderTaken(leg.id)).toBe(true); });
  expect(await parked()).toEqual(totals);
  expect(result.current.order.payments[0].providerTaken).toBe(true);
  act(() => { expect(result.current.setTenderStatus(leg.id, 'captured')).toBe(true); });
  const paid = result.current.order, marked = { ...paid, payments: [{ ...paid.payments[0], providerTaken: true as const }] };
  const output = completed(marked);
  expect(output).toStrictEqual(completed(paid));
  expect(JSON.stringify(output)).not.toContain('providerTaken');
  await act(() => result.current.complete());
  expect(result.current.stage.kind).toBe('receipt');
  expect(result.current.noteTenderTaken(leg.id)).toBe(false);
  expect(result.current.order).toBe(paid);
  expect((await db.pos_orders.findOne().exec()).toJSON().payments[0]).not.toHaveProperty('providerTaken');
});

it('B1 B2: moving, saving and receipt precede eligibility, but an empty approver throws first', async () => {
  const leg = card(), order = cart([leg]), { result } = await resume(order);
  await act(async () => {
    const moving = result.current.park();
    refuse(result, leg.id, SALE_SAVING);
    expect(() => result.current.releaseUncheckableLeg(leg.id, { ...approval, approvedBy: ' ' })).toThrow(Error);
    expect(await moving).toBeNull();
  });
  await act(() => result.current.resume(order.id));
  release(result, leg.id);
  act(() => { result.current.addTender({ method: 'cash', amountMinor: 1000 }); });
  await act(async () => {
    const saving = result.current.complete();
    refuse(result, leg.id, SALE_SAVING);
    await saving;
  });
  refuse(result, leg.id, SALE_FINISHED);
});

it.each<Partial<Payment>>([{ status: 'failed' }, { status: 'captured' }, { status: 'voided' }, { captureMode: 'manual' },
  { paymentIntentId: undefined }, { paymentIntentId: '  ' }, { locked: true }, { reopened: true },
  { partial: { status: 'captured', chargedMinor: 200, providerRefs: {} } }])('B3: refuses missing payment and %j', async patch => {
  const leg = card(patch), { result } = await resume(cart([leg]));
  expect(result.current.order.payments[0]).toMatchObject(JSON.parse(JSON.stringify(leg)));
  refuse(result, 'absent');
  refuse(result, leg.id);
});

it('B3: refuses an after-close payment', async () => {
  const leg = card(), { result } = await resume({ ...cart([leg]), afterClose: { sessionId, createdAt: at, payments: [leg], taxMinor: 0, fees: [], shipping: [] } });
  refuse(result, leg.id);
});

it('B3: an existing restart release takes precedence', async () => {
  const leg = card(), { result } = await resume(cart([leg]), { restart: { unknown: [leg.id], recheck: [] } }, { restartLookup: { drivers, methods: [method] } });
  await waitFor(() => expect(settle).toHaveBeenCalled());
  expect(result.current.restartRelease(leg.id)).not.toBeNull();
  refuse(result, leg.id);
});

it('B4: refuses during a collect', async () => {
  const leg = card(), { result } = await resume(cart([leg]));
  await act(async () => {
    const collecting = result.current.collectTerminalLeg({ driver, method, amountMinor: 100, transport: 'network' });
    refuse(result, leg.id);
    await collecting;
  });
  release(result, leg.id);
});

it('B4: both settles of this payment must answer, another payment is free', async () => {
  const first = card(), other = card({ paymentIntentId: 'pi_other' }), { result } = await resume(cart([first, other]));
  const replies: ((error: Error) => void)[] = [];
  settle.mockImplementation(() => new Promise((_, reject) => replies.push(reject)));
  const check = () => result.current.settleTerminalLeg({ driver, method, legId: first.id, transport: 'network' });
  const a = check(), b = check();
  expect(replies).toHaveLength(2);
  refuse(result, first.id);
  release(result, other.id);
  await act(async () => { replies[0](new Error('offline')); await a; });
  refuse(result, first.id);
  await act(async () => { replies[1](new Error('offline')); await b; });
  release(result, first.id);
});

it('B5 B6 B7: blank reason, closing and a throwing sink leave the payment intact for retry', async () => {
  const leg = card(), { result } = await resume(cart([leg]));
  closingByRegister.set(registerId, new Map([[db, Promise.resolve() as never]]));
  refuse(result, leg.id, RELEASE_NEEDS_REASON, { ...approval, reason: ' \n ' });
  refuse(result, leg.id, REGISTER_CLOSING);
  closingByRegister.delete(registerId);
  registerFactsLogger.removeSink(sink.id);
  registerFactsLogger.addSink({ id: 'throws', levels: ['warn'], write: () => { throw new Error('failed'); } });
  registerFactsLogger.addSink(sink);
  refuse(result, leg.id, PAYMENT_RELEASE_NOT_RECORDED);
  registerFactsLogger.removeSink('throws');
  release(result, leg.id);
  expect(entries).toHaveLength(1);
});

it('B8 C1 C2 C3: records approval, preserves figures and keeps the release through tender changes', async () => {
  const leg = card({ sessionId: 'earlier' }), order = cart([leg]), { result } = await resume(order);
  const { paidMinor, balanceDueMinor, totalMinor, taxMinor } = result.current.order;
  const reason = 'r'.repeat(499);
  release(result, leg.id, { ...approval, reason: ' ' + reason + '🙂more', check: 'not_settled' });
  expect(entries).toHaveLength(1);
  expect(entries[0].data).toMatchObject({ actor: { id: '7', name: 'Pat' }, terminal: { operationId: leg.id.replaceAll('-', '') },
    context: { type: 'register.payment-released', sessionId, registerId, orderId: order.id, legId: leg.id, amountMinor: 400,
      currency: 'EUR', legStatus: 'pending', check: 'not_settled', reason, paymentIntentId: leg.paymentIntentId, legSessionId: 'earlier', cashierRef: 'cashier' } });
  const saved = result.current.order.payments[0];
  expect(saved.release).toEqual({ reason, approvedBy: '7', approvedByName: 'Pat', status: 'pending', at: expect.any(String) });
  expect(new Date(saved.release!.at).toISOString()).toBe(saved.release!.at);
  expect(result.current.order).toMatchObject({ paidMinor, balanceDueMinor, totalMinor, taxMinor });
  expect(result.current.tenderHeld(leg.id)).toBe(true);
  for (const change of [() => result.current.removeTender(leg.id), () => result.current.setTender({ method: 'cash', amountMinor: 100 }),
    () => result.current.startTender('external'), () => result.current.cancelTender(), () => result.current.addTender({ method: 'cash', amountMinor: 1000 })]) {
    act(() => { change(); });
    expect(result.current.order.payments).toContainEqual(saved);
  }
  expect(result.current.order.paidMinor).toBe(1000);
});

it('B9 C4: settle-only keeps the earlier release and allows the remaining one', async () => {
  const leg = card(), prior = card({ status: 'voided', release: { approvedBy: '7', reason: 'checked', status: 'pending', at } });
  const { result } = await resume(cart([prior, leg], true), undefined, undefined, { ...pricing, pricesIncludeTax: true, taxRatesPpm: { default: 250000 } });
  expect(result.current.settleOnly).toBe(true);
  expect(result.current.order.payments[0].release).toEqual(prior.release);
  release(result, leg.id);
  expect(entries).toHaveLength(1);
});

it('B9: a sale finished elsewhere still allows release', async () => {
  const leg = card(), cash: Payment = { id: uuidv7(), method: 'cash', amountMinor: 200, reopened: true, takenAt: at };
  const order = cart([cash, leg]), { result } = await resume(order);
  const paid = cart([cash, { id: uuidv7(), method: 'cash', amountMinor: 800, takenAt: at }]);
  await act(async () => { await db.pos_orders.insert(finalizeOrder({ ...paid, id: order.id }, { registerId, capabilities })); });
  await waitFor(() => expect(result.current.finishedElsewhere).not.toBeNull());
  release(result, leg.id);
  expect(entries).toHaveLength(1);
});

it('X1: an entered payment question survives release', async () => {
  const leg = card(), { result } = await resume(cart([leg]), { enteredPayment: { paymentId: 'entry', registerId, method: 'external', amountMinor: 100, at } });
  const question = result.current.enteredPayment;
  expect(question).not.toBeNull();
  release(result, leg.id);
  expect(result.current.enteredPayment).toEqual(question);
  expect(entries).toHaveLength(1);
});

it.each(['pi_hidden', undefined])('C4 E6: park, switch and live restart preserve the release with intent %j', async paymentIntentId => {
  const leg = card({ paymentIntentId, status: 'authorized' }), order = cart([leg]), { result, unmount } = await resume(order);
  release(result, leg.id);
  const saved = result.current.order.payments[0];
  await act(async () => { expect(await result.current.park()).toBeNull(); });
  await act(async () => { expect(await result.current.resume(order.id)).toBeNull(); });
  expect(result.current.order.payments[0]).toEqual(saved);
  expect(result.current.order.payments[0].paymentIntentId).toBe(paymentIntentId);
  await act(async () => { expect(await result.current.switchSale(null)).toBeNull(); });
  await act(async () => { expect(await result.current.switchSale(order.id)).toBeNull(); });
  expect(result.current.order.payments[0]).toEqual(saved);
  await writeOrderDraft(db.drafts, result.current.order, undefined, { live: { sessionId, registerId, at } });
  unmount();
  const live = renderSale({ autosave: true });
  await waitFor(() => expect(live.result.current.order.id).toBe(order.id));
  expect(live.result.current.order.payments[0]).toEqual(saved);
});

it('C13 C15: a crash before save repeats the same operation id, discard leaves only the facts', async () => {
  const leg = card(), order = cart([leg]), first = await resume(order);
  release(first.result, leg.id);
  first.unmount();
  const { result } = await resume(order);
  release(result, leg.id);
  expect(entries.map(entry => entry.data?.terminal)).toStrictEqual(Array(2).fill({ operationId: leg.id.replaceAll('-', '') }));
  act(() => { expect(result.current.closeSale()).toBeNull(); });
  expect(result.current.order.payments).toEqual([]);
  expect(await db.drafts.find().exec()).toHaveLength(0);
  expect(await db.pos_orders.find().exec()).toHaveLength(0);
  expect(entries).toHaveLength(2);
});

it.each([undefined, '  '])('C6 C7 E5: stores releases in payment order, omits reference %j and bounds names and method', async paymentIntentId => {
  const a = card(), b = card({ status: 'authorized', paymentIntentId, methodId: 'm'.repeat(65) });
  const { result } = await resume(cart([a, b]));
  release(result, b.id, { ...approval, approvedBy: 'x'.repeat(300), approvedByName: 'y'.repeat(300) });
  release(result, a.id);
  const [one, two] = result.current.order.payments;
  expect(entries[0].data?.context).not.toHaveProperty('paymentIntentId');
  expect(two.release).toMatchObject({ approvedBy: 'x'.repeat(255), approvedByName: 'y'.repeat(255) });
  const stored = await finish(result);
  expect(stored.payments.map(p => p.method)).toEqual(['cash']);
  expect(stored.releasedPayments).toStrictEqual([
    { id: a.id, amountMinor: 400, reference: 'pi_hidden', methodId: 'card', reason: 'Provider offline', status: 'pending', approvedBy: '7', approvedByName: 'Pat', releasedAt: one.release!.at },
    { id: b.id, amountMinor: 400, reason: 'Provider offline', status: 'authorized', approvedBy: 'x'.repeat(255), approvedByName: 'y'.repeat(255), releasedAt: two.release!.at },
  ]);
});

it('X4 X3 C9: completing with cash stores the only server payment locally and sends only cash at version 17', async () => {
  const leg = card(), earlier: Payment = { id: uuidv7(), method: 'cash', amountMinor: 200, sessionId: 'earlier', takenAt: at };
  const { result } = await resume(cart([earlier, leg]));
  release(result, leg.id);
  const stored = await finish(result, 800);
  expect(stored.releasedPayments).toMatchObject([{ id: leg.id, reason: 'Provider offline', reference: 'pi_hidden' }]);
  expect(stored.payments.map(p => p.method)).toEqual(['cash', 'cash']);
  const envelope = toOrderCreateEnvelope(stored, 'till', 1, { maxVersion: 17 });
  expect(envelope.version).toBe(17);
  expect(envelope.payload.payments.map(p => p.method)).toEqual(['cash', 'cash']);
  expect(JSON.stringify(envelope)).not.toMatch(/"release"|"releasedPayments"|Provider offline|pi_hidden/);
  expect(JSON.stringify(envelope)).not.toContain(leg.id);
});

it('C11 X2: same drawer, X report, refund and closure 7 figures with or without a released payment', async () => {
  async function figures(withRelease: boolean) {
    for (const parked of [true, false]) {
      const leg = card({ sessionId, takenAt: at }), { result, unmount } = await resume(cart(withRelease ? [leg] : []));
      if (withRelease) release(result, leg.id);
      if (parked) await act(async () => { expect(await result.current.park()).toBeNull(); });
      else await finish(result);
      unmount();
    }
    const order: PosOrder = (await db.pos_orders.findOne({ selector: { sessionId } }).exec(true)).toMutableJSON();
    expect(!!order.releasedPayments).toBe(withRelease);
    expect(order.payments.map(p => p.method)).toEqual(['cash']);
    const { result, unmount } = renderHook(() => useRegisterSession({
      sessions: db.sessions, movements: db.movements, closures: db.closures, orders: db.pos_orders, commands: db.commands,
      register: db.sessions, drafts: db.drafts, liveSale: null, currency: 'EUR', capabilities,
      storeKey, registerId, enabled: true, actor: { id: '7', name: 'Pat' },
      timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false,
    }));
    await waitFor(() => expect(result.current.expected).toEqual({ cash: 2100 }));
    const { session, expected, paymentMethods } = result.current;
    const x = buildXReportDocument(session!, createClosureContext({ currency: 'EUR', store: {}, locale: 'en-US', timezone: 'UTC', printedAt: at, expected, paymentMethods })).closure;
    await act(async () => { await result.current.actions.closeSession({ counted: expected }); });
    const read = () => db.commands.findOne('closure.submit:' + sessionId).exec();
    await waitFor(async () => expect((await read())?.version).toBe(7));
    const { heldPayments, tillExpected } = (await read()).toMutableJSON().payload;
    expect(heldPayments).toEqual([]);
    const closure = (await db.closures.findOne(sessionId).exec(true)).toMutableJSON();
    unmount();
    return { tillExpected, expected, paymentMethods, x: x.breakdowns.payment_methods, z: closure.breakdowns.payment_methods,
      refund: refundDueOf(order), terminal: terminalRefundOwedMinor(order) };
  }
  const baseline = await figures(false);
  await open();
  expect(await figures(true)).toStrictEqual(baseline);
});
