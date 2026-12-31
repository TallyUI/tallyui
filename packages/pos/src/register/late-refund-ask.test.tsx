import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, assert, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { addPosRefundCollection } from '../refund/open';
import type { PosRefund, PosRefundCollection } from '../refund/pos-refund';
import { buildClosureDocument, createClosureContext } from './closure-document';
import { closureDrawerLedger } from './closure-drawer-ledger';
import { closureCommand } from './register-commands';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type Closure } from './schemas';
import { RegisterOpeningCountBelowHeldError, type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection } from './session-store';
import { RegisterLateRefundsChangedError, RegisterSessionAlreadyOpenError, useRegisterSession } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
  closures: ClosureCollection; pos_orders: RxCollection<PosOrder>; pos_refunds: PosRefundCollection;
}>;
const registerId = 'register';
const at = '2026-12-20T11:00:00.000Z';
const opening = { expectedFloatMinor: 10000, countedFloatMinor: 10000 };
const paid = { refundId: 'r', cashMinor: 500, answer: 'paid_out' } as const;
const later = { ...paid, answer: 'not_yet' } as const;
const origin: Closure = {
  id: 'A', session_id: 'A', register_id: registerId, number: 44, opened_at: '2026-12-20T08:00:00.000Z', closed_at: at,
  till_expected: {}, expected: {}, counted: {}, variance: {}, period_sales_total_minor: 0, period_refunds_total_minor: 0,
  perpetual_sales_total_minor: 0, perpetual_refunds_total_minor: 0, unsynced_count: 0, unsynced_total_minor: 0,
  software_version: '1', order_ids: [], movement_ids: [], print_count: 0, breakdowns: { refund_ids: [], pending_refund_ids: ['r'] },
};
function refund(byMethod: Record<string, number> = { cash: 500 }, id = 'r', sessionId = 'A'): PosRefund {
  const totalMinor = Object.values(byMethod).reduce((sum, amount) => sum + amount, 0);
  return {
    id, commandId: id, orderId: 'sale', sessionId, registerId, status: 'applied', createdAt: at, updatedAt: at,
    envelope: {
      id, type: 'order.refund', version: 2, createdAt: at, deviceId: 'till', attempt: 1,
      payload: { clientRefundId: id, orderId: 'sale', sessionId, registerId, createdAt: at, lines: [],
        shippingMinor: totalMinor, adjustmentMinor: 0, totalMinor, destination: 'original_method', reason: 'Return',
        ...(byMethod.cash ? { cashRoundingMinor: 2 } : {}) },
    },
    tax: { taxMinor: 50, rates: [{ ratePpm: 100000, netMinor: totalMinor - 50, taxMinor: 50 }] },
    result: { byMethod, totalMinor, refunds: [{ id, paymentId: 'payment', totalMinor, state: 'Settled' }] },
  };
}

async function setup() {
  const created: RxDatabase = await createRxDatabase({
    name: `lateask${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema },
  });
  await addPosOrderCollection(created);
  await addPosRefundCollection(created);
  db = created as unknown as typeof db;
  await ensureRegister(db.register_sessions, 'web');
  await db.closures.insert(origin);
}
beforeEach(setup);
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await db.remove();
});

function view(...rows: PosRefund[]) {
  return viewRegister(registerId, ...rows);
}
const registerProps = (registerId: string): Parameters<typeof useRegisterSession>[0] => ({
  sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
  register: db.register_sessions, refunds: db.pos_refunds, capabilities: { orderCreate: 1, register: 7 },
  storeKey: 'store', registerId, enabled: true, actor: { id: '7', name: 'Pat' },
  timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
});
async function viewRegister(registerId: string, ...rows: PosRefund[]) {
  for (const row of rows) await db.pos_refunds.insert(row);
  const { result } = renderHook(() => useRegisterSession(registerProps(registerId)));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.unlistedRefunds.map(row => row.refundId)).toEqual(rows.filter(row => row.status === 'applied').map(row => row.id));
  return result;
}
type View = Awaited<ReturnType<typeof view>>;
type Answers = Parameters<View['current']['actions']['openSession']>[0]['lateRefunds'];
async function open(result: View, lateRefunds?: Answers) {
  await act(async () => {
    await result.current.actions.openSession(lateRefunds === undefined ? opening : { ...opening, lateRefunds });
  });
  await waitFor(() => expect(result.current.session?.status).toBe('open'));
  expect(result.current.unlistedRefunds).toEqual([]);
  return result.current.session!.id;
}
async function close(result: View, counted: Record<string, number>, ids: string[]) {
  const id = result.current.session!.id;
  expect(result.current.expected).toEqual(counted);
  expect(result.current.paymentMethods).toEqual({});
  await act(async () => {
    expect((await result.current.actions.closureApprovalInput(counted)).refundIds).toEqual(ids);
    await result.current.actions.closeSession({ counted });
  });
  await waitFor(() => expect(result.current.session).toBeNull());
  const z = (await db.closures.findOne(id).exec(true)).toMutableJSON();
  expect(z.till_expected).toEqual(counted);
  expect(z.expected).toEqual(counted);
  expect(z.period_refunds_total_minor).toBe(0);
  expect(z.breakdowns).toMatchObject({ refund_ids: [], refund_count: 0, payment_methods: {}, tax_rates: {} });
  expect(z.breakdowns.payment_methods).toEqual({});
  expect(z.breakdowns.tax_rates).toEqual({});
  for (const key of ['cash_rounding_minor', 'refunds_tax_minor', 'refunds_tax_unassigned_minor', 'refunds_tax_partial']) {
    expect(z.breakdowns).not.toHaveProperty(key);
  }
  expect(closureCommand(z, { registerContract: 7 }).payload).toMatchObject({ refundIds: ids });
  expect(closureDrawerLedger(z)).toMatchObject({ expectedMinor: counted.cash, countedMinor: counted.cash,
    lateCashRefundsMinor: 10000 - counted.cash });
  return z;
}
const stored = async (id = 'r') => (await db.pos_refunds.findOne(id).exec(true)).toMutableJSON();
const noSession = async () => expect(await db.register_sessions.find().exec()).toHaveLength(0);

const endedB = { id: 'B', register_id: registerId, status: 'superseded', opened_at_gmt: at, counted_float_minor: 0 } as const;
const fromB = refund({ cash: 500 }, 'r', 'B');

it('E12 paid_out from superseded B is noted once without a closure number or drawer change', async () => {
  await db.register_sessions.insert(endedB);
  const result = await view(fromB);
  await open(result, [paid]);
  const z = await close(result, { cash: 10000 }, []);
  expect(z.breakdowns.noted_late_refunds).toMatchObject([{ refund_id: 'r', session_id: 'B', answer: 'paid_out' }]);
  expect(z.breakdowns).not.toHaveProperty('noted_late_refunds.0.closure_number');
  expect(z.breakdowns).not.toHaveProperty('late_refunds');
  const doc = buildClosureDocument(z, createClosureContext({ currency: 'EUR', store: {} }));
  expect(doc.closure.noted_late_refund_note).toMatch(/: at an earlier close, at this opening, or on another till that took the register over\.$/);
  expect(result.current.unlistedRefunds).toEqual([]);
});

it('E13 not_yet from abandoned B comes out of C once', async () => {
  await db.register_sessions.insert({ ...endedB, status: 'abandoned' });
  const result = await view(fromB);
  await open(result, [later]);
  const z = await close(result, { cash: 9500 }, ['r']);
  expect(z.breakdowns.late_refunds).toMatchObject([{ refund_id: 'r', session_id: 'B', by_method: { cash: 500 } }]);
  expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
  expect(result.current.unlistedRefunds).toEqual([]);
});

it.each([
  { entry: paid, second: later }, { entry: later, second: later },
  { entry: paid, second: paid }, { entry: later, second: paid },
])('E14 asks again after C answered $entry.answer and was superseded, listing B only on D as $second.answer', async ({ entry, second }) => {
  await db.register_sessions.insert(endedB);
  const result = await view(fromB);
  const c = await open(result, [entry]);
  await act(async () => {
    await (await db.register_sessions.findOne(c).exec(true)).incrementalPatch({ status: 'superseded' });
  });
  await waitFor(() => {
    expect(result.current.session).toBeNull();
    expect(result.current.unlistedRefunds).toMatchObject([{ refundId: 'r', sessionId: 'B' }]);
  });
  const d = await open(result, [second]);
  if (second.answer === 'paid_out') {
    const z = await close(result, { cash: 10000 }, []);
    expect(z.breakdowns.noted_late_refunds).toMatchObject([{ refund_id: 'r', session_id: 'B', answer: 'paid_out' }]);
    expect(z.breakdowns).not.toHaveProperty('late_refunds');
  } else {
    const z = await close(result, { cash: 9500 }, ['r']);
    expect(z.breakdowns.late_refunds).toMatchObject([{ refund_id: 'r', session_id: 'B' }]);
    expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
  }
  expect((await db.closures.find().exec()).filter(row => row.session_id !== d)
    .map(row => [row.id, row.toMutableJSON().breakdowns])).toEqual([['A', origin.breakdowns]]);
  expect(result.current.unlistedRefunds).toEqual([]);
});

const origins = ['superseded', 'abandoned', 'closed'] as const;
async function applyOnX(status: typeof origins[number]) {
  if (status !== 'closed') await db.register_sessions.insert({ ...endedB, status });
  const x = await viewRegister('x');
  const id = await open(x, []);
  await act(async () => {
    await db.pos_refunds.insert({ ...(status === 'closed' ? refund() : fromB), appliedSessionId: id });
  });
  await waitFor(() => expect(x.current.expected).toEqual({ cash: 9500 }));
  return x;
}

it.each(origins)('G5 X closes with the refund from %s origin and A does not ask or count it again', async (status) => {
  const x = await applyOnX(status);
  await act(async () => { await x.current.actions.startCounting(); });
  await waitFor(() => expect(x.current.session?.status).toBe('counting'));
  const z = await close(x, { cash: 9500 }, ['r']);
  expect(z.breakdowns.late_refunds).toMatchObject([{ refund_id: 'r', session_id: status === 'closed' ? 'A' : 'B' }]);
  const a = await view();
  await open(a, []);
  await close(a, { cash: 10000 }, []);
  const closures = await db.closures.find().exec();
  expect(closures.flatMap(doc => {
    const { refund_ids, late_refunds } = doc.toMutableJSON().breakdowns;
    return [...(Array.isArray(refund_ids) ? refund_ids : []), ...(Array.isArray(late_refunds) ? late_refunds.map(row => row.refund_id) : [])];
  })).toEqual(['r']);
});

it.each(origins)('G6 A cannot move the refund from %s origin out of open X', async (status) => {
  const x = await applyOnX(status);
  const id = x.current.session!.id;
  const a = await view();
  await expect(a.current.actions.openSession({ ...opening, lateRefunds: [later] })).rejects.toBeInstanceOf(RegisterLateRefundsChangedError);
  expect((await stored()).appliedSessionId).toBe(id);
  await open(a, []);
});

it.each(origins)('G7 A asks about the refund from %s origin as soon as X is superseded', async (status) => {
  const x = await applyOnX(status);
  const a = await view();
  await act(async () => {
    await (await db.register_sessions.findOne(x.current.session!.id).exec(true)).incrementalPatch({ status: 'superseded' });
  });
  await waitFor(() => expect(a.current.unlistedRefunds).toMatchObject([{ refundId: 'r' }]));
  await open(a, [later]);
  await close(a, { cash: 9500 }, ['r']);
  expect(a.current.unlistedRefunds).toEqual([]);
});

it.each(origins)("G9 A asks about the refund from %s origin that X's closure missed", async (status) => {
  if (status !== 'closed') await db.register_sessions.insert({ ...endedB, status });
  const x = await viewRegister('x');
  const id = await open(x, []);
  await close(x, { cash: 10000 }, []);
  const a = await view({ ...(status === 'closed' ? refund() : fromB), appliedSessionId: id });
  await expect(a.current.actions.openSession({ ...opening, lateRefunds: [] })).rejects.toBeInstanceOf(RegisterLateRefundsChangedError);
  await open(a, [later]);
  await close(a, { cash: 9500 }, ['r']);
  expect(a.current.unlistedRefunds).toEqual([]);
});

it('E15 a refund from B applied during C is listed on C and needs no answer next opening', async () => {
  await db.register_sessions.insert(endedB);
  const result = await view();
  const c = await open(result, []);
  await act(async () => {
    await db.pos_refunds.insert({ ...fromB, appliedSessionId: c });
  });
  await waitFor(() => expect(result.current.expected).toEqual({ cash: 9500 }));
  expect(result.current.unlistedRefunds).toEqual([]);
  const z = await close(result, { cash: 9500 }, ['r']);
  expect(z.breakdowns.late_refunds).toMatchObject([{ refund_id: 'r', session_id: 'B' }]);
  expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
  expect(result.current.unlistedRefunds).toEqual([]);
  await open(result, []);
});

it('E16 card only from B opens without an answer and is noted without a number', async () => {
  await db.register_sessions.insert(endedB);
  const result = await view(refund({ card: 500 }, 'r', 'B'));
  await open(result, []);
  const z = await close(result, { cash: 10000 }, []);
  expect(z.breakdowns.noted_late_refunds).toMatchObject([{ refund_id: 'r', session_id: 'B', answer: 'no_cash' }]);
  expect(z.breakdowns).not.toHaveProperty('noted_late_refunds.0.closure_number');
  expect(z.breakdowns).not.toHaveProperty('late_refunds');
  expect(result.current.unlistedRefunds).toEqual([]);
});

it('E17 requires all three answers for closed A, superseded B and abandoned B2 before writing', async () => {
  await db.register_sessions.insert(endedB);
  await db.register_sessions.insert({ ...endedB, id: 'B2', status: 'abandoned' });
  const rows = [refund({ cash: 500 }, 'a'), fromB, refund({ cash: 500 }, 's', 'B2')];
  const result = await view(...rows);
  const answers = [{ ...paid, refundId: 'a' }, later, { ...paid, refundId: 's' }];
  await expect(result.current.actions.openSession({ ...opening, lateRefunds: answers.slice(0, 2) }))
    .rejects.toBeInstanceOf(RegisterLateRefundsChangedError);
  expect(await db.register_sessions.find().exec()).toHaveLength(2);
  for (const row of rows) expect(await stored(row.id)).toEqual(row);
  const id = await open(result, answers);
  for (const { refundId, answer } of answers) expect((await stored(refundId)).lateAnswer).toMatchObject({ sessionId: id, answer });
});

it('E19 a clock refusal and a clock question write no answer; "Open anyway" writes the answer and the clock (#3570 (i))', async () => {
  const row = refund();
  const store = Date.now() + 2 * 60 * 60_000;
  let refusesAhead = true, clock = store - 3 * 24 * 60 * 60_000;
  await db.pos_refunds.insert(row);
  const { result } = renderHook(() => useRegisterSession({ ...registerProps(registerId),
    readStoreClock: async () => ({ at: new Date(clock).toISOString(), ...(refusesAhead && { refusesAhead: true as const }) }) }));
  await waitFor(() => expect(result.current.unlistedRefunds).toHaveLength(1));
  const press = (input: object = {}) => result.current.actions.openSession({ ...opening, lateRefunds: [paid], ...input });
  await expect(press()).rejects.toMatchObject({ name: 'RegisterClockRefusedError' });
  expect(await stored('r')).toEqual(row);
  [refusesAhead, clock] = [false, store];
  const question = await press().catch((error: { shown: string; compared: string; comparedWith: 'store' }) => error);
  expect(question).toMatchObject({ name: 'RegisterClockQuestionError', comparedWith: 'store' });
  expect(await stored('r')).toEqual(row);
  expect(await db.register_sessions.find().exec()).toHaveLength(0);
  const { shown, compared, comparedWith } = question as { shown: string; compared: string; comparedWith: 'store' };
  await press({ acceptClock: { shown, compared, comparedWith } });
  const [session] = await db.register_sessions.find().exec();
  expect(session.opening_clock).toMatchObject({ shown_at: shown, compared_at: compared, compared_with: 'store' });
  expect((await stored('r')).lateAnswer).toMatchObject({ sessionId: session.id, answer: 'paid_out' });
});

it('E18 an open B refund appears when B becomes superseded while mounted', async () => {
  const b = await db.register_sessions.insert({ ...endedB, status: 'open' });
  await db.pos_refunds.insert(fromB);
  const result = await view();
  expect(result.current.session?.id).toBe('B');
  expect(result.current.unlistedRefunds).toEqual([]);
  await act(async () => { await b.incrementalPatch({ status: 'superseded' }); });
  await waitFor(() => expect(result.current.unlistedRefunds).toMatchObject([{ refundId: 'r', sessionId: 'B' }]));
});

for (const [test, next] of [['W6', later], ['W7', paid]] as const) {
  it.each([
    { status: 'superseded', first: paid }, { status: 'superseded', first: later },
    { status: 'abandoned', first: paid }, { status: 'abandoned', first: later },
  ] as const)(`${test} $status B answered $first.answer lets C answer ${next.answer} once`, async ({ status, first }) => {
    const result = await view(refund());
    const id = await open(result, [first]);
    await act(async () => {
      await (await db.register_sessions.findOne(id).exec(true)).incrementalPatch({ status });
    });
    await waitFor(() => {
      expect(result.current.session).toBeNull();
      expect(result.current.unlistedRefunds).toMatchObject([{ refundId: 'r', sessionId: 'A', closureNumber: 44 }]);
    });
    await open(result, [next]);
    if (next.answer === 'not_yet') {
      const z = await close(result, { cash: 9500 }, ['r']);
      expect(z.breakdowns.late_refunds).toMatchObject([{ refund_id: 'r', amount_minor: 500, by_method: { cash: 500 } }]);
      expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
    } else {
      const z = await close(result, { cash: 10000 }, []);
      expect(z.breakdowns.noted_late_refunds).toMatchObject([{ refund_id: 'r', answer: 'paid_out', amount_minor: 500 }]);
      expect(z.breakdowns).not.toHaveProperty('late_refunds');
    }
    expect(result.current.unlistedRefunds).toEqual([]);
  });
}

it('W8 cash paid between a correct close and a short opening changes only the noted rows', async () => {
  const figures = [];
  for (const withRefund of [true, false]) {
    if (!withRefund) {
      cleanup();
      await db.remove();
      await setup();
    }
    await (await db.closures.findOne('A').exec(true)).incrementalPatch({
      till_expected: { cash: 10000 }, expected: { cash: 10000 }, counted: { cash: 10000 }, variance: { cash: 0 },
      breakdowns: { refund_ids: [], pending_refund_ids: withRefund ? ['r'] : [] },
    });
    const result = withRefund ? await view({ ...refund(), updatedAt: '2026-12-20T11:05:00.000Z' }) : await view();
    await act(async () => {
      await result.current.actions.openSession({ ...opening, countedFloatMinor: 9500, lateRefunds: withRefund ? [paid] : [] });
    });
    await waitFor(() => expect(result.current.session?.status).toBe('open'));
    const id = result.current.session!.id;
    await act(async () => { await result.current.actions.closeSession({ counted: { cash: 9500 } }); });
    const z = (await db.closures.findOne(id).exec(true)).toMutableJSON();
    expect(z.breakdowns.opening_float).toMatchObject({ expected_minor: 10000, counted_minor: 9500, variance_minor: -500 });
    if (withRefund) {
      const doc = buildClosureDocument(z, createClosureContext({ currency: 'EUR', store: {} }));
      expect(doc.closure.noted_late_refund_note).toBe('These refunds were made in an earlier session and are in no figure of this report. Cash paid out before this session opened can show as a shortage where the drawer was next counted: at an earlier close, or at this opening.');
    } else {
      expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
    }
    const { id: _id, session_id: _session, number: _number, opened_at: _opened, closed_at: _closed,
      breakdowns: { noted_late_refunds: _noted, ...breakdowns }, ...rest } = z;
    figures.push({ ...rest, breakdowns });
  }
  expect(figures[0]).toStrictEqual(figures[1]);
});

it('W9 refuses a count below held page cash before writing any refund answer', async () => {
  const applied = applyOrderPayRecord({
    id: 'local', saleId: 'sale', currency: 'EUR', createdAt: at, updatedAt: at,
    lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: 600, discountMinor: 0, taxMinor: 0, totalMinor: 600,
    commandId: 'command', syncStatus: 'pending', serverRefs: { orderId: '42', totalMinor: 600 },
  }, {
    attemptId: 'attempt', saleId: 'sale', storeOrderId: '42', currency: 'EUR', paidAt: at,
    readTotalMinor: 600, storeTotalMinor: 600, paidMinor: 600, drawerMinor: 600,
    payments: [{ id: 'p1', method: 'cod', amountMinor: 600, drawer: true }],
  }, { registerId });
  assert(applied.kind === 'applied');
  await db.pos_orders.insert(applied.order);
  const result = await view(refund());
  expect(result.current.heldCashMinor).toBe(600);
  await act(async () => {
    await expect(result.current.actions.openSession({ ...opening, countedFloatMinor: 500, heldCashMinor: 600, lateRefunds: [paid] }))
      .rejects.toBeInstanceOf(RegisterOpeningCountBelowHeldError);
  });
  await noSession();
  expect(await stored()).not.toHaveProperty('lateAnswer');
});

it('O1 not_yet stores the cashier and time and counts cash in the drawer, late list and command', async () => {
  const result = await view(refund());
  const start = new Date().toISOString();
  const id = await open(result, [later]);
  const saved = await stored();
  expect(saved).toMatchObject({ appliedSessionId: id, lateAnswer: { sessionId: id, answer: 'not_yet', by: '7' } });
  const answered = saved.lateAnswer!.at;
  expect(new Date(answered).toISOString()).toBe(answered);
  expect(answered >= start && answered <= new Date().toISOString()).toBe(true);
  expect(saved.updatedAt).toBe(at);
  expect(result.current.terms?.lateCashRefunds).toEqual({ amountMinor: 500, count: 1 });
  const z = await close(result, { cash: 9500 }, ['r']);
  expect(z.breakdowns.late_refunds).toMatchObject([{ refund_id: 'r', session_id: 'A', by_method: { cash: 500 }, amount_minor: 500 }]);
  expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
});

it('O2 paid_out is noted with the origin number and affects no figure or command id', async () => {
  const result = await view(refund());
  const id = await open(result, [paid]);
  const saved = await stored();
  expect(saved).not.toHaveProperty('appliedSessionId');
  expect(saved.lateAnswer).toMatchObject({ sessionId: id, answer: 'paid_out', by: '7' });
  expect(result.current.terms?.lateCashRefunds).toEqual({ amountMinor: 0, count: 0 });
  const z = await close(result, { cash: 10000 }, []);
  expect(z.breakdowns).not.toHaveProperty('late_refunds');
  expect(z.breakdowns.noted_late_refunds).toEqual([{
    refund_id: 'r', order_id: 'sale', session_id: 'A', closure_number: 44, by_method: { cash: 500 }, amount_minor: 500,
    answer: 'paid_out', answered_by: '7', answered_at: saved.lateAnswer!.at, cash_rounding_minor: -2,
    tax_minor: 50, tax_rates: [{ rate_ppm: 100000, net_minor: 450, tax_minor: 50 }],
  }]);
});

it('O3 card alone needs no answer and is listed only', async () => {
  const result = await view(refund({ card: 500 }));
  const id = await open(result, []);
  expect((await stored()).lateAnswer).toMatchObject({ sessionId: id, answer: 'no_cash', by: '7' });
  const z = await close(result, { cash: 10000 }, []);
  expect(z.breakdowns).not.toHaveProperty('late_refunds');
  expect(z.breakdowns.noted_late_refunds).toMatchObject([{ answer: 'no_cash', by_method: { card: 500 } }]);
});

it.each([paid, later])('O4 cash and card follow $answer together', async (entry) => {
  const byMethod = { cash: 500, card: 250 };
  const result = await view(refund(byMethod));
  await open(result, [entry]);
  const counts = entry.answer === 'not_yet';
  const z = await close(result, counts ? { cash: 9500, card: -250 } : { cash: 10000 }, counts ? ['r'] : []);
  expect(z.breakdowns[counts ? 'late_refunds' : 'noted_late_refunds']).toMatchObject([{ by_method: byMethod, amount_minor: 750 }]);
  expect(z.breakdowns).not.toHaveProperty(counts ? 'noted_late_refunds' : 'late_refunds');
});

it('O5 rejects missing, stale, unknown, non-cash and duplicate answers before any write', async () => {
  const card = refund({ card: 300 }, 's');
  const result = await view(refund(), card);
  for (const lateRefunds of [[], [{ ...paid, cashMinor: 499 }], [{ ...paid, refundId: 'other' }],
    [paid, { ...paid, refundId: 's' }], [paid, later]]) {
    await expect(result.current.actions.openSession({ ...opening, lateRefunds })).rejects.toBeInstanceOf(RegisterLateRefundsChangedError);
    await noSession();
    expect(await stored()).toEqual(refund());
    expect(await stored('s')).toEqual(card);
  }
});

it('O6 rechecks a refund that landed since the screen was read and updates the list live', async () => {
  const result = await view({ ...refund(), status: 'pending' });
  const actions = result.current.actions;
  await act(async () => {
    await (await db.pos_refunds.findOne('r').exec(true)).incrementalPatch({ status: 'applied' });
    await expect(actions.openSession({ ...opening, lateRefunds: [] })).rejects.toThrow('Some refunds of an earlier session changed. Answer for them again.');
  });
  await noSession();
  expect(await stored()).toEqual(refund());
  await waitFor(() => expect(result.current.unlistedRefunds).toMatchObject([{ refundId: 'r', cashMinor: 500 }]));
  await open(result, [later]);
});

it('O7 omitting answers leaves the refund untouched and up for the next opening', async () => {
  const result = await view(refund());
  await open(result);
  expect(await stored()).toEqual(refund());
  const z = await close(result, { cash: 10000 }, []);
  expect(z.breakdowns).not.toHaveProperty('late_refunds');
  expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
  expect(result.current.unlistedRefunds).toMatchObject([{ refundId: 'r' }]);
});

it('O8 an empty answer list works with no refunds', async () => {
  const result = await view();
  await open(result, []);
  expect(result.current.expected).toEqual({ cash: 10000 });
});

it('O9 failed insert leaves an orphan answer that can be answered and counted once', async () => {
  const result = await view(refund());
  vi.spyOn(db.register_sessions, 'insert').mockRejectedValueOnce(new Error('disk'));
  await act(async () => {
    await expect(result.current.actions.openSession({ ...opening, lateRefunds: [later] })).rejects.toThrow('disk');
  });
  await noSession();
  const orphan = await stored();
  expect(orphan.lateAnswer).toMatchObject({ answer: 'not_yet', sessionId: orphan.appliedSessionId });
  expect(result.current.unlistedRefunds).toMatchObject([{ refundId: 'r' }]);
  const id = await open(result, [later]);
  expect(id).not.toBe(orphan.appliedSessionId);
  expect(await stored()).toMatchObject({ appliedSessionId: id, lateAnswer: { sessionId: id } });
  const z = await close(result, { cash: 9500 }, ['r']);
  expect(z.breakdowns.late_refunds).toHaveLength(1);
  expect(result.current.unlistedRefunds).toEqual([]);
});

it('O15 a refund answered not_yet for a session that was never made can be answered paid_out', async () => {
  const result = await view(refund());
  vi.spyOn(db.register_sessions, 'insert').mockRejectedValueOnce(new Error('disk'));
  await act(async () => {
    await expect(result.current.actions.openSession({ ...opening, lateRefunds: [later] })).rejects.toThrow('disk');
  });
  const id = await open(result, [paid]);
  expect((await stored()).lateAnswer).toMatchObject({ sessionId: id, answer: 'paid_out' });
  const z = await close(result, { cash: 10000 }, []);
  expect(z.breakdowns).not.toHaveProperty('late_refunds');
  expect(z.breakdowns.noted_late_refunds).toMatchObject([{ refund_id: 'r', answer: 'paid_out' }]);
  expect(result.current.unlistedRefunds).toEqual([]);
});

it("O16 an answer given for another session is not noted on this session's report", async () => {
  const result = await view();
  const id = await open(result, []);
  await act(async () => {
    await db.pos_refunds.insert({ ...refund(), appliedSessionId: id,
      lateAnswer: { sessionId: 'another', answer: 'paid_out', by: 'cashier', at } });
  });
  const z = await close(result, { cash: 9500 }, ['r']);
  expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
  expect(z.breakdowns.late_refunds).toMatchObject([{ refund_id: 'r' }]);
});

it('O10 two refunds take their own paths', async () => {
  const result = await view(refund(), refund({ cash: 300 }, 's'));
  await open(result, [paid, { ...later, refundId: 's', cashMinor: 300 }]);
  const z = await close(result, { cash: 9700 }, ['s']);
  expect(z.breakdowns.late_refunds).toMatchObject([{ refund_id: 's' }]);
  expect(z.breakdowns.noted_late_refunds).toMatchObject([{ refund_id: 'r' }]);
});

it('O11 concurrent calls insert once and answer once', async () => {
  const result = await view(refund());
  const writes = vi.spyOn(db.pos_refunds.storageInstance, 'bulkWrite');
  await act(async () => {
    const first = result.current.actions.openSession({ ...opening, lateRefunds: [paid] });
    await expect(result.current.actions.openSession({ ...opening, lateRefunds: [later] })).rejects.toBeInstanceOf(RegisterSessionAlreadyOpenError);
    await first;
  });
  expect(await db.register_sessions.find().exec()).toHaveLength(1);
  expect(writes).toHaveBeenCalledTimes(1);
  expect((await stored()).lateAnswer?.answer).toBe('paid_out');
});

it('O12 after closing, none of the three answers is unlisted again', async () => {
  const result = await view(refund(), refund({ cash: 500 }, 's'), refund({ card: 500 }, 't'));
  await open(result, [paid, { ...later, refundId: 's' }]);
  await close(result, { cash: 9500 }, ['s']);
  expect(result.current.unlistedRefunds).toEqual([]);
  expect((await stored('t')).lateAnswer?.answer).toBe('no_cash');
});

it('O13 a failed refund write prevents session insertion', async () => {
  const result = await view(refund());
  db.pos_refunds.preSave(() => { throw new Error('refund write failed'); }, false);
  await expect(result.current.actions.openSession({ ...opening, lateRefunds: [later] })).rejects.toThrow('refund write failed');
  await noSession();
});

it('O14 an admin refusal before close removes the not_yet refund from the drawer and Z', async () => {
  const result = await view(refund());
  await open(result, [later]);
  expect(result.current.expected).toEqual({ cash: 9500 });
  await act(async () => {
    await db.pos_orders.insert({
      id: 'sale', saleId: 'sale', currency: 'EUR', createdAt: at, updatedAt: at, sessionId: 'A',
      lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
      subtotalMinor: 500, discountMinor: 0, taxMinor: 0, totalMinor: 500, commandId: 'sale', syncStatus: 'rejected',
      error: { code: 'platform_error', message: 'Refused', data: { platformCode: 'TALLY_ADMIN_REJECTED' } },
    });
  });
  await waitFor(() => expect(result.current.expected).toEqual({ cash: 10000 }));
  const z = await close(result, { cash: 10000 }, []);
  expect(z.breakdowns).not.toHaveProperty('late_refunds');
  expect(z.breakdowns).not.toHaveProperty('noted_late_refunds');
  expect(result.current.unlistedRefunds).toEqual([]);
});

it('O5 a failed fresh refund read rejects before opening', async () => {
  const result = await view(refund());
  vi.spyOn(db.pos_refunds.storageInstance, 'query').mockRejectedValueOnce(new Error('refund read failed'));
  await expect(result.current.actions.openSession({ ...opening, lateRefunds: [paid] })).rejects.toThrow('refund read failed');
  await noSession();
  expect(await stored()).toEqual(refund());
});

it.each([
  { status: 'rejected' as const }, { appliedSessionId: 'other' },
  { lateAnswer: { sessionId: 'other', answer: 'paid_out' as const, by: '8', at } },
])('O5 the write refuses a change after the fresh read: %j', async (change) => {
  const result = await view(refund());
  const doc = await db.pos_refunds.findOne('r').exec(true);
  const storage = db.pos_refunds.storageInstance;
  const query = storage.query.bind(storage);
  vi.spyOn(storage, 'query').mockImplementationOnce(async (input) => {
    const snapshot = await query(input);
    await doc.incrementalPatch(change);
    return snapshot;
  });
  await act(async () => {
    await expect(result.current.actions.openSession({ ...opening, lateRefunds: [later] })).rejects.toBeInstanceOf(RegisterLateRefundsChangedError);
  });
  await noSession();
  expect(await stored()).toEqual({ ...refund(), ...change });
});
