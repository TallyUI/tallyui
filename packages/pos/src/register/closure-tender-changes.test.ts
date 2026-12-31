// @vitest-environment node
import type { TenderCorrectionOutcome, TenderCorrectionRequest } from '@tallyui/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { checkTenderCorrection, correctTender, type TenderCorrectionDeps } from '../outbox/tender-correction';
import { posOrderCollection, uuidv7, type PosOrder, type PosOrderPayment } from '../pos-order';
import { posRefundCreator, type PosRefund, type PosRefundCollection } from '../refund/pos-refund';
import { closureFigures } from './closure-figures';
import { closureSchema, registerSessionCreator, type Closure } from './schemas';
import { ensureRegister } from './register-document';
import { closeSession, openSession, writeClosure, type ClosureCollection, type RegisterSessionCollection } from './session-store';

const nine = '2026-12-31T09:00:00.000Z', ten = '2026-12-31T10:00:00.000Z', eleven = '2026-12-31T11:00:00.000Z';
const card = { method: 'external' as const, methodId: 'pos_card' }, cash = { method: 'cash' as const, methodId: 'pos_cash' }, cheque = { method: 'external' as const, methodId: 'cheque' };
const noAnswer: TenderCorrectionOutcome = { kind: 'retry', reason: 'network', sent: true };
type Here = ReturnType<TenderCorrectionDeps['till']>;

let db: RxDatabase, orders: RxCollection<PosOrder>, sessions: RegisterSessionCollection, closures: ClosureCollection;
beforeEach(async () => {
  db = await createRxDatabase({ name: `closurechanges${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), pos_refunds: posRefundCreator(), register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  orders = db.pos_orders as RxCollection<PosOrder>;
  sessions = db.register_sessions as unknown as RegisterSessionCollection;
  closures = db.closures as unknown as ClosureCollection;
});
afterEach(async () => { await db.remove(); });

async function open(openedAt = nine): Promise<string> {
  await ensureRegister(sessions, 'web');
  return (await openSession(sessions, { registerId: 'register', expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7',
    businessDay: { year: 2026, month: 12, day: 31 }, openedAt })).id;
}
const paid = (sessionId: string, over: Partial<PosOrderPayment> = {}): PosOrderPayment =>
  ({ id: 'pay-1', ...cash, amountMinor: 1200, tenderedMinor: 2000, changeMinor: 800, sessionId, takenAt: ten, ...over });
async function sale(sessionId: string, payments = [paid(sessionId)], over: Partial<PosOrder> = {}): Promise<string> {
  const id = uuidv7(), totalMinor = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  await orders.insert({ id, sessionId, registerId: 'register', commandId: uuidv7(), createdAt: ten, updatedAt: ten, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ id: 'line', productId: 'shirt', name: 'Shirt', sku: 'BLUE', quantity: 1, unitPriceMinor: totalMinor, discountMinor: 0, netMinor: totalMinor, taxLines: [] }],
    payments, customer: null, totalMinor, subtotalMinor: totalMinor, discountMinor: 0, taxMinor: 0, syncStatus: 'applied',
    serverRefs: { orderId: '115', displayId: '1001', totalMinor }, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...over });
  return id;
}
let names = 0;
const yes = async (request: TenderCorrectionRequest): Promise<TenderCorrectionOutcome> => ({ kind: 'done', paymentId: `store-${++names}`, methodId: request.methodId });
/** The till's own change, at a session that is open unless said otherwise. */
function till(sessionId: string, answer: TenderCorrectionDeps['correct'] = yes, status = 'open') {
  const here: Here = { registerId: 'register', session: { id: sessionId, status } };
  const deps: TenderCorrectionDeps = { orders, refunds: db.pos_refunds as unknown as PosRefundCollection, correct: answer, till: () => here, now: () => new Date(eleven) };
  return {
    change: (orderId: string, to: { method: 'cash' | 'external'; methodId: string } = card, approval = {}, paymentId = 'pay-1') =>
      correctTender(deps, { orderId, paymentId, to, by: '7', byName: 'Pat', ...approval }),
    check: (orderId: string) => checkTenderCorrection(deps, { orderId, paymentId: 'pay-1' }),
  };
}
const silent = async () => noAnswer;
async function close(id: string, countedMinor = 10000, extra: Partial<Parameters<typeof writeClosure>[0]> = {}) {
  const session = await closeSession(sessions, id, { counted: { cash: countedMinor } });
  const all = (await orders.find().exec()).map((order) => order.toMutableJSON() as PosOrder);
  const closure = await writeClosure({ closures, register: sessions, storeKey: 'store', session, counted: countedMinor, otherTenders: {}, movements: [],
    orders: all, currency: 'EUR', softwareVersion: '1.0.0', ...extra });
  return report(closure);
}
const report = ({ till_expected, period_sales_total_minor, breakdowns }: Pick<Closure, 'till_expected' | 'period_sales_total_minor' | 'breakdowns'>) =>
  ({ expected: till_expected, sales: period_sales_total_minor, done: breakdowns.tender_corrections, waiting: breakdowns.tender_corrections_unconfirmed });
const stored = async (id: string) => report((await closures.findOne(id).exec())!.toMutableJSON() as Closure);
const row = (order_id: string, over = {}) => ({ order_id, sale: '1001', payment_id: 'pay-1', amount_minor: 1200,
  from_method: 'cash', from_method_id: 'pos_cash', to_method: 'external', to_method_id: 'pos_card', by: '7', by_name: 'Pat', at: eleven, ...over });

describe('the closing report names the changes of payment method (#3618)', () => {
  it('TCR1: a session without a change has neither list', async () => {
    const s1 = await open();
    await sale(s1);
    const { breakdowns } = await writeClosure({ closures, register: sessions, storeKey: 'store', session: await closeSession(sessions, s1, { counted: { cash: 11200 } }),
      counted: 11200, otherTenders: {}, movements: [], orders: (await orders.find().exec()).map((order) => order.toMutableJSON() as PosOrder), currency: 'EUR', softwareVersion: '1.0.0' });
    expect(breakdowns).not.toHaveProperty('tender_corrections');
    expect(breakdowns).not.toHaveProperty('tender_corrections_unconfirmed');
  });

  it('TCR2: a confirmed change is named, and counts under the new method', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1).change(id);
    expect(await close(s1)).toEqual({ expected: { cash: 10000, external: 1200 }, sales: 1200, done: [row(id)], waiting: undefined });
  });

  it('TCR3: with a manager\'s approval the row names the approver', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1).change(id, card, { approvedBy: '2', approvedByName: 'Kim' });
    expect((await close(s1)).done).toEqual([row(id, { approved_by: '2', approved_by_name: 'Kim' })]);
  });

  it('TCR4: a change without an answer is named as waiting, and counts under the old method', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1, silent).change(id);
    expect(await close(s1, 11200)).toEqual({ expected: { cash: 11200 }, sales: 1200, done: undefined, waiting: [row(id)] });
  });

  it('TCR5: checked before the close and done, it is confirmed and no longer waiting', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1, silent).change(id);
    await till(s1).check(id);
    expect(await close(s1)).toEqual({ expected: { cash: 10000, external: 1200 }, sales: 1200, done: [row(id)], waiting: undefined });
  });

  it('TCR6: checked after the close and done, the written report stays and the next one does not name it', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1, silent).change(id);
    const written = await close(s1, 11200);
    const s2 = await open(eleven);
    expect(await till(s2).check(id)).toMatchObject({ kind: 'done' });
    expect((await orders.findOne(id).exec())!.payments[0]).toMatchObject({ method: 'external', methodId: 'pos_card' });
    expect(await stored(s1)).toEqual(written);
    expect(await close(s2)).toEqual({ expected: { cash: 10000 }, sales: 0, done: undefined, waiting: undefined });
  });

  it('TCR7: changed twice and back: each step is a row, in order, and the drawer has it', async () => {
    const s1 = await open(), id = await sale(s1), { change } = till(s1);
    await change(id);
    await change(id, cheque);
    await change(id, cash);
    const step = (from: typeof card | typeof cash, to: typeof card | typeof cash) =>
      row(id, { from_method: from.method, from_method_id: from.methodId, to_method: to.method, to_method_id: to.methodId });
    expect(await close(s1, 11200)).toEqual({ expected: { cash: 11200 }, sales: 1200, done: [step(cash, card), step(card, cheque as never), step(cheque as never, cash)] });
  });

  it('TCR8: a done change and a later one without an answer: one row on each list', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1).change(id);
    await till(s1, silent).change(id, cheque);
    expect(await close(s1)).toEqual({ expected: { cash: 10000, external: 1200 }, sales: 1200, done: [row(id)],
      waiting: [row(id, { from_method: 'external', from_method_id: 'pos_card', to_method_id: 'cheque' })] });
  });

  it('TCR9: a refused change is on neither list', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1, async () => ({ kind: 'refused', code: 'wcpos_payment_not_correctable', message: 'No.' })).change(id);
    expect(await close(s1, 11200)).toEqual({ expected: { cash: 11200 }, sales: 1200, done: undefined, waiting: undefined });
  });

  it('TCR10: two sales and two payments: only what was changed, each with its own sale and amount', async () => {
    const s1 = await open();
    const first = await sale(s1, [paid(s1, { amountMinor: 500, tenderedMinor: 500, changeMinor: undefined }), paid(s1, { id: 'pay-2', amountMinor: 700, tenderedMinor: 700, changeMinor: undefined })]);
    const second = await sale(s1, undefined, { serverRefs: { orderId: '116', displayId: '1002', totalMinor: 1200 } });
    await till(s1).change(first, card, {}, 'pay-2');
    await till(s1).change(second);
    const { done } = await close(s1, 10500);
    expect(done).toHaveLength(2);
    expect(done).toEqual(expect.arrayContaining([row(first, { payment_id: 'pay-2', amount_minor: 700 }), row(second, { sale: '1002' })]));
  });

  it('TCR11: a sale with no number of the store is named by its own id, and a method without an id by the method alone', async () => {
    const s1 = await open();
    const id = await sale(s1, [paid(s1, { methodId: undefined })], { serverRefs: { orderId: '115', totalMinor: 1200 } });
    await till(s1).change(id);
    const { from_method_id: _none, ...expected } = row(id, { sale: id });
    expect((await close(s1)).done).toEqual([expected]);
  });

  it('TCR12: a payment of another session is not named, though its sale is known here', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1).change(id);
    await close(s1);
    const s2 = await open(eleven);
    expect(await close(s2)).toMatchObject({ done: undefined, waiting: undefined });
  });

  it('TCR13: a payment of this session on a sale of an earlier one is named here', async () => {
    const s1 = await open(), id = await sale('s0', [paid(s1)]);
    await till(s1).change(id);
    expect((await close(s1)).done).toEqual([row(id)]);
  });

  it('TCR14: a sale in another currency says which', async () => {
    const s1 = await open(), id = await sale(s1, undefined, { currency: 'JPY' });
    await till(s1).change(id);
    expect((await close(s1)).done).toEqual([row(id, { currency: 'JPY' })]);
  });

  it('TCR15: a sale that another one replaced is not named', async () => {
    const s1 = await open(), id = await sale(s1);
    await till(s1).change(id);
    await (await orders.findOne(id).exec())!.incrementalPatch({ syncStatus: 'rejected' });
    await sale(s1, undefined, { saleId: id, serverRefs: { orderId: '117', displayId: '1003', totalMinor: 1200 } });
    expect((await close(s1, 11200)).done).toBeUndefined();
  });

  describe('the sale is refunded after its change', () => {
    function refund(orderId: string, sessionId: string, totalMinor: number, destination: 'cash' | 'original', byMethod: Record<string, number>): PosRefund {
      const id = uuidv7(), commandId = uuidv7();
      return { id, commandId, orderId, sessionId, registerId: 'register', status: 'applied', createdAt: eleven, updatedAt: eleven,
        envelope: { id: commandId, type: 'order.refund', version: 1, createdAt: eleven, deviceId: 'till', attempt: 1,
          payload: { clientRefundId: id, orderId, sessionId, registerId: 'register', createdAt: eleven, lines: [],
            shippingMinor: totalMinor, adjustmentMinor: 0, totalMinor, destination, reason: 'Return' } },
        result: { byMethod, totalMinor, refunds: [] } } as PosRefund;
    }
    it.each([
      ['TCR29', 'all of it in cash', 1200, 'cash', { cash: 1200 }, { cash: 8800, external: 1200 }],
      ['TCR30', 'a part in cash', 500, 'cash', { cash: 500 }, { cash: 9500, external: 1200 }],
      ['TCR31', 'all of it to the card', 1200, 'original', { external: 1200 }, { cash: 10000, external: 0 }],
      ['TCR32', 'a part to the card', 500, 'original', { external: 500 }, { cash: 10000, external: 700 }],
    ] as const)('%s: cash changed to card, then %s', async (_id, _name, minor, destination, byMethod, expected) => {
      const s1 = await open(), id = await sale(s1);
      expect((await till(s1).change(id)).kind).toBe('done');
      const refunds = [refund(id, s1, minor, destination, byMethod)];
      expect(await close(s1, expected.cash, { refunds })).toEqual({ expected, sales: 1200, done: [row(id)], waiting: undefined });
      expect((await closures.findOne(s1).exec())!.toMutableJSON()).toMatchObject({ period_refunds_total_minor: minor, variance: { cash: 0 } });
    });
  });

  describe('the till still holds its own copy of the sale', () => {
    const saleId = 'sale-1';
    const cases: [string, Partial<PosOrderPayment>, { method: 'cash' | 'external'; methodId: string }, number, Record<string, number>][] = [
      ['cash to card', {}, card, 10000, { cash: 10000, external: 1200 }],
      ['card to cash', { ...card, tenderedMinor: undefined, changeMinor: undefined }, cash, 11200, { cash: 11200 }],
    ];
    // What a copy keeps of a payment: the method it was taken with, and its own id.
    const kept = ({ method, methodId, amountMinor, takenAt, sessionId }: PosOrderPayment) => ({ id: '1798156818096-7', method, methodId, amountMinor, takenAt, sessionId });
    const changed = async (over: Partial<PosOrderPayment>, to: { method: 'cash' | 'external'; methodId: string }) => {
      const s1 = await open(), payment = JSON.parse(JSON.stringify(paid(s1, over))) as PosOrderPayment;
      await till(s1).change(await sale(s1, [payment], { saleId }), to);
      return { s1, leg: kept(payment) };
    };
    it.each(cases)('TCR26: parked, %s: the payment is counted once', async (_name, over, to, counted, expected) => {
      const { s1, leg } = await changed(over, to);
      const drafts = [{ id: saleId, data: JSON.stringify({ currency: 'EUR', payments: [leg] }) }];
      const report = await close(s1, counted, { drafts, liveLegs: [], liveRoundings: [] });
      expect(report.expected).toEqual(expected);
      expect(report.sales).toBe(1200);
      expect((await closures.findOne(s1).exec())!.perpetual_sales_total_minor).toBe(1200);
    });
    it.each(cases)('TCR27: open in the cart, %s: the payment is counted once', async (_name, over, to, counted, expected) => {
      const { s1, leg } = await changed(over, to);
      const report = await close(s1, counted, { drafts: [], liveSaleId: saleId, liveLegs: [leg], liveRoundings: [] });
      expect(report.expected).toEqual(expected);
      expect(report.sales).toBe(1200);
    });
    it('TCR28: a payment the finished sale never had is still counted', async () => {
      const { s1, leg } = await changed({}, card);
      const drafts = [{ id: saleId, data: JSON.stringify({ currency: 'EUR', payments: [leg, { ...leg, id: 'more', amountMinor: 300, takenAt: eleven }] }) }];
      expect((await close(s1, 10300, { drafts, liveLegs: [], liveRoundings: [] })).expected).toEqual({ cash: 10300, external: 1200 });
    });
    it('TCR33: taken while no session was open, the payment is named once', async () => {
      const s1 = await open(), outside = { sessionId: undefined, noSessionRegisterId: 'register' };
      const payment = JSON.parse(JSON.stringify(paid(s1, outside))) as PosOrderPayment;
      expect((await till(s1).change(await sale(s1, [payment], { saleId }))).kind).toBe('done');
      const leg = { ...kept(payment), noSessionRegisterId: 'register' };
      const drafts = [{ id: saleId, data: JSON.stringify({ currency: 'EUR', payments: [leg] }) }];
      await close(s1, 10000, { drafts, liveLegs: [], liveRoundings: [] });
      const closure = (await closures.findOne(s1).exec())!.toMutableJSON() as Closure;
      expect(closureFigures(closure).takenOutsideSession.map(({ paymentId }) => paymentId)).toEqual(['pay-1']);
    });
  });
});
