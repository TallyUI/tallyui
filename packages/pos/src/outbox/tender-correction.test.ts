// @vitest-environment node
import { ConnectorUnauthorizedError, type TenderCorrectionOutcome, type TenderCorrectionRequest } from '@tallyui/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { posOrderCollection, uuidv7, type PosOrder, type PosOrderPayment } from '../pos-order';
import { sameSale } from '../pos-order/same-sale';
import { posRefundCreator, type PosRefund } from '../refund/pos-refund';
import { deriveDrawerTerms, paymentLedgerRows, takingsByMethod } from '../register/expected';
import { checkTenderCorrection, correctTender, readTenderCorrection, tenderCorrectionBlock, type TenderCorrectionDeps } from './tender-correction';

type Till = ReturnType<TenderCorrectionDeps['till']>;
const at = '2026-12-31T09:00:00.000Z', later = '2026-12-31T10:00:00.000Z';
const cash: PosOrderPayment = { id: 'pay-1', method: 'cash', methodId: 'pos_cash', amountMinor: 1200, tenderedMinor: 2000, changeMinor: 800, sessionId: 's1', takenAt: at };
const card: PosOrderPayment = { id: 'pay-1', method: 'external', methodId: 'pos_card', amountMinor: 1200, sessionId: 's1', takenAt: at };
const toCard = { method: 'external' as const, methodId: 'pos_card' }, toCash = { method: 'cash' as const, methodId: 'pos_cash' };
const open: Till = { registerId: 'register-1', session: { id: 's1', status: 'open' } };
const nextSession: Till = { registerId: 'register-1', session: { id: 's2', status: 'open' } }, noSession: Till = { registerId: 'register-1' };
const counting: Till = { registerId: 'register-1', session: { id: 's1', status: 'counting' } }, closed: Till = { registerId: 'register-1', session: { id: 's1', status: 'closed' } };

let db: RxDatabase, orders: RxCollection<PosOrder>, refunds: RxCollection<PosRefund>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `tendercorrection${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), pos_refunds: posRefundCreator() });
  orders = db.pos_orders as RxCollection<PosOrder>;
  refunds = db.pos_refunds as unknown as RxCollection<PosRefund>;
});
afterEach(async () => { await db.remove(); });

async function sale(payments: PosOrderPayment[] = [cash], over: Partial<PosOrder> = {}): Promise<string> {
  const id = uuidv7(), totalMinor = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  await orders.insert({ id, sessionId: 's1', registerId: 'register-1', commandId: uuidv7(), createdAt: at, updatedAt: at, currency: 'USD', pricesIncludeTax: false,
    lines: [{ id: 'line', productId: 'shirt', name: 'Shirt', sku: 'BLUE', quantity: 1, unitPriceMinor: totalMinor, discountMinor: 0, netMinor: totalMinor, taxLines: [] }],
    payments, customer: null, totalMinor, subtotalMinor: totalMinor, discountMinor: 0, taxMinor: 0, syncStatus: 'applied',
    serverRefs: { orderId: '115', displayId: '1001', totalMinor }, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...over });
  return id;
}
const stored = async (id: string) => (await orders.findOne(id).exec())!.toMutableJSON() as PosOrder;
const payment = async (id: string, index = 0) => (await stored(id)).payments[index];

let names = 0;
const yes = async (request: TenderCorrectionRequest): Promise<TenderCorrectionOutcome> => ({ kind: 'done', paymentId: `store-${++names}`, methodId: request.methodId });
const says = (outcome: TenderCorrectionOutcome) => async () => outcome;
/** A till whose store answers with `answer`; `state.here` may be changed while a call runs. */
function till(answer: (request: TenderCorrectionRequest) => Promise<TenderCorrectionOutcome> = yes, here: Till = open) {
  const correct = vi.fn(answer);
  const state = { here };
  const deps: TenderCorrectionDeps = { orders, refunds, correct, till: () => state.here, now: () => new Date(later) };
  return { state, correct, deps,
    change: (orderId: string, to: { method: 'cash' | 'external'; methodId: string } = toCard, paymentId = 'pay-1') => correctTender(deps, { orderId, paymentId, to, by: '7', byName: 'Pat' }),
    check: (orderId: string, paymentId = 'pay-1') => checkTenderCorrection(deps, { orderId, paymentId }) };
}
const noAnswer: TenderCorrectionOutcome = { kind: 'retry', reason: 'network', sent: true };

function refund(orderId: string, over: Partial<PosRefund> = {}, clientOrderId?: string): PosRefund {
  const id = uuidv7(), commandId = uuidv7();
  return { id, commandId, orderId, sessionId: 's1', registerId: 'register-1', status: 'applied', createdAt: at, updatedAt: at,
    envelope: { id: commandId, type: 'order.refund', version: 1, createdAt: at, deviceId: 'till', attempt: 1,
      payload: { clientRefundId: id, orderId, ...(clientOrderId ? { clientOrderId } : {}), sessionId: 's1', registerId: 'register-1', createdAt: at, lines: [],
        shippingMinor: 1200, adjustmentMinor: 0, totalMinor: 1200, destination: 'cash', reason: 'Return' } },
    result: { byMethod: { cash: 1200 }, totalMinor: 1200, refunds: [] }, ...over } as PosRefund;
}
/** Expected cash, takings under card, takings under cash, and what the session sold less its refunds; float 100.00. */
async function figures(id: string, session = 's1') {
  const order = await stored(id);
  const terms = deriveDrawerTerms({ session: { id: session, countedFloatMinor: 10000 }, movements: [], ledgerRowsBySession: paymentLedgerRows([order]),
    refunds: (await refunds.find().exec()).map((row) => row.toMutableJSON() as PosRefund) });
  const takings = takingsByMethod([order], session);
  return { cash: terms.expected.cash, card: takings['external:pos_card']?.amountMinor ?? 0, cashTakings: takings['cash:pos_cash']?.amountMinor ?? 0, sales: terms.sessionSalesMinor };
}

describe('the money table: what each change does to the till\'s figures', () => {
  it('TCP1: cash recorded as card moves out of the drawer', async () => {
    const id = await sale(), { change } = till();
    expect(await figures(id)).toEqual({ cash: 11200, card: 0, cashTakings: 1200, sales: 1200 });
    expect(await change(id)).toMatchObject({ kind: 'done' });
    expect(await figures(id)).toEqual({ cash: 10000, card: 1200, cashTakings: 0, sales: 1200 });
    const row = await payment(id);
    expect(row).toMatchObject({ id: 'pay-1', method: 'external', methodId: 'pos_card', amountMinor: 1200, sessionId: 's1', takenAt: at });
    expect(row).not.toHaveProperty('tenderedMinor');
    expect(row).not.toHaveProperty('changeMinor');
    expect(row).not.toHaveProperty('correction');
  });
  it('TCP2: card recorded as cash moves into the drawer, given exactly', async () => {
    const id = await sale([card]), { change } = till();
    expect(await figures(id)).toEqual({ cash: 10000, card: 1200, cashTakings: 0, sales: 1200 });
    await change(id, toCash);
    expect(await figures(id)).toEqual({ cash: 11200, card: 0, cashTakings: 1200, sales: 1200 });
    const row = await payment(id);
    expect(row).toMatchObject({ method: 'cash', methodId: 'pos_cash', amountMinor: 1200, tenderedMinor: 1200 });
    expect(row).not.toHaveProperty('changeMinor');
  });
  it('TCP3: one of two payments: only that one moves, and nothing else of the sale changes', async () => {
    const id = await sale([{ ...card, amountMinor: 500 }, { ...card, id: 'pay-2', amountMinor: 700 }]), { change } = till();
    const before = await stored(id);
    await change(id, toCash);
    expect(await figures(id)).toEqual({ cash: 10500, card: 700, cashTakings: 500, sales: 1200 });
    const after = await stored(id);
    expect(after.payments[1]).toEqual(before.payments[1]);
    expect({ ...after, payments: [], updatedAt: '' }).toEqual({ ...before, payments: [], updatedAt: '' });
    expect(after.updatedAt).toBe(later);
  });
  it('TCP4: the store says no: every figure and the payment stay', async () => {
    const id = await sale(), before = await payment(id);
    const refused: TenderCorrectionOutcome = { kind: 'refused', code: 'wcpos_payment_not_correctable', message: 'This payment cannot be corrected.', reason: 'method_invalid' };
    expect(await till(says(refused)).change(id)).toEqual(refused);
    expect(await payment(id)).toEqual(before);
    expect(await figures(id)).toEqual({ cash: 11200, card: 0, cashTakings: 1200, sales: 1200 });
  });
  it('TCP5: no answer: it still counts as the old method, and the change is on record as waiting', async () => {
    const id = await sale();
    expect(await till(says(noAnswer)).change(id)).toEqual(noAnswer);
    expect(await figures(id)).toEqual({ cash: 11200, card: 0, cashTakings: 1200, sales: 1200 });
    expect(await payment(id)).toEqual({ ...cash, correction: { commandId: expect.any(String), ...toCard, by: '7', byName: 'Pat', at: later } });
  });
  it('TCP6: no answer, then Check again with the session open: done', async () => {
    const id = await sale();
    await till(says(noAnswer)).change(id);
    expect(await till().check(id)).toMatchObject({ kind: 'done' });
    expect(await figures(id)).toEqual({ cash: 10000, card: 1200, cashTakings: 0, sales: 1200 });
    expect(await payment(id)).not.toHaveProperty('correction');
  });
  it('TCP7: no answer, then Check again after the close: the store did it, so the sale shows the new method', async () => {
    const id = await sale();
    await till(says(noAnswer)).change(id);
    const after = till(yes, nextSession);
    expect(await after.check(id)).toMatchObject({ kind: 'done' });
    expect(after.correct.mock.calls[0][0]).toMatchObject({ only: 'read' });
    expect(await payment(id)).toMatchObject({ method: 'external', methodId: 'pos_card' });
  });
  it('TCP8: changed to card and back to cash: the drawer has it again, given exactly', async () => {
    const id = await sale(), { change, correct } = till();
    await change(id);
    const first = correct.mock.results[0].value as Promise<{ paymentId: string }>;
    await change(id, toCash);
    expect(await figures(id)).toEqual({ cash: 11200, card: 0, cashTakings: 1200, sales: 1200 });
    // The store holds the changed payment under a new id: the second change names that one.
    expect(correct.mock.calls.map(([request]) => request.paymentId)).toEqual(['pay-1', (await first).paymentId]);
    expect(correct.mock.calls[1][0].commandId).not.toBe(correct.mock.calls[0][0].commandId);
    const row = await payment(id);
    expect(row).toMatchObject({ id: 'pay-1', method: 'cash', methodId: 'pos_cash', tenderedMinor: 1200 });
    expect(row.correctedFrom?.map((entry) => entry.method)).toEqual(['cash', 'external']);
  });
  it('TCP9: changed to card, then refunded in cash: only the refund leaves the drawer', async () => {
    const id = await sale(), { change } = till();
    await change(id);
    await refunds.insert(refund('115'));
    expect(await figures(id)).toEqual({ cash: 8800, card: 1200, cashTakings: 0, sales: 0 });
  });
  it.each([['JPY', 12], ['KWD', 1500]])('TCP10: %s: the whole amount moves in its own smallest unit', async (currency, amountMinor) => {
    const id = await sale([{ ...cash, amountMinor, tenderedMinor: amountMinor, changeMinor: 0 }], { currency }), { change, correct } = till();
    expect(await figures(id)).toMatchObject({ cash: 10000 + amountMinor, card: 0 });
    await change(id);
    expect(await figures(id)).toEqual({ cash: 10000, card: amountMinor, cashTakings: 0, sales: amountMinor });
    expect(correct.mock.calls[0][0]).toMatchObject({ amountMinor, currency });
  });
});

describe('one change', () => {
  it('TCP11: is on record before the store is asked, under the id the store is asked with', async () => {
    const id = await sale();
    let during: PosOrderPayment | undefined;
    const { change, correct } = till(async (request) => { during = await payment(id); return yes(request); });
    await change(id);
    const [request] = correct.mock.calls[0];
    expect(request).toEqual({ storeOrderId: '115', clientOrderId: id, paymentId: 'pay-1', commandId: expect.any(String), methodId: 'pos_card', amountMinor: 1200, currency: 'USD' });
    expect(during).toMatchObject({ method: 'cash', tenderedMinor: 2000, correction: { commandId: request.commandId, ...toCard } });
  });
  it.each([
    ['nothing was sent', says({ kind: 'retry', reason: 'network', sent: false })],
    ['the store no longer has the order', says({ kind: 'gone' })],
    ['the store refused', says({ kind: 'refused', code: 'x', message: 'No.' })],
  ])('TCP12: leaves no record when %s', async (_name, answer) => {
    const id = await sale();
    expect(await till(answer).change(id)).toEqual(await answer());
    expect(await payment(id)).toEqual(cash);
  });
  it('TCP13: leaves no record when the sign-in was refused, and says so', async () => {
    const id = await sale(), error = new ConnectorUnauthorizedError('expired', 401);
    await expect(till(async () => { throw error; }).change(id)).rejects.toBe(error);
    expect(await payment(id)).toEqual(cash);
  });
  it('TCP14: stays on record when the call failed in a way that says nothing', async () => {
    const id = await sale(), error = new Error('broken');
    await expect(till(async () => { throw error; }).change(id)).rejects.toBe(error);
    expect(await payment(id)).toMatchObject({ method: 'cash', correction: toCard });
  });
  it('TCP15: pressed twice at once: asked once', async () => {
    const id = await sale(), { change, correct } = till();
    const answers = await Promise.all([change(id), change(id)]);
    expect(answers.map((answer) => answer.kind).sort()).toEqual(['blocked', 'done']);
    expect(answers.find((answer) => answer.kind === 'blocked')).toEqual({ kind: 'blocked', reason: 'waiting' });
    expect(correct).toHaveBeenCalledTimes(1);
  });
  it('TCP16: a yes that lands after the session closed is still recorded: the store has it', async () => {
    const id = await sale();
    const bench = till(async (request) => { bench.state.here = noSession; return yes(request); });
    expect(await bench.change(id)).toMatchObject({ kind: 'done' });
    expect(await payment(id)).toMatchObject({ method: 'external', methodId: 'pos_card' });
  });
  it('TCP17: keeps what it was, who changed it and who approved it, the typed reference included', async () => {
    const id = await sale([{ ...card, reference: 'slip 4411' }]), { deps, correct } = till();
    await correctTender(deps, { orderId: id, paymentId: 'pay-1', to: toCash, by: '7', byName: 'Pat', approvedBy: '9', approvedByName: 'Sam' });
    const row = await payment(id);
    const { paymentId } = await (correct.mock.results[0].value as Promise<{ paymentId: string }>);
    expect(row.correctedFrom).toEqual([{ method: 'external', methodId: 'pos_card', reference: 'slip 4411', by: '7', byName: 'Pat',
      approvedBy: '9', approvedByName: 'Sam', at: later, storePaymentId: paymentId }]);
    // The reference was the card slip's: it says nothing about cash.
    expect(row).not.toHaveProperty('reference');
  });
  it('TCP18: a store method named like the kind is kept the way a sale keeps it', async () => {
    const id = await sale([card]);
    await till().change(id, { method: 'cash', methodId: 'cash' });
    expect(await payment(id)).toMatchObject({ method: 'cash' });
    expect(await payment(id)).not.toHaveProperty('methodId');
  });
  it('TCP38: cash to another cash method: the drawer stays, and it was given exactly', async () => {
    const id = await sale();
    await till().change(id, { method: 'cash', methodId: 'front-cash' });
    expect((await figures(id)).cash).toBe(11200);
    expect(await payment(id)).toMatchObject({ method: 'cash', methodId: 'front-cash', tenderedMinor: 1200 });
    expect(await payment(id)).not.toHaveProperty('changeMinor');
  });
});

describe('Check again', () => {
  const waiting = async () => { const id = await sale(); await till(says(noAnswer)).change(id); return id; };
  it.each<[string, Till, boolean]>([['open', open, false], ['counting', counting, false], ['closed', closed, true],
    ['followed by another', nextSession, true], ['gone', noSession, true], ['not known, nor the register', undefined, true]])(
    'TCP19: with the session %s it asks under the same id', async (_name, here, reads) => {
      const id = await waiting(), { commandId } = (await payment(id)).correction!, bench = till();
      bench.state.here = here;
      await bench.check(id);
      expect(bench.correct).toHaveBeenCalledTimes(1);
      expect(bench.correct.mock.calls[0][0]).toEqual({ storeOrderId: '115', clientOrderId: id, paymentId: 'pay-1', commandId, methodId: 'pos_card',
        amountMinor: 1200, currency: 'USD', ...(reads ? { only: 'read' } : {}) });
    });
  it.each([
    ['not there', says({ kind: 'absent' })],
    ['refused', says({ kind: 'refused', code: 'wcpos_payment_not_correctable', message: 'No.', reason: 'already_corrected' })],
    ['order gone', says({ kind: 'gone' })],
  ])('TCP20: %s: the payment is what it was, and the change can be asked for again', async (_name, answer) => {
    const id = await waiting(), after = till(answer, noSession);
    expect(await after.check(id)).toEqual(await answer());
    expect(await payment(id)).toEqual(cash);
    expect(await till().change(id)).toMatchObject({ kind: 'done' });
  });
  const unread: TenderCorrectionOutcome = { kind: 'refused', code: 'rest_forbidden', message: 'No.', unread: true };
  it.each<[string, Till]>([['open', open], ['closed', closed], ['gone', noSession]])(
    'TCP39: with the session %s, a store that could not read its payments settles nothing: the change keeps waiting', async (_name, here) => {
      const id = await waiting(), { commandId } = (await payment(id)).correction!;
      expect(await till(says(unread), here).check(id)).toEqual(unread);
      expect(await payment(id)).toMatchObject({ method: 'cash', correction: { commandId, ...toCard } });
      await till(says({ kind: 'done', paymentId: 'store-one', methodId: 'pos_card' }), here).check(id);
      expect(await payment(id)).toMatchObject({ method: 'external', methodId: 'pos_card', correctedFrom: [{ method: 'cash', storePaymentId: 'store-one' }] });
    });
  it('TCP40: the same answer to the first request: nothing was sent, so nothing waits', async () => {
    const id = await sale();
    expect(await till(says(unread)).change(id)).toEqual(unread);
    expect(await payment(id)).toEqual(cash);
  });
  it('TCP41: what the customer gave in cash stays on record, through later changes too', async () => {
    const id = await sale(), bench = till();
    await bench.change(id);
    await bench.change(id, toCash);
    const { correctedFrom } = await payment(id);
    expect(correctedFrom?.map((entry) => entry.tenderedMinor)).toEqual([2000, undefined]);
    expect('tenderedMinor' in correctedFrom![1]).toBe(false);
  });
  it.each([['sent', true], ['not sent', false]])('TCP21: again no answer (%s): it keeps waiting, the first request may have landed', async (_name, sent) => {
    const id = await waiting(), { commandId } = (await payment(id)).correction!;
    expect(await till(says({ kind: 'retry', reason: 'network', sent })).check(id)).toEqual({ kind: 'retry', reason: 'network', sent });
    expect(await payment(id)).toMatchObject({ method: 'cash', correction: { commandId, ...toCard } });
  });
  it('TCP22: a refused sign-in keeps it waiting', async () => {
    const id = await waiting(), error = new ConnectorUnauthorizedError('expired', 401);
    await expect(till(async () => { throw error; }).check(id)).rejects.toBe(error);
    expect(await payment(id)).toMatchObject({ method: 'cash', correction: toCard });
  });
  it('TCP23: with nothing waiting it asks nothing', async () => {
    const id = await sale(), { check, correct } = till();
    expect(await check(id)).toEqual({ kind: 'none' });
    expect(await check(id, 'pay-9')).toEqual({ kind: 'none' });
    expect(await check(uuidv7())).toEqual({ kind: 'none' });
    expect(correct).not.toHaveBeenCalled();
  });
  it('TCP24: pressed while the first request runs: "nothing sent" of the first does not remove what the second may have sent', async () => {
    const id = await sale();
    let answer!: (outcome: TenderCorrectionOutcome) => void;
    const first = till(() => new Promise((resolve) => { answer = resolve; }));
    const running = first.change(id);
    await vi.waitFor(() => expect(first.correct).toHaveBeenCalled());
    expect(await till(says(noAnswer)).check(id)).toEqual(noAnswer);
    answer({ kind: 'retry', reason: 'network', sent: false });
    await running;
    expect(await payment(id)).toMatchObject({ method: 'cash', correction: toCard });
  });
  it('TCP25: both answers say yes: recorded once', async () => {
    const id = await sale();
    let answer!: (outcome: TenderCorrectionOutcome) => void;
    const first = till(() => new Promise((resolve) => { answer = resolve; }));
    const running = first.change(id);
    await vi.waitFor(() => expect(first.correct).toHaveBeenCalled());
    const done: TenderCorrectionOutcome = { kind: 'done', paymentId: 'store-one', methodId: 'pos_card' };
    await till(says(done)).check(id);
    answer(done);
    expect(await running).toEqual(done);
    expect((await payment(id)).correctedFrom).toHaveLength(1);
    expect(await figures(id)).toEqual({ cash: 10000, card: 1200, cashTakings: 0, sales: 1200 });
  });
  it('TCP26: an old answer never lands on a later change', async () => {
    const id = await sale();
    let answer!: (outcome: TenderCorrectionOutcome) => void;
    const first = till(() => new Promise((resolve) => { answer = resolve; }));
    const running = first.change(id);
    await vi.waitFor(() => expect(first.correct).toHaveBeenCalled());
    await till(says({ kind: 'refused', code: 'x', message: 'No.' })).check(id);
    await till(says(noAnswer)).change(id, { method: 'external', methodId: 'bank' });
    answer({ kind: 'done', paymentId: 'store-one', methodId: 'pos_card' });
    await running;
    expect(await payment(id)).toMatchObject({ method: 'cash', methodId: 'pos_cash', correction: { method: 'external', methodId: 'bank' } });
  });
});

describe('when it is not offered', () => {
  it.each<[string, string, Partial<PosOrderPayment>, Partial<PosOrder>, Till]>([
    ['the store has not taken the sale', 'unavailable', {}, { syncStatus: 'pending', serverRefs: undefined }, open],
    ['the store refused the sale', 'unavailable', {}, { syncStatus: 'rejected' }, open],
    ['the sale has no number in the store', 'unavailable', {}, { serverRefs: undefined }, open],
    ['the payment was already on the store order', 'not_by_hand', { storePaymentId: '9' }, {}, open],
    ['the payment came from the payment page', 'not_by_hand', { orderPayAttemptId: 'attempt' }, {}, open],
    ['the store takes the card itself', 'not_by_hand', { captureMode: 'server' }, {}, open],
    ['part of it was paid back at the till', 'unavailable', { paidBackMinor: 200, paidBackKind: 'cash_returned' }, {}, open],
    ['part of its hold was cancelled', 'unavailable', { holdCancelledMinor: 200 }, {}, open],
    ['another register sold it', 'other_register', {}, { registerId: 'register-2' }, open],
    ['another register sold it and no session is open here', 'other_register', {}, { registerId: 'register-2' }, noSession],
    ['the till does not know its register', 'unavailable', {}, {}, undefined],
    ['its session is closed', 'session_closed', {}, {}, closed],
    ['a later session is open', 'session_closed', {}, {}, nextSession],
    ['no session is open', 'session_closed', {}, {}, noSession],
    ['the drawer is being counted', 'counting', {}, {}, counting],
    ['the payment has no session', 'unavailable', { sessionId: undefined, noSessionRegisterId: 'register-1', sentWithoutSession: true }, {}, open],
    ['neither the payment nor the sale has a session', 'unavailable', { sessionId: undefined }, { sessionId: undefined }, open],
  ])('TCP27: %s', async (_name, reason, leg, over, here) => {
    const defined = <T extends object>(row: T) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as T;
    const id = uuidv7(), base = await sale(), { serverRefs, sessionId, ...rest } = await stored(base);
    await orders.findOne(base).remove();
    await orders.insert(defined({ ...rest, serverRefs, sessionId, ...over, id, payments: [defined({ ...card, ...leg })] }));
    const before = await stored(id), bench = till();
    bench.state.here = here;
    expect(await bench.change(id, toCash)).toEqual({ kind: 'blocked', reason });
    expect(bench.correct).not.toHaveBeenCalled();
    expect(await stored(id)).toEqual(before);
    expect(tenderCorrectionBlock(before, before.payments[0], { till: here, refunded: false, replaced: false })).toBe(reason);
  });
  it('TCP28: the payment takes its session from the sale when it names none', async () => {
    const { sessionId: _own, ...leg } = cash, id = await sale([leg]);
    expect(await till().change(id)).toMatchObject({ kind: 'done' });
  });
  it.each(['pending', 'applied', 'unsent'] as const)('TCP29: the sale has a refund (%s)', async (status) => {
    const id = await sale(), { change, correct } = till();
    await refunds.insert(refund('115', { status }));
    expect(await change(id)).toEqual({ kind: 'blocked', reason: 'refunded' });
    expect(correct).not.toHaveBeenCalled();
    expect(await payment(id)).toEqual(cash);
  });
  it('TCP30: a refund that names the sale by the till\'s own id counts too', async () => {
    const id = await sale();
    await refunds.insert(refund('another-name', {}, id));
    expect(await till().change(id)).toEqual({ kind: 'blocked', reason: 'refunded' });
  });
  it('TCP31: a refused refund, or a refund of another sale, does not stop it', async () => {
    const id = await sale();
    await refunds.insert(refund('115', { status: 'rejected' }));
    await refunds.insert(refund('116'));
    expect(await till().change(id)).toMatchObject({ kind: 'done' });
  });
  it.each(['storeOrderId', 'saleId'] as const)('TCP32: a later sale took this one\'s place (%s)', async (field) => {
    const id = await sale();
    const next = await sale([card], { createdAt: later, [field]: field === 'saleId' ? id : '115' });
    expect(await till().change(id)).toEqual({ kind: 'blocked', reason: 'unavailable' });
    expect(await till().change(next, toCash)).toMatchObject({ kind: 'done' });
  });
  it('TCP33: no such sale, no such payment', async () => {
    const id = await sale(), { change, correct } = till();
    expect(await change(uuidv7())).toEqual({ kind: 'blocked', reason: 'unavailable' });
    expect(await change(id, toCard, 'pay-9')).toEqual({ kind: 'blocked', reason: 'unavailable' });
    expect(correct).not.toHaveBeenCalled();
  });
});

it('TCP35: a yes to the first request that lands after a check found nothing is still recorded: the store has it', async () => {
  const id = await sale();
  let answer!: (outcome: TenderCorrectionOutcome) => void;
  const first = till(() => new Promise((resolve) => { answer = resolve; }));
  const running = first.change(id);
  await vi.waitFor(() => expect(first.correct).toHaveBeenCalled());
  await till(says({ kind: 'absent' }), noSession).check(id);
  expect(await payment(id)).toEqual(cash);
  answer({ kind: 'done', paymentId: 'store-one', methodId: 'pos_card' });
  await running;
  expect(await payment(id)).toMatchObject({ method: 'external', methodId: 'pos_card', correctedFrom: [{ method: 'cash', by: '7', storePaymentId: 'store-one' }] });
});

it('TCP34: a sale handed in again after a change is still the same sale; another method is not', async () => {
  const id = await sale(), before = await stored(id), { change } = till();
  await change(id);
  const after = await stored(id);
  expect(sameSale(after, before)).toBe(true);
  await change(id, toCash);
  await change(id);
  expect(sameSale(await stored(id), before)).toBe(true);
  expect(sameSale(after, { ...before, payments: [card] })).toBe(false);
});

describe('reading only: the look the till makes by itself', () => {
  it('TCP42: asks with a read also while the session is open, and records a yes', async () => {
    const id = await sale();
    await till(says(noAnswer)).change(id);
    const { deps, correct } = till(), { commandId } = (await payment(id)).correction!;
    expect(await readTenderCorrection(deps, { orderId: id, paymentId: 'pay-1' })).toMatchObject({ kind: 'done' });
    expect(correct.mock.calls).toEqual([[{ storeOrderId: '115', clientOrderId: id, paymentId: 'pay-1', commandId, methodId: 'pos_card', amountMinor: 1200, currency: 'USD', only: 'read' }]]);
    expect(await figures(id)).toEqual({ cash: 10000, card: 1200, cashTakings: 0, sales: 1200 });
  });
  it('TCP43: a second change of the same payment is read under the store\'s id of the first', async () => {
    const id = await sale(), first = till(async () => ({ kind: 'done', paymentId: 'store-first', methodId: 'pos_card' }));
    await first.change(id);
    await till(says(noAnswer)).change(id, toCash);
    const { deps, correct } = till();
    await readTenderCorrection(deps, { orderId: id, paymentId: 'pay-1' });
    expect(correct.mock.calls[0][0]).toMatchObject({ paymentId: 'store-first', methodId: 'pos_cash', only: 'read' });
    expect((await payment(id)).correctedFrom).toHaveLength(2);
  });
  it('TCP44: no change on record, or no such sale or payment: nothing is asked', async () => {
    const id = await sale(), { deps, correct } = till();
    for (const input of [{ orderId: id, paymentId: 'pay-1' }, { orderId: id, paymentId: 'pay-9' }, { orderId: uuidv7(), paymentId: 'pay-1' }]) {
      expect(await readTenderCorrection(deps, input)).toEqual({ kind: 'none' });
    }
    expect(correct).not.toHaveBeenCalled();
  });
});

describe('a payment a reader took', () => {
  it.each<[string | undefined, string | undefined]>([[undefined, undefined], ['manual', undefined], ['device', 'not_by_hand'], ['server', 'not_by_hand'], ['unknown', 'not_by_hand'], ['gateway', 'not_by_hand']])(
    'TCP45: stored with mode %s: %s', async (captureMode, reason) => {
      const order = await stored(await sale([{ ...card, ...(captureMode && { captureMode }) }]));
      expect(tenderCorrectionBlock(order, order.payments[0], { till: open, refunded: false, replaced: false })).toBe(reason);
    });
  it('TCP46: is never turned into cash: nothing is asked and nothing is written', async () => {
    const id = await sale([{ ...card, captureMode: 'device' }]), before = await stored(id), { change, correct } = till();
    expect(await change(id, toCash)).toEqual({ kind: 'blocked', reason: 'not_by_hand' });
    expect(correct).not.toHaveBeenCalled();
    expect(await stored(id)).toEqual(before);
    expect(await figures(id)).toMatchObject({ cash: 10000, card: 1200 });
  });
});
