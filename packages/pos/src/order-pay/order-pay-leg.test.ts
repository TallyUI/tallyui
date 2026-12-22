import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError } from '@tallyui/core';
import type { OrderPay, OrderPayReading, StoreOrder } from '@tallyui/core';
import { createOrderPayLeg, ORDER_PAY_POLL_MS, ORDER_PAY_POLL_WINDOW_MS, orderPayGate, orderPayLocksTill } from './index';
import type { OrderPayJournalEntry, OrderPayLegDeps, OrderPayLegState, OrderPayOpenInput } from './index';
import { ORDER_PAY_READ_TIMEOUT_MS } from './order-pay-leg';

const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method =>
  vi.spyOn(console, method).mockImplementation(() => {}));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  expect(JSON.stringify(logs.map(spy => spy.mock.calls))).not.toContain('SECRET');
});
afterAll(() => {
  for (const spy of logs) spy.mockRestore();
});

const now = '2026-12-20T12:00:00Z';
const paidAt = '2026-12-20T12:00:15Z';
const context = { connectorId: 'shop', baseUrl: 'https://shop.test', headers: {} };
const input: OrderPayOpenInput = {
  saleId: 'sale', storeOrderId: '42', supported: true, online: true, tillPayments: [],
  sessionsOn: true, session: { id: 's1', registerId: 'r1' },
};
const entry: OrderPayJournalEntry = {
  attemptId: 'a1', saleId: 'sale', storeOrderId: '42', sessionId: 's1', registerId: 'r1',
  currency: 'EUR', readTotalMinor: 1000, drawerMethodIds: ['cod'],
  state: 'open', openedAt: now, updatedAt: now,
};
const payable: OrderPayReading = {
  status: 'payable', orderId: '42', currency: 'EUR', totalMinor: 1000, methods: [],
  drawerMethodIds: ['cod'],
  page: {
    origin: 'https://shop.test',
    withToken: t => `https://shop.test/checkout/order-pay/42/?pay_for_order=1&key=wc_order_SECRET&wcpos_jwt=${t}`,
  },
};

function order(fields: Partial<StoreOrder> = {}): StoreOrder {
  return {
    id: '42', reference: '42', status: 'pending', placedAt: now, currency: 'EUR', pricesIncludeTax: true,
    customer: null, lines: [], fees: [], shipping: [], coupons: [], taxLines: [], refunds: [],
    discountMinor: 0, discountTaxMinor: 0, taxMinor: 0, totalMinor: 1000,
    payments: [], needsPayment: true, ...fields,
  };
}

function paid(method: string, amountMinor = 1000) {
  return order({ status: 'completed', paidAt, needsPayment: false, totalMinor: amountMinor, payments: [{ method, amountMinor }] });
}

function setup(answer = order()) {
  const entries = new Map<string, OrderPayJournalEntry>();
  const journal = {
    get: vi.fn(async (saleId: string) => entries.get(saleId)),
    put: vi.fn(async (value: OrderPayJournalEntry) => { entries.set(value.saleId, value); }),
  };
  const frame = { show: vi.fn(), close: vi.fn() };
  const read = vi.fn<OrderPay['read']>().mockResolvedValue(payable);
  const getOrders = vi.fn<OrderPayLegDeps['getOrders']>().mockResolvedValue([answer]);
  const token = vi.fn<OrderPayLegDeps['token']>(() => 'jwt-SECRET');
  const deps = {
    orderPay: { read }, getOrders, context, frame, journal, token,
    newAttemptId: () => 'a1', now: () => now,
  };
  const leg = createOrderPayLeg(deps);
  const states: OrderPayLegState[] = [];
  leg.subscribe(state => states.push(state));
  return { leg, deps, states, read, getOrders, journal, entries, frame, token };
}

describe('order-pay leg', () => {
  it("records cod to the open session's drawer", async () => {
    const payment = { id: 'p1', method: 'cod', title: 'Cash on delivery', kind: 'cash', amountMinor: 1000 } as const;
    const { leg, states, journal, read, getOrders, frame, entries } = setup(order({ payments: [payment], paidAt }));
    expect(leg.getState()).toEqual({ status: 'idle' });
    await leg.open(input);
    expect(read).toHaveBeenCalledWith(context, '42');
    expect(journal.put).toHaveBeenCalledWith(entry);
    expect(journal.put).toHaveBeenCalledBefore(frame.show);
    await leg.returned();
    expect(getOrders).toHaveBeenCalledWith(context, ['42']);
    const record = {
      attemptId: 'a1', saleId: 'sale', storeOrderId: '42', sessionId: 's1', registerId: 'r1',
      paidAt, currency: 'EUR', readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000,
      drawerMinor: 1000, payments: [{ ...payment, drawer: true }],
    };
    expect(states).toEqual([
      { status: 'reading', attemptId: 'a1' }, { status: 'open', attemptId: 'a1' },
      { status: 'confirming', attemptId: 'a1' }, { status: 'paid', attemptId: 'a1', record },
    ]);
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'paid', record });
  });

  it('refuses the page for a cash-payable store with no open register', async () => {
    const { leg, read, journal, frame } = setup();
    await leg.open({ ...input, session: null });
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'register_closed' });
    expect(read).toHaveBeenCalledWith(context, '42');
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('records pos_card as the store names it', async () => {
    const { leg } = setup(paid('pos_card'));
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method: 'pos_card', drawer: false }], drawerMinor: 0 },
    });
  });

  it.each(['stripe_terminal_for_woocommerce', 'sumup_device'])('records a server or device gateway as the store names it: %s', async method => {
    const { leg } = setup(paid(method));
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method, drawer: false }], drawerMinor: 0 },
    });
  });

  it('records a webview gateway as the store names it', async () => {
    const { leg } = setup(paid('stripe'));
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method: 'stripe', drawer: false }], drawerMinor: 0 },
    });
  });

  it('a pos_cash payment is never tagged to the drawer', async () => {
    const { leg } = setup(paid('pos_cash'));
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method: 'pos_cash', drawer: false }], drawerMinor: 0 },
    });
  });

  it('cod outside the drawer set is recorded with no drawer', async () => {
    const { leg, read } = setup(paid('cod'));
    read.mockResolvedValue({ ...payable, drawerMethodIds: [] });
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method: 'cod', drawer: false }], drawerMinor: 0 },
    });
  });

  it('cod in the drawer set goes to the drawer', async () => {
    const { leg } = setup(paid('cod'));
    await leg.open({ ...input, session: null });
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'register_closed' });
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method: 'cod', drawer: true }], drawerMinor: 1000 },
    });
  });

  it('an empty drawer set needs no register', async () => {
    const { leg, entries, read } = setup(paid('cod'));
    read.mockResolvedValue({ ...payable, drawerMethodIds: [] });
    await leg.open({ ...input, session: null });
    expect(leg.getState()).toEqual({ status: 'open', attemptId: 'a1' });
    expect(entries.get('sale')).not.toHaveProperty('sessionId');
    expect(entries.get('sale')).not.toHaveProperty('registerId');
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method: 'cod', drawer: false }], drawerMinor: 0 },
    });
  });

  it('sessions off: the page opens with no register and tags no drawer', async () => {
    const { leg, entries, frame } = setup(paid('cod'));
    await leg.open({ ...input, sessionsOn: false, session: null });
    expect(leg.getState()).toEqual({ status: 'open', attemptId: 'a1' });
    expect(frame.show).toHaveBeenCalledTimes(1);
    expect(entries.get('sale')).toMatchObject({ state: 'open', drawerMethodIds: [] });
    expect(entries.get('sale')).not.toHaveProperty('sessionId');
    expect(entries.get('sale')).not.toHaveProperty('registerId');
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method: 'cod', drawer: false }], drawerMinor: 0 },
    });
  });

  it('sessions off ignores a session it is handed', async () => {
    const { leg, entries } = setup(paid('cod'));
    await leg.open({ ...input, sessionsOn: false });
    expect(entries.get('sale')).toMatchObject({ state: 'open', drawerMethodIds: [] });
    expect(entries.get('sale')).not.toHaveProperty('sessionId');
    expect(entries.get('sale')).not.toHaveProperty('registerId');
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { payments: [{ method: 'cod', drawer: false }], drawerMinor: 0 },
    });
    expect(entries.get('sale')?.record).not.toHaveProperty('sessionId');
    expect(entries.get('sale')?.record).not.toHaveProperty('registerId');
  });

  it('an unpaid return records nothing', async () => {
    const { leg, entries } = setup();
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toStrictEqual({ status: 'not_paid', attemptId: 'a1' });
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'not_paid' });
  });

  it('an on-hold order locks the tender', async () => {
    const { leg, entries } = setup(order({ status: 'on-hold', needsPayment: false }));
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'awaiting' });
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'check_order', checkReason: 'awaiting' });
  });

  it.each([
    ['rejection', new Error('unreadable')],
    ['order missing', [order({ ...paid('stripe'), id: '41' })]],
    ['unreadable payment record', [order({ paymentRecordUnreadable: true })]],
    ['currency differs', [order({ currency: 'USD' })]],
    ['zero amount', [paid('pos_card', 0)]],
  ] as const)('an unreadable return read locks the tender: %s', async (_, result) => {
    const { leg, getOrders, entries } = setup();
    if (result instanceof Error) getOrders.mockRejectedValueOnce(result);
    else getOrders.mockResolvedValueOnce([...result]);
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'unreadable' });
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'check_order', checkReason: 'unreadable' });
  });

  it('records what the store says was paid, not the read total', async () => {
    const { leg } = setup(paid('stripe', 900));
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toMatchObject({
      status: 'paid', record: { paidMinor: 900, storeTotalMinor: 900, readTotalMinor: 1000, payments: [{ amountMinor: 900 }] },
    });
  });

  it('offline at return locks, then reconciles', async () => {
    const { leg, getOrders, entries, deps } = setup(paid('cod'));
    getOrders.mockRejectedValueOnce({ code: 'network' });
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'offline' });
    expect(entries.get('sale')).toEqual({ ...entry, state: 'check_order', checkReason: 'offline' });
    const restarted = createOrderPayLeg(deps);
    await restarted.reconcile('sale', { tillPayments: [] });
    expect(restarted.getState()).toMatchObject({ status: 'paid', record: { paidMinor: 1000, sessionId: 's1', drawerMinor: 1000 } });
    expect(entries.get('sale')).not.toHaveProperty('checkReason');
  });

  it('a store read that hangs locks the tender as offline', async () => {
    const { leg, getOrders, entries, journal } = setup();
    let answer!: (orders: StoreOrder[]) => void;
    getOrders.mockImplementationOnce(() => new Promise(resolve => {
      answer = resolve;
    }));
    await leg.open(input);
    const returning = leg.returned();
    await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS - 1);
    expect(leg.getState()).toEqual({ status: 'confirming', attemptId: 'a1' });
    await vi.advanceTimersByTimeAsync(1);
    const locked = { status: 'check_order', attemptId: 'a1', reason: 'offline' };
    expect(leg.getState()).toEqual(locked);
    await returning;
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'check_order', checkReason: 'offline' });
    answer([paid('cod')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(leg.getState()).toEqual(locked);
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'check_order', checkReason: 'offline' });
    expect(journal.put).toHaveBeenCalledTimes(2);
  });

  it('an order-pay read that hangs refuses offline', async () => {
    const { leg, read, journal, frame } = setup();
    let answer!: (reading: OrderPayReading) => void;
    read.mockImplementationOnce(() => new Promise(resolve => {
      answer = resolve;
    }));
    const opening = leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS - 1);
    expect(leg.getState()).toEqual({ status: 'reading', attemptId: 'a1' });
    await vi.advanceTimersByTimeAsync(1);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    await opening;
    answer(payable);
    await vi.advanceTimersByTimeAsync(0);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('records once on a double return', async () => {
    const { leg, states, journal, getOrders, frame } = setup(paid('pos_card'));
    await leg.open(input);
    await Promise.all([leg.returned(), leg.returned()]);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_MS);
    expect(getOrders).toHaveBeenCalledTimes(1);
    expect(states.filter(state => state.status === 'paid')).toHaveLength(1);
    expect(journal.put.mock.calls.filter(([value]) => value.record)).toHaveLength(1);
    expect(frame.close).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['unsent leg', { method: 'cash', sent: false }],
    ['sent leg', { method: 'cash', sent: true }],
    ['old pos_card leg', { method: 'pos_card' }],
  ] as const)('never opens the page for a sale with a till payment: %s', async (_, payment) => {
    const { leg, read, frame } = setup();
    await leg.open({ ...input, tillPayments: [payment] });
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'till_payment' });
    expect(read).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('part paid locks the tender', async () => {
    const { leg } = setup(order({ payments: [{ method: 'pos_card', amountMinor: 500 }] }));
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'unclear' });
  });

  it('a paid date with no payment locks the tender', async () => {
    for (const answer of [order({ paidAt }), order({ needsPayment: undefined })]) {
      const { leg } = setup(answer);
      await leg.open(input);
      await leg.returned();
      expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'unclear' });
    }
  });

  it('keeps the pay link and token out of state, journal, errors and logs', async () => {
    const { leg, states, journal, frame, getOrders } = setup();
    getOrders.mockRejectedValueOnce(new Error('wc_order_SECRET jwt-SECRET'));
    await leg.open(input);
    await leg.returned();
    expect(frame.show).toHaveBeenCalledTimes(1);
    expect(frame.show).toHaveBeenCalledWith('https://shop.test/checkout/order-pay/42/?pay_for_order=1&key=wc_order_SECRET&wcpos_jwt=jwt-SECRET');
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'unreadable' });
    expect(JSON.stringify(states)).not.toContain('SECRET');
    expect(JSON.stringify(journal.put.mock.calls)).not.toContain('SECRET');
    expect(JSON.stringify(logs.map(spy => spy.mock.calls))).not.toContain('SECRET');
  });

  it('opens one page for a double press', async () => {
    const { leg, read, journal, frame } = setup();
    await Promise.all([leg.open(input), leg.open(input)]);
    expect(journal.get).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(journal.put).toHaveBeenCalledTimes(1);
    expect(journal.put).toHaveBeenCalledWith(entry);
    expect(frame.show).toHaveBeenCalledTimes(1);
  });

  it('refuses a second attempt while one is open or paid', async () => {
    const { leg, entries, read } = setup();
    for (const state of ['open', 'check_order', 'paid'] as const) {
      entries.set('sale', { ...entry, state });
      await leg.open(input);
      expect(leg.getState()).toEqual({ status: 'refused', reason: state === 'paid' ? 'paid' : 'attempt_open' });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('ignores a paid message the store does not confirm', async () => {
    const { leg, getOrders, frame } = setup();
    await leg.open(input);
    await leg.bridgePaid();
    expect(getOrders).toHaveBeenCalledTimes(1);
    expect(leg.getState()).toEqual({ status: 'open', attemptId: 'a1' });
    expect(frame.close).not.toHaveBeenCalled();
    getOrders.mockResolvedValueOnce([paid('stripe')]);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_MS);
    expect(getOrders).toHaveBeenCalledTimes(2);
    expect(leg.getState()).toMatchObject({ status: 'paid', record: { paidMinor: 1000 } });
  });

  it('locks tender after the poll window', async () => {
    const { leg, frame, entries, getOrders } = setup();
    getOrders.mockRejectedValueOnce({ code: 'network' });
    await leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_WINDOW_MS - 1);
    expect(leg.getState().status).toBe('open');
    await vi.advanceTimersByTimeAsync(1);
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'timeout' });
    expect(frame.close).toHaveBeenCalledTimes(1);
    expect(entries.get('sale')).toEqual({ ...entry, state: 'check_order', checkReason: 'timeout' });
  });

  it('completes on the poll without a return', async () => {
    const { leg, frame, getOrders } = setup(paid('stripe'));
    await leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_MS - 1);
    expect(getOrders).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(leg.getState()).toMatchObject({ status: 'paid', record: { paidMinor: 1000 } });
    expect(frame.close).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_WINDOW_MS);
    expect(getOrders).toHaveBeenCalledTimes(1);
  });

  it('cancel after the store took the money still records', async () => {
    const { leg, entries, frame } = setup(paid('cod'));
    await leg.open(input);
    await leg.cancel();
    expect(leg.getState()).toMatchObject({ status: 'paid', record: { paidMinor: 1000 } });
    expect(entries.get('sale')).toMatchObject({ state: 'paid', record: { drawerMinor: 1000 } });
    expect(frame.close).toHaveBeenCalledTimes(1);
  });

  it('cancel while reading opens nothing', async () => {
    const { leg, read, journal, frame, token } = setup();
    let answer!: (reading: OrderPayReading) => void;
    const reading = new Promise<void>(started => {
      read.mockImplementationOnce(() => new Promise(resolve => {
        answer = resolve;
        started();
      }));
    });
    const opening = leg.open(input);
    await reading;
    expect(leg.getState().status).toBe('reading');
    await leg.cancel();
    answer(payable);
    await opening;
    expect(leg.getState()).toEqual({ status: 'cancelled' });
    expect(token).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('T1 token read that rejects refuses no_token', async () => {
    const { leg, token, journal, frame } = setup();
    token.mockRejectedValueOnce(new Error('x'));
    await leg.open(input);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'no_token' });
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('T2 cancel while the token is read opens nothing', async () => {
    const { leg, token, journal, frame } = setup();
    let answer!: (value: string) => void;
    const reading = new Promise<void>(started => {
      token.mockImplementationOnce(() => new Promise<string>(resolve => {
        answer = resolve;
        started();
      }));
    });
    const opening = leg.open(input);
    await reading;
    await leg.cancel();
    answer('jwt-SECRET');
    await opening;
    expect(leg.getState()).toEqual({ status: 'cancelled' });
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('Token limit K1 refuses offline at the limit when the token never answers', async () => {
    const { leg, token, journal, frame } = setup();
    token.mockReturnValueOnce(new Promise<string>(() => {}));
    const opening = leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS - 1);
    expect(leg.getState()).toEqual({ status: 'reading', attemptId: 'a1' });
    await vi.advanceTimersByTimeAsync(1);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    await opening;
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('Token limit K2 honours cancellation before the token times out', async () => {
    const { leg, token, journal, frame } = setup();
    token.mockReturnValueOnce(new Promise<string>(() => {}));
    const opening = leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS - 1);
    expect(token).toHaveBeenCalledTimes(1);
    await leg.cancel();
    await vi.advanceTimersByTimeAsync(1);
    expect(leg.getState()).toEqual({ status: 'cancelled' });
    await opening;
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('Token limit K3 ignores a token that arrives after the limit', async () => {
    const { leg, token, journal, frame } = setup();
    let answer!: (value: string) => void;
    token.mockReturnValueOnce(new Promise<string>(resolve => { answer = resolve; }));
    const opening = leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    await opening;
    answer('jwt-SECRET');
    await vi.advanceTimersByTimeAsync(0);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('Token limit K4 handles a token rejection after the limit and stays offline', async () => {
    const { leg, token, journal, frame } = setup();
    let fail!: (error: Error) => void;
    token.mockReturnValueOnce(new Promise<string>((_, reject) => { fail = reject; }));
    const opening = leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    await opening;
    fail(new Error('late rejection'));
    await vi.advanceTimersByTimeAsync(0);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('Token limit K5 opens on a second attempt after the first token times out', async () => {
    const { leg, token } = setup();
    token.mockReturnValueOnce(new Promise<string>(() => {}));
    const opening = leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    await opening;
    await leg.open(input);
    expect(token).toHaveBeenCalledTimes(2);
    expect(leg.getState().status).toBe('open');
  });

  it('Token limit K6 leaves a disposed leg unchanged when the token times out', async () => {
    const { leg, token, states } = setup();
    token.mockReturnValueOnce(new Promise<string>(() => {}));
    const opening = leg.open(input);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS - 1);
    expect(token).toHaveBeenCalledTimes(1);
    leg.dispose();
    await vi.advanceTimersByTimeAsync(1);
    await opening;
    expect(states).toEqual([{ status: 'reading', attemptId: 'a1' }]);
  });

  it.each([
    ['T3 cancel while the open entry is written closes it as not paid', false],
    ['T3b a failed not_paid write after a cancel still cancels', true],
  ] as const)('%s', async (_, failClose) => {
    const { leg, journal, entries, frame } = setup();
    let finish!: () => void;
    const writing = new Promise<void>(started => {
      journal.put.mockImplementationOnce(value => new Promise<void>(resolve => {
        finish = () => {
          entries.set(value.saleId, value);
          resolve();
        };
        started();
      }));
    });
    if (failClose) journal.put.mockRejectedValueOnce(new Error('write failed'));
    const opening = leg.open(input);
    await writing;
    await leg.cancel();
    finish();
    await opening;
    expect(leg.getState()).toEqual({ status: 'cancelled' });
    expect(frame.show).not.toHaveBeenCalled();
    expect(journal.put).toHaveBeenCalledTimes(2);
    expect(entries.get('sale')).toMatchObject({ attemptId: 'a1', state: failClose ? 'open' : 'not_paid' });
    if (!failClose) {
      await leg.open(input);
      expect(leg.getState()).toEqual({ status: 'open', attemptId: 'a1' });
    }
  });

  it.each(['check_order', 'refused', 'cancelled', 'not_paid'] as const)('T4 reconcile runs from a resting state: %s', async status => {
    const { leg, getOrders, token, entries } = setup();
    if (status === 'refused') {
      await leg.open({ ...input, supported: false });
    } else if (status === 'cancelled') {
      let answer!: (value: string) => void;
      const reading = new Promise<void>(started => {
        token.mockImplementationOnce(() => new Promise<string>(resolve => {
          answer = resolve;
          started();
        }));
      });
      const opening = leg.open(input);
      await reading;
      await leg.cancel();
      answer('jwt-SECRET');
      await opening;
    } else {
      if (status === 'check_order') getOrders.mockResolvedValueOnce([order({ status: 'on-hold', needsPayment: false })]);
      await leg.open(input);
      await leg.returned();
    }
    expect(leg.getState().status).toBe(status);
    getOrders.mockClear();
    getOrders.mockResolvedValue([order()]);
    entries.set(entry.saleId, entry);
    await leg.reconcile(entry.saleId, { tillPayments: [] });
    expect(getOrders).toHaveBeenCalledTimes(1);
    expect(leg.getState()).toEqual({ status: 'not_paid', attemptId: 'a1' });
    expect(entries.get('sale')).toEqual({ ...entry, state: 'not_paid' });
  });

  it('T5 reconcile does nothing while an attempt runs', async () => {
    const { leg, getOrders, entries } = setup();
    await leg.open(input);
    entries.set(entry.saleId, entry);
    await leg.reconcile(entry.saleId, { tillPayments: [] });
    expect(leg.getState()).toEqual({ status: 'open', attemptId: 'a1' });
    expect(getOrders).not.toHaveBeenCalled();
  });

  const paidRecord = {
    attemptId: 'a1', saleId: 'sale', storeOrderId: '42', sessionId: 's1', registerId: 'r1',
    paidAt, currency: 'EUR', readTotalMinor: 1000, storeTotalMinor: 900, paidMinor: 900,
    drawerMinor: 0, payments: [{ method: 'stripe', amountMinor: 900, drawer: false }],
  };

  it.each([
    entry,
    { ...entry, state: 'check_order' },
    { ...entry, state: 'paid', record: paidRecord },
  ] satisfies OrderPayJournalEntry[])('T6 reconcile never reads over a till payment: $state', async e => {
    const { leg, getOrders, journal, entries } = setup();
    entries.set(e.saleId, e);
    await leg.reconcile(e.saleId, { tillPayments: [{}] });
    if (e.state === 'paid') {
      expect(leg.getState()).toEqual({ status: 'paid', attemptId: 'a1', record: paidRecord });
    } else {
      expect(leg.getState()).toEqual({ status: 'refused', reason: 'till_payment' });
    }
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
  });

  it('T7 bridgePaid and the timer poll record once', async () => {
    const { leg, getOrders, states, journal } = setup(paid('pos_cash'));
    let answer!: (orders: StoreOrder[]) => void;
    getOrders.mockImplementationOnce(() => new Promise(resolve => {
      answer = resolve;
    }));
    await leg.open(input);
    const bridge = leg.bridgePaid();
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_MS);
    answer([paid('pos_cash')]);
    await bridge;
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_MS);
    expect(getOrders).toHaveBeenCalledTimes(1);
    expect(states.filter(state => state.status === 'paid')).toHaveLength(1);
    expect(journal.put.mock.calls.filter(([value]) => value.state === 'paid')).toHaveLength(1);
  });

  it('T8 reconcile waits out a pending settle write', async () => {
    const { leg, journal, entries, getOrders } = setup();
    await leg.open(input);
    let finish!: () => void;
    const writing = new Promise<void>(started => {
      journal.put.mockImplementationOnce(value => new Promise<void>(resolve => {
        finish = () => {
          entries.set(value.saleId, value);
          resolve();
        };
        started();
      }));
    });
    const returning = leg.returned();
    await writing;
    expect(leg.getState()).toEqual({ status: 'not_paid', attemptId: 'a1' });
    getOrders.mockResolvedValue([paid('pos_cash')]);
    await leg.reconcile('sale', { tillPayments: [] });
    expect(journal.get).toHaveBeenCalledTimes(1);
    expect(getOrders).toHaveBeenCalledTimes(1);
    expect(leg.getState()).toEqual({ status: 'not_paid', attemptId: 'a1' });
    finish();
    await returning;
    expect(entries.get('sale')).toEqual({ ...entry, state: 'not_paid' });
    expect(journal.put).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'paid' }));
  });

  it("T9 reconcile ignores another attempt's entry", async () => {
    const { leg, deps, entries, getOrders, journal } = setup(order({ status: 'on-hold', needsPayment: false }));
    deps.newAttemptId = () => 'a2';
    await leg.open(input);
    await leg.returned();
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a2', reason: 'awaiting' });
    entries.set('sale', entry);
    getOrders.mockClear();
    journal.put.mockClear();
    await leg.reconcile('sale', { tillPayments: [] });
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a2', reason: 'awaiting' });
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
  });

  it.each(['missing', 'rejects'])('T10 reconcile with no stored entry or a failing journal read changes nothing: %s', async failure => {
    const { leg, deps, entries, getOrders, journal } = setup(order({ status: 'on-hold', needsPayment: false }));
    deps.newAttemptId = () => 'a2';
    await leg.open(input);
    await leg.returned();
    if (failure === 'missing') entries.delete('sale');
    else journal.get.mockRejectedValueOnce(new Error('x'));
    getOrders.mockClear();
    await leg.reconcile('sale', { tillPayments: [] });
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a2', reason: 'awaiting' });
    expect(getOrders).not.toHaveBeenCalled();
  });

  it('T11 open does nothing while reconcile reads the journal', async () => {
    const { leg, journal, read } = setup();
    let answer!: (value: OrderPayJournalEntry | undefined) => void;
    journal.get.mockImplementationOnce(() => new Promise(resolve => {
      answer = resolve;
    }));
    const reconciling = leg.reconcile('sale', { tillPayments: [] });
    await leg.open(input);
    expect(read).not.toHaveBeenCalled();
    answer(undefined);
    await reconciling;
  });

  it('reconciles a paid entry without a read', async () => {
    const { leg, getOrders, journal, entries } = setup();
    entries.set(entry.saleId, { ...entry, state: 'paid', record: paidRecord });
    await leg.reconcile(entry.saleId, { tillPayments: [] });
    expect(leg.getState()).toEqual({ status: 'paid', attemptId: 'a1', record: paidRecord });
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
  });

  it('reconciles a journaled attempt on start', async () => {
    const { leg, entries, states } = setup();
    entries.set(entry.saleId, entry);
    await leg.reconcile(entry.saleId, { tillPayments: [] });
    expect(states).toEqual([{ status: 'confirming', attemptId: 'a1' }, { status: 'not_paid', attemptId: 'a1' }]);
    expect(entries.get('sale')).toEqual({ ...entry, state: 'not_paid' });
  });

  it.each(['open', 'check_order', 'not_paid', 'paid'] as const)('locks the till while an attempt is open, checking, not paid or paid: %s', state => {
    expect(orderPayLocksTill({ ...entry, state })).toBe(true);
  });

  it('no attempt leaves the till free', async () => {
    const { leg, getOrders, journal } = setup();
    expect(orderPayLocksTill(undefined)).toBe(false);
    expect(await leg.releaseTill('sale')).toBe(true);
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
  });

  it('a not-paid attempt frees the till only after a store read shows it unpaid', async () => {
    const { leg, deps, entries, states, getOrders, journal } = setup();
    const releasedAt = '2026-12-20T12:01:00Z';
    deps.now = () => releasedAt;
    entries.set('sale', { ...entry, state: 'not_paid', checkReason: 'offline', record: paidRecord });
    expect(orderPayLocksTill(entries.get('sale'))).toBe(true);
    expect(await leg.releaseTill('sale')).toBe(true);
    expect(getOrders).toHaveBeenCalledExactlyOnceWith(context, ['42']);
    expect(getOrders).toHaveBeenCalledBefore(journal.put);
    expect(states).toEqual([{ status: 'confirming', attemptId: 'a1' }, { status: 'not_paid', attemptId: 'a1' }]);
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'released', updatedAt: releasedAt });
    expect(orderPayLocksTill(entries.get('sale'))).toBe(false);
    expect(await leg.releaseTill('sale')).toBe(true);
    expect(getOrders).toHaveBeenCalledTimes(1);
    expect(journal.put).toHaveBeenCalledTimes(1);
  });

  it('a not-paid attempt the store now shows paid keeps the till locked and records', async () => {
    const { leg, entries, getOrders, states } = setup(paid('cod'));
    entries.set('sale', { ...entry, state: 'not_paid', attemptId: 'prior' });
    expect(await leg.releaseTill('sale')).toBe(false);
    expect(getOrders).toHaveBeenCalledExactlyOnceWith(context, ['42']);
    const record = {
      attemptId: 'prior', saleId: 'sale', storeOrderId: '42', sessionId: 's1', registerId: 'r1',
      paidAt, currency: 'EUR', readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000,
      drawerMinor: 1000, payments: [{ method: 'cod', amountMinor: 1000, drawer: true }],
    };
    expect(states).toEqual([
      { status: 'confirming', attemptId: 'prior' }, { status: 'paid', attemptId: 'prior', record },
    ]);
    expect(entries.get('sale')).toStrictEqual({ ...entry, attemptId: 'prior', state: 'paid', record });
    expect(orderPayLocksTill(entries.get('sale'))).toBe(true);
  });

  it('a not-paid attempt that cannot be read keeps the till locked', async () => {
    for (const failure of ['timeout', 'offline']) {
      const { leg, entries, getOrders } = setup();
      entries.set('sale', { ...entry, state: 'not_paid' });
      if (failure === 'timeout') getOrders.mockImplementationOnce(() => new Promise(() => {}));
      else getOrders.mockRejectedValueOnce({ code: 'network' });
      const releasing = leg.releaseTill('sale');
      if (failure === 'timeout') {
        await vi.advanceTimersByTimeAsync(ORDER_PAY_READ_TIMEOUT_MS - 1);
        expect(leg.getState()).toEqual({ status: 'confirming', attemptId: 'a1' });
        await vi.advanceTimersByTimeAsync(1);
      }
      expect(await releasing).toBe(false);
      expect(getOrders).toHaveBeenCalledExactlyOnceWith(context, ['42']);
      expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'offline' });
      expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'check_order', checkReason: 'offline' });
      expect(orderPayLocksTill(entries.get('sale'))).toBe(true);
    }
  });

  it.each(['open', 'check_order'] as const)('an open or checking attempt never frees the till without a store answer: %s', async state => {
    const { leg, entries, getOrders, journal } = setup();
    entries.set('sale', { ...entry, state });
    expect(await leg.releaseTill('sale')).toBe(false);
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
    expect(orderPayLocksTill(entries.get('sale'))).toBe(true);
  });

  it('a failed release write keeps the till locked', async () => {
    const { leg, entries, getOrders, journal } = setup();
    entries.set('sale', { ...entry, state: 'not_paid' });
    journal.put.mockRejectedValueOnce(new Error('write failed'));
    expect(await leg.releaseTill('sale')).toBe(false);
    expect(getOrders).toHaveBeenCalledExactlyOnceWith(context, ['42']);
    expect(journal.put).toHaveBeenCalledExactlyOnceWith({ ...entry, state: 'released' });
    expect(leg.getState()).toEqual({ status: 'not_paid', attemptId: 'a1' });
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'not_paid' });
    expect(orderPayLocksTill(entries.get('sale'))).toBe(true);
  });

  it('a released attempt lets the page open again', () => {
    expect(orderPayGate({ ...input, journalEntry: { ...entry, state: 'released' } })).toEqual({ open: true });
  });

  it('a released attempt the store later shows paid records under that attempt', async () => {
    const { leg, deps, entries, read, getOrders, frame, states } = setup(paid('cod'));
    entries.set('sale', { ...entry, state: 'released' });
    deps.newAttemptId = () => 'a2';
    read.mockResolvedValue({ status: 'refused', orderId: '42', reason: 'paid' });
    await leg.open(input);
    expect(getOrders).toHaveBeenCalledExactlyOnceWith(context, ['42']);
    const record = {
      attemptId: 'a1', saleId: 'sale', storeOrderId: '42', sessionId: 's1', registerId: 'r1',
      paidAt, currency: 'EUR', readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000,
      drawerMinor: 1000, payments: [{ method: 'cod', amountMinor: 1000, drawer: true }],
    };
    expect(states.slice(1)).toEqual([
      { status: 'confirming', attemptId: 'a1' }, { status: 'paid', attemptId: 'a1', record },
    ]);
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'paid', record });
    expect(orderPayLocksTill(entries.get('sale'))).toBe(true);
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('reconcile leaves a released attempt alone', async () => {
    const { leg, entries, read, getOrders, journal, states, frame, token } = setup(paid('cod'));
    entries.set('sale', { ...entry, state: 'released' });
    await leg.reconcile('sale', { tillPayments: [] });
    expect(leg.getState()).toEqual({ status: 'idle' });
    expect(states).toEqual([]);
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'released' });
    expect(journal.put).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(getOrders).not.toHaveBeenCalled();
    expect(token).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
    expect(frame.close).not.toHaveBeenCalled();
  });

  it('releaseTill keeps the till locked when the journal cannot be read', async () => {
    const { leg, journal, getOrders } = setup();
    journal.get.mockRejectedValueOnce(new Error('read failed'));
    expect(await leg.releaseTill('sale')).toBe(false);
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
    expect(await leg.releaseTill('sale')).toBe(true);
  });

  it('releaseTill never reads over a paid entry', async () => {
    const { leg, entries, journal, getOrders } = setup();
    entries.set('sale', { ...entry, state: 'paid', record: paidRecord });
    expect(await leg.releaseTill('sale')).toBe(false);
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
  });

  it('releaseTill refuses a different attempt after an unpaid return', async () => {
    const { leg, entries, getOrders, journal } = setup();
    await leg.open(input);
    await leg.returned();
    entries.set('sale', { ...entry, state: 'not_paid', attemptId: 'a2' });
    getOrders.mockClear();
    journal.put.mockClear();
    expect(await leg.releaseTill('sale')).toBe(false);
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
    expect(leg.getState()).toEqual({ status: 'not_paid', attemptId: 'a1' });
  });

  it('releaseTill refuses a second release during the journal read', async () => {
    const { leg, entries, journal, getOrders } = setup();
    entries.set('sale', { ...entry, state: 'not_paid' });
    const first = leg.releaseTill('sale');
    expect(await leg.releaseTill('sale')).toBe(false);
    expect(await first).toBe(true);
    expect(journal.get).toHaveBeenCalledTimes(1);
    expect(getOrders).toHaveBeenCalledTimes(1);
  });

  it('releaseTill waits out an open attempt and its pending settle write', async () => {
    const { leg, journal, getOrders } = setup();
    await leg.open(input);
    expect(await leg.releaseTill('sale')).toBe(false);
    let finish!: () => void;
    journal.put.mockImplementationOnce(() => new Promise<void>(resolve => {
      finish = resolve;
    }));
    const returning = leg.returned();
    await vi.advanceTimersByTimeAsync(0);
    expect(leg.getState()).toEqual({ status: 'not_paid', attemptId: 'a1' });
    expect(await leg.releaseTill('sale')).toBe(false);
    expect(journal.get).toHaveBeenCalledTimes(1);
    expect(getOrders).toHaveBeenCalledTimes(1);
    finish();
    await returning;
  });

  it('releaseTill ignores an unpaid store answer after disposal', async () => {
    const { leg, entries, getOrders, journal } = setup();
    entries.set('sale', { ...entry, state: 'not_paid' });
    let answer!: (orders: StoreOrder[]) => void;
    getOrders.mockImplementationOnce(() => new Promise(resolve => {
      answer = resolve;
    }));
    const releasing = leg.releaseTill('sale');
    await vi.advanceTimersByTimeAsync(0);
    expect(leg.getState()).toEqual({ status: 'confirming', attemptId: 'a1' });
    leg.dispose();
    answer([order()]);
    expect(await releasing).toBe(false);
    expect(journal.put).not.toHaveBeenCalled();
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'not_paid' });
  });

  it('a not-paid attempt the store later shows paid records under that attempt', async () => {
    const { leg, deps, entries, read, getOrders, frame, states } = setup(paid('cod'));
    entries.set('sale', { ...entry, state: 'not_paid' });
    deps.newAttemptId = () => 'a2';
    read.mockResolvedValue({ status: 'refused', orderId: '42', reason: 'paid' });
    await leg.open(input);
    expect(getOrders).toHaveBeenCalledExactlyOnceWith(context, ['42']);
    const record = {
      attemptId: 'a1', saleId: 'sale', storeOrderId: '42', sessionId: 's1', registerId: 'r1',
      paidAt, currency: 'EUR', readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000,
      drawerMinor: 1000, payments: [{ method: 'cod', amountMinor: 1000, drawer: true }],
    };
    expect(states.slice(1)).toEqual([
      { status: 'confirming', attemptId: 'a1' }, { status: 'paid', attemptId: 'a1', record },
    ]);
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'paid', record });
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('a not-paid attempt for another store order is not recorded on a paid refusal', async () => {
    const { leg, deps, entries, read, getOrders, journal } = setup(paid('cod'));
    entries.set('sale', { ...entry, state: 'not_paid', storeOrderId: '99' });
    deps.newAttemptId = () => 'a2';
    read.mockResolvedValue({ status: 'refused', orderId: '42', reason: 'paid' });
    await leg.open(input);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'paid' });
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
  });

  it('a released attempt for another store order is not recorded on an in-motion refusal', async () => {
    const { leg, deps, entries, read, getOrders, journal } = setup(paid('cod'));
    entries.set('sale', { ...entry, state: 'released', storeOrderId: '99' });
    deps.newAttemptId = () => 'a2';
    read.mockResolvedValue({ status: 'refused', orderId: '42', reason: 'payment_in_motion' });
    await leg.open(input);
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'payment_in_motion' });
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
  });

  it('a not-paid attempt the store calls paid but shows unpaid locks the tender', async () => {
    const { leg, deps, entries, read, getOrders, frame } = setup();
    entries.set('sale', { ...entry, state: 'not_paid' });
    deps.newAttemptId = () => 'a2';
    read.mockResolvedValue({ status: 'refused', orderId: '42', reason: 'paid' });
    await leg.open(input);
    expect(getOrders).toHaveBeenCalledExactlyOnceWith(context, ['42']);
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'unclear' });
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'check_order', checkReason: 'unclear' });
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('a not-paid attempt with a payment in motion locks the tender', async () => {
    const { leg, deps, entries, read, getOrders, frame } = setup();
    entries.set('sale', { ...entry, state: 'not_paid' });
    deps.newAttemptId = () => 'a2';
    read.mockResolvedValue({ status: 'refused', orderId: '42', reason: 'payment_in_motion' });
    await leg.open(input);
    expect(getOrders).not.toHaveBeenCalled();
    expect(leg.getState()).toEqual({ status: 'check_order', attemptId: 'a1', reason: 'awaiting' });
    expect(entries.get('sale')).toStrictEqual({ ...entry, state: 'check_order', checkReason: 'awaiting' });
    expect(frame.show).not.toHaveBeenCalled();
  });

  it.each(['paid', 'payment_in_motion', 'no_methods'] as const)("passes on the store's refusal: %s", async reason => {
    const { leg, read, journal, frame, token } = setup();
    read.mockResolvedValueOnce({ status: 'refused', orderId: '42', reason, orderStatus: 'processing' });
    await leg.open(input);
    expect(leg.getState()).toEqual({ status: 'refused', reason, orderStatus: 'processing' });
    expect(token).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it.each([
    ['unauthorized', new ConnectorUnauthorizedError('sign in', 401)],
    ['offline', { code: 'network' }],
    ['unreadable', new Error('unreadable')],
  ] as const)('refuses when the pay link read fails: %s', async (reason, error) => {
    const { leg, read, frame } = setup();
    read.mockRejectedValueOnce(error);
    await leg.open(input);
    expect(leg.getState()).toEqual({ status: 'refused', reason });
    expect(frame.show).not.toHaveBeenCalled();
  });

  it('refuses when the store has no pay page or the till is offline', async () => {
    const { leg, read } = setup();
    await leg.open({ ...input, supported: false });
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'unsupported' });
    await leg.open({ ...input, online: false });
    expect(leg.getState()).toEqual({ status: 'refused', reason: 'offline' });
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['journal', 'null token', 'empty token'])('refuses when the journal or the token is missing: %s', async failure => {
    const { leg, journal, frame, token } = setup();
    if (failure === 'journal') journal.put.mockRejectedValueOnce(new Error('write failed'));
    else token.mockReturnValueOnce(failure === 'null token' ? null : '');
    await leg.open(input);
    expect(leg.getState()).toEqual({ status: 'refused', reason: failure === 'journal' ? 'journal_failed' : 'no_token' });
    if (failure !== 'journal') expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
  });

  it("T12 a listener's reconcile during the settle publish does nothing", async () => {
    const { leg, getOrders, journal, entries } = setup();
    await leg.open(input);
    getOrders.mockResolvedValue([paid('pos_cash')]);
    getOrders.mockResolvedValueOnce([order()]);
    const readsBefore = journal.get.mock.calls.length;
    let captured: OrderPayJournalEntry | undefined;
    let answer!: (value: OrderPayJournalEntry | undefined) => void;
    const pending = new Promise<OrderPayJournalEntry | undefined>(resolve => { answer = resolve; });
    journal.get.mockImplementationOnce(() => {
      captured = entries.get('sale');
      return pending;
    });
    let reconciled = false;
    leg.subscribe(state => {
      if (state.status !== 'not_paid' || reconciled) return;
      reconciled = true;
      void leg.reconcile('sale', { tillPayments: [] });
    });
    await leg.returned();
    answer(captured);
    await vi.advanceTimersByTimeAsync(0);
    expect(reconciled).toBe(true);
    expect(journal.get).toHaveBeenCalledTimes(readsBefore);
    expect(getOrders).toHaveBeenCalledTimes(1);
    expect(leg.getState()).toEqual({ status: 'not_paid', attemptId: 'a1' });
    expect(entries.get('sale')).toMatchObject({ state: 'not_paid' });
    expect(journal.put).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'paid' }));
  });

  it('T13 a disposed leg ignores its pending journal read', async () => {
    const { leg, journal, getOrders } = setup();
    let answer!: (value: OrderPayJournalEntry | undefined) => void;
    journal.get.mockImplementationOnce(() => new Promise(resolve => {
      answer = resolve;
    }));
    const r = leg.reconcile('sale', { tillPayments: [] });
    leg.dispose();
    answer(entry);
    await r;
    expect(getOrders).not.toHaveBeenCalled();
    expect(journal.put).not.toHaveBeenCalled();
    expect(leg.getState()).toEqual({ status: 'idle' });
  });

  it.each(['poll', 'confirm'] as const)('T14 a disposed leg ignores a pending paid read: %s', async via => {
    const { leg, getOrders, states, journal } = setup(paid('pos_cash'));
    await leg.open(input);
    let answer!: (orders: StoreOrder[]) => void;
    getOrders.mockImplementationOnce(() => new Promise(resolve => {
      answer = resolve;
    }));
    const started = via === 'poll' ? leg.bridgePaid() : leg.returned();
    expect(getOrders).toHaveBeenCalledTimes(1);
    leg.dispose();
    answer([paid('pos_cash')]);
    await started;
    expect(states.some(state => state.status === 'paid')).toBe(false);
    expect(journal.put).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'paid' }));
  });

  it('T15 a leg disposed while opening writes nothing more', async () => {
    const { leg, read, journal, frame } = setup();
    let answer!: (reading: OrderPayReading) => void;
    const reading = new Promise<void>(started => {
      read.mockImplementationOnce(() => new Promise(resolve => {
        answer = resolve;
        started();
      }));
    });
    const opening = leg.open(input);
    await reading;
    leg.dispose();
    answer(payable);
    await opening;
    expect(journal.put).not.toHaveBeenCalled();
    expect(frame.show).not.toHaveBeenCalled();
    expect(leg.getState()).toEqual({ status: 'reading', attemptId: 'a1' });
  });

  it.each(['paid', 'not_paid'] as const)('T16 the settle write is started before the publish and is not skipped when a listener disposes: %s', async status => {
    const { leg, journal } = setup(status === 'paid' ? paid('pos_cash') : order());
    await leg.open(input);
    journal.put.mockClear();
    const terminal = expect.objectContaining({ state: status });
    let started = false;
    leg.subscribe(state => {
      if (state.status !== status) return;
      started = journal.put.mock.calls.some(([value]) => terminal.asymmetricMatch(value));
      leg.dispose();
    });
    await leg.returned();
    expect(started).toBe(true);
    expect(journal.put).toHaveBeenCalledExactlyOnceWith(terminal);
  });

  it('T17 a leg disposed while reading a refused order changes nothing', async () => {
    const { leg, read, journal } = setup();
    let answer!: (reading: OrderPayReading) => void;
    const reading = new Promise<void>(started => {
      read.mockImplementationOnce(() => new Promise(resolve => {
        answer = resolve;
        started();
      }));
    });
    const opening = leg.open(input);
    await reading;
    leg.dispose();
    answer({ status: 'refused', orderId: '42', reason: 'paid', orderStatus: 'processing' });
    await opening;
    expect(leg.getState()).toEqual({ status: 'reading', attemptId: 'a1' });
    expect(journal.put).not.toHaveBeenCalled();
  });

  it('T18 a listener that disposes on open stops the page being shown', async () => {
    const { leg, frame, getOrders } = setup();
    leg.subscribe(state => {
      if (state.status === 'open') leg.dispose();
    });
    await leg.open(input);
    expect(frame.show).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_MS * 3);
    expect(getOrders).not.toHaveBeenCalled();
  });

  it('T19 dispose closes an open page once and nothing else', async () => {
    const { leg, frame, getOrders } = setup();
    await leg.open(input);
    leg.dispose();
    leg.dispose();
    expect(frame.close).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(ORDER_PAY_POLL_MS * 3);
    expect(getOrders).not.toHaveBeenCalled();

    const idle = setup();
    idle.leg.dispose();
    expect(idle.frame.close).not.toHaveBeenCalled();
  });

  it("T20 the settle write starts before the host's frame close", async () => {
    const { leg, frame, journal, entries } = setup(paid('pos_cash'));
    await leg.open(input);
    const paidEntry = expect.objectContaining({ state: 'paid' });
    let started = false;
    frame.close.mockImplementation(() => {
      started = journal.put.mock.calls.some(([value]) => paidEntry.asymmetricMatch(value));
    });
    await leg.bridgePaid();
    expect(started).toBe(true);
    expect(entries.get('sale')).toMatchObject({ state: 'paid', record: expect.any(Object) });
  });
});
