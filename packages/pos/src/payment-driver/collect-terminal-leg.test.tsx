import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { paymentMethodOf, type PaymentMethodDescriptor, type ServerTerminalAnswer } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogueEntries } from '../sale/catalogue';
import { PARTIAL_UNRESOLVED, PAYMENT_IN_MOTION, useSale } from '../sale/use-sale';
import { TaxProvider } from '../tax';
import { capturedMinor, inMotionMinor } from '../tender/payment-legs';
import { heldUnitsByLine } from '../tender/split-units';
import { BEFORE_COLLECT_WAIT_MS, collectTerminalLeg, settleTerminalLeg, type TerminalLegResult, type TerminalLegSale } from './collect-terminal-leg';
import { PaymentStateUnknownError } from './payment-state-unknown';
import { createServerTerminalDriver } from './server-terminal-driver';
import { createSimulatedDriver, SIMULATED_TIMING, type SimulatedReaderId } from './simulated-driver';
import type { CollectResult, PaymentDriver } from './types';

function manualTimers() {
  let now = 0;
  let handle = 0;
  const entries = new Map<number, { fn: () => void; ms: number }>();
  return {
    setTimeout(fn: () => void, ms: number) {
      entries.set(++handle, { fn, ms: now + ms });
      return handle;
    },
    clearTimeout(timer: unknown) { entries.delete(timer as number); },
    pending: () => entries.size,
    advance(ms: number) {
      const target = now + ms;
      while (true) {
        const next = [...entries].filter(([, entry]) => entry.ms <= target)
          .sort((a, b) => a[1].ms - b[1].ms)[0];
        if (!next) break;
        now = next[1].ms;
        entries.delete(next[0]);
        next[1].fn();
      }
      now = target;
    },
  };
}

async function connectedDriver(id: SimulatedReaderId) {
  const timers = manualTimers();
  const driver = createSimulatedDriver({ timers });
  const readers = await driver.discoverReaders!('bluetooth');
  const connection = driver.connect!(readers.find(reader => reader.id === id)!, null);
  timers.advance(SIMULATED_TIMING.connectMs);
  await connection;
  return { driver, timers };
}

const method: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'terminal', capture: { mode: 'device', provider: 'simulated', hardware: null },
};
const noVoid = { ...method, capabilities: { ...method.capabilities, void: false } };
const input = { method, currency: 'GBP', transport: 'bluetooth', amountMinor: 1000 } as const;
const authorized: CollectResult = { outcome: 'authorized', amountMinor: 1000, receipt: {}, providerRefs: {}, transport: 'bluetooth' };

function stub(collect: PaymentDriver['collect']): PaymentDriver {
  return {
    provider: 'simulated', capabilities: { discovery: 'harness', cancel: 'app', refund: false },
    availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} }, collect,
  };
}

function fakeSale() {
  return {
    addTender: vi.fn<TerminalLegSale['addTender']>().mockReturnValue('leg-1'),
    tenderAmount: vi.fn<TerminalLegSale['tenderAmount']>().mockReturnValue(1000),
    markPartialTender: vi.fn<TerminalLegSale['markPartialTender']>().mockReturnValue(true),
    setTenderStatus: vi.fn<TerminalLegSale['setTenderStatus']>().mockReturnValue(true),
    voidTender: vi.fn<TerminalLegSale['voidTender']>().mockReturnValue(true),
  };
}

const [shirt] = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency: 'GBP' });
const ratesPpm = { default: 0 };
function liveSale(quantity = 1) {
  const hook = renderHook(() => useSale({ currency: 'GBP' }, { registerId: 'reg', cashierRef: 'cashier', capabilities: { orderCreate: 6 } }), {
    wrapper: ({ children }: { children: ReactNode }) => <TaxProvider ratesPpm={ratesPpm} pricesIncludeTax={false}>{children}</TaxProvider>,
  });
  act(() => { hook.result.current.add(shirt, traits); });
  if (quantity !== 1) act(() => hook.result.current.setQuantity(hook.result.current.order.lineItems[0].id, quantity));
  function start(driver: PaymentDriver, descriptor = method, amountMinor = 1000, units?: Readonly<Record<string, number>>) {
    let collection!: Promise<TerminalLegResult>;
    act(() => { collection = collectTerminalLeg({ ...input, driver, method: descriptor, amountMinor, sale: hook.result.current, ...(units ? { units } : {}) }); });
    return collection;
  }
  function expectLeg(status: string, captured: number, inMotion: number) {
    const { payments } = hook.result.current.order;
    expect(payments).toMatchObject([{ status }]);
    expect(capturedMinor(payments)).toBe(captured);
    expect(inMotionMinor(payments)).toBe(inMotion);
  }
  return { ...hook, start, expectLeg };
}

afterEach(cleanup);

describe('terminal collect write-ahead', () => {
  it('R7: waits for the recorded leg’s write-ahead, then clears its timer and collects', async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      const beforeCollect = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
      const sale = { ...fakeSale(), beforeCollect };
      const collect = vi.fn(async () => authorized);
      const collecting = collectTerminalLeg({ ...input, sale, driver: stub(collect) });
      await vi.advanceTimersByTimeAsync(0);
      expect(beforeCollect.mock.calls).toEqual([['leg-1']]);
      expect(collect).not.toHaveBeenCalled();
      finish();
      expect((await collecting).outcome).toBe('authorized');
      expect(sale.addTender.mock.invocationCallOrder[0]).toBeLessThan(beforeCollect.mock.invocationCallOrder[0]);
      expect(sale.tenderAmount.mock.invocationCallOrder[0]).toBeLessThan(beforeCollect.mock.invocationCallOrder[0]);
      expect(beforeCollect.mock.invocationCallOrder[0]).toBeLessThan(collect.mock.invocationCallOrder[0]);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ['R8: rejected', () => Promise.reject(new Error('write failed'))],
    ['R9: throwing', () => { throw new Error('write failed'); }],
  ] as const)('%s write-ahead does not change collection', async (_label, hook) => {
    const beforeCollect = vi.fn(hook);
    const sale = { ...fakeSale(), beforeCollect };
    const collect = vi.fn(async () => authorized);
    const baseline = await collectTerminalLeg({ ...input, sale: fakeSale(), driver: stub(async () => authorized) });
    expect(await collectTerminalLeg({ ...input, sale, driver: stub(collect) })).toEqual(baseline);
    expect(beforeCollect).toHaveBeenCalledOnce();
    expect(collect).toHaveBeenCalledOnce();
  });

  it('R10: waits only up to the write-ahead limit', async () => {
    vi.useFakeTimers();
    try {
      const sale = { ...fakeSale(), beforeCollect: () => new Promise<void>(() => {}) };
      const collect = vi.fn(async () => authorized);
      const collecting = collectTerminalLeg({ ...input, sale, driver: stub(collect) });
      await vi.advanceTimersByTimeAsync(BEFORE_COLLECT_WAIT_MS - 1);
      expect(collect).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(collect).toHaveBeenCalledOnce();
      expect((await collecting).outcome).toBe('authorized');
    } finally { vi.useRealTimers(); }
  });

  it.each(['addTender', 'tenderAmount'] as const)('R11: skips write-ahead if %s refuses', async refused => {
    const sale = { ...fakeSale(), beforeCollect: vi.fn() };
    sale[refused].mockReturnValue(null);
    const collect = vi.fn(async () => authorized);
    expect((await collectTerminalLeg({ ...input, sale, driver: stub(collect) })).outcome).toBe('refused');
    expect(sale.beforeCollect).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
  });
});

describe('terminal collect refusal', () => {
  it('CR row 8: a synchronous answer holds nothing up', () => {
    const collect = vi.fn(async () => authorized);
    void collectTerminalLeg({ ...input, sale: { ...fakeSale(), collectRefusal: () => null }, driver: stub(collect) });
    expect(collect).toHaveBeenCalledOnce();
  });

  it.each([['finished_elsewhere', [['leg-1', 'failed']]], ['cancelled', []]])('CR rows 2 and 9: %s stops the reader, and only a pending leg is written', async (reason, writes) => {
    const sale = { ...fakeSale(), beforeCollect: vi.fn(), collectRefusal: vi.fn(async () => reason) }, collect = vi.fn(async () => authorized);
    expect(await collectTerminalLeg({ ...input, sale, driver: stub(collect) })).toEqual({ legId: 'leg-1', amountMinor: 1000, outcome: 'failed', failureReason: reason, collect: null, chargedMinor: null });
    expect(sale.beforeCollect.mock.invocationCallOrder[0]).toBeLessThan(sale.collectRefusal.mock.invocationCallOrder[0]);
    expect(sale.setTenderStatus.mock.calls).toEqual(writes);
    expect(collect).not.toHaveBeenCalled();
  });

  it.each([['rejects', () => Promise.reject(new Error('read failed'))], ['throws', () => { throw new Error('read failed'); }]])('CR row 6: a hook that %s lets the reader be asked', async (_label, collectRefusal) => {
    expect((await collectTerminalLeg({ ...input, sale: { ...fakeSale(), collectRefusal }, driver: stub(async () => authorized) })).outcome).toBe('authorized');
  });

  it('CR row 7: waits only up to the limit, and clears its timer', async () => {
    vi.useFakeTimers();
    try {
      const collect = vi.fn(async () => authorized);
      const collecting = collectTerminalLeg({ ...input, sale: { ...fakeSale(), collectRefusal: () => new Promise<null>(() => {}) }, driver: stub(collect) });
      await vi.advanceTimersByTimeAsync(BEFORE_COLLECT_WAIT_MS - 1);
      expect(collect).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect((await collecting).outcome).toBe('authorized');
      await collectTerminalLeg({ ...input, sale: { ...fakeSale(), collectRefusal: async () => null }, driver: stub(collect) });
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe('a Cancel pressed before the reader is asked', () => {
  const CANCELLED = { legId: 'leg-1', amountMinor: 1000, failureReason: 'cancelled', collect: null, chargedMinor: null };
  /** A Send whose write-ahead (`draft`) or refusal answer (`orders`) is held until `letIn`. `press` is the Cancel. */
  function heldSend(at: 'draft' | 'orders', { descriptor = method, sale = fakeSale() }: { descriptor?: PaymentMethodDescriptor; sale?: ReturnType<typeof fakeSale> } = {}) {
    let pressed = false, letIn!: (answer?: string | null) => void, fail!: (error: Error) => void;
    const held = new Promise<string | null>((resolve, reject) => { letIn = (answer = null) => resolve(answer); fail = reject; });
    const beforeCollect = vi.fn(async () => { if (at === 'draft') await held; }), collectRefusal = vi.fn(() => at === 'orders' ? held : null);
    const collect = vi.fn(async () => authorized);
    const result = collectTerminalLeg({ ...input, method: descriptor, sale: { ...sale, beforeCollect, collectRefusal }, driver: stub(collect), cancelRequested: () => pressed });
    return { sale, collect, collectRefusal, result, letIn, fail, press: () => { pressed = true; } };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it.each([['CCL row 1 while the draft is saved: voided, and the refusal is not asked for (row 2)', 'draft', 0], ['CCL row 3 while the orders are read: voided', 'orders', 1]] as const)('%s', async (_name, at, reads) => {
    const { sale, collect, collectRefusal, result, letIn, press } = heldSend(at);
    await tick();
    press();
    letIn();
    expect(await result).toEqual({ ...CANCELLED, outcome: 'voided' });
    expect(sale.voidTender.mock.calls).toEqual([['leg-1']]);
    expect(sale.setTenderStatus).not.toHaveBeenCalled();
    expect(collectRefusal).toHaveBeenCalledTimes(reads);
    expect(collect).not.toHaveBeenCalled();
  });

  it.each(['fails', 'takes too long'])('CCL row 4 while the orders are read, and the read then %s: voided', async (how) => {
    vi.useFakeTimers();
    try {
      const { sale, collect, result, letIn, fail, press } = heldSend('orders');
      await vi.advanceTimersByTimeAsync(0);
      press();
      if (how === 'fails') fail(new Error('read failed')); else await vi.advanceTimersByTimeAsync(BEFORE_COLLECT_WAIT_MS);
      expect(await result).toEqual({ ...CANCELLED, outcome: 'voided' });
      letIn();
      await vi.advanceTimersByTimeAsync(0);
      expect(sale.voidTender).toHaveBeenCalledTimes(1);
      expect(collect).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('CCL row 5 another order finished the sale too: the Cancel is what counts, voided and not failed', async () => {
    const { sale, collect, result, letIn, press } = heldSend('orders');
    await tick();
    press();
    letIn('finished_elsewhere');
    expect(await result).toEqual({ ...CANCELLED, outcome: 'voided' });
    expect(sale.setTenderStatus).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
  });

  it.each([['the method has no void', 'draft', noVoid], ['the method has no void', 'orders', noVoid], ['the sale refuses the void', 'draft', method], ['the sale refuses the void', 'orders', method]] as const)('CCL row 6 %s (%s): the payment failed', async (_name, at, descriptor) => {
    const sale = fakeSale();
    sale.voidTender.mockReturnValue(false);
    const { collect, result, letIn, press } = heldSend(at, { descriptor, sale });
    await tick();
    press();
    letIn();
    expect(await result).toEqual({ ...CANCELLED, outcome: 'failed' });
    expect(sale.voidTender).toHaveBeenCalledTimes(descriptor === noVoid ? 0 : 1);
    expect(sale.setTenderStatus.mock.calls).toEqual([['leg-1', 'failed']]);
    expect(collect).not.toHaveBeenCalled();
  });

  it('CCL row 7 the sale says the payment is gone: nothing is written', async () => {
    const { sale, collect, result, letIn, press } = heldSend('orders');
    await tick();
    press();
    letIn('cancelled');
    expect(await result).toEqual({ ...CANCELLED, outcome: 'failed' });
    expect(sale.voidTender).not.toHaveBeenCalled();
    expect(sale.setTenderStatus).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
  });

  it.each(['voided', 'removed'])('CCL row 7 the payment was %s on the real sale while the draft is saved: nothing is written again', async (how) => {
    const { result: till } = liveSale(), collect = vi.fn(async () => authorized);
    let letIn!: () => void, result!: Promise<TerminalLegResult>;
    const held = new Promise<void>((resolve) => { letIn = resolve; }), manual = { ...method, capture: { ...method.capture, mode: 'manual' } } as PaymentMethodDescriptor;
    act(() => { result = collectTerminalLeg({ ...input, method: how === 'removed' ? manual : method, sale: { ...till.current, beforeCollect: () => held }, driver: stub(collect), cancelRequested: () => true }); });
    const { id } = till.current.order.payments[0];
    act(() => { if (how === 'removed') till.current.removeTender(id); else expect(till.current.voidTender(id)).toBe(true); });
    const after = till.current.order;
    expect(after.payments).toMatchObject(how === 'removed' ? [] : [{ id, status: 'voided' }]);
    await act(async () => { letIn(); expect(await result).toMatchObject({ legId: id, outcome: 'failed', failureReason: 'cancelled', collect: null }); });
    expect(till.current.order).toBe(after);
    expect(till.current.error).toBeNull();
    expect(collect).not.toHaveBeenCalled();
  });

  it.each([['CCL row 12 not pressed', { cancelRequested: () => false }], ['CCL row 13 without the input', {}], ['CCL row 14 the input throws', { cancelRequested: () => { throw new Error('gone'); } }]])('%s: the reader is asked at once, and its answer is recorded', async (_name, extra) => {
    const sale = fakeSale(), collect = vi.fn(async () => authorized);
    const result = collectTerminalLeg({ ...input, ...extra, sale: { ...sale, collectRefusal: () => null }, driver: stub(collect) });
    expect(collect).toHaveBeenCalledOnce();
    expect(await result).toMatchObject({ outcome: 'authorized', failureReason: null });
    expect(sale.voidTender).not.toHaveBeenCalled();
  });
});

describe('server leg id and intent (desk ruling A)', () => {
  const serverMethod = { ...method, capture: { ...method.capture, mode: 'server' } } as PaymentMethodDescriptor;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const withIntent = { ...authorized, providerRefs: { paymentIntentId: 'pi_1' } };

  it.each([
    ['T2', -1, false, 'invalid_amount'], ['T2', 0.5, false, 'invalid_amount'],
    ['T3', 600, false, 'partial_unrecorded'], ['T4', 600, true, 'under_charge'],
    ['T5', 1000, false, null], ['T6', 1000, true, null],
  ] as const)('%s: collect and settle mark only unrecorded server money (%s)', async (_row, amountMinor, recorded, failureReason) => {
    for (const action of ['collect', 'settle']) for (const outcome of ['captured', 'authorized'] as const) {
      const { result } = liveSale(), sale = { ...result.current };
      if (!recorded) sale.markPartialTender = sale.setTenderStatus = () => false;
      const answer = async () => ({ ...withIntent, outcome, amountMinor });
      const driver = { ...stub(answer), settle: answer };
      const request = { ...input, driver, method: serverMethod, sale };
      if (action === 'settle') act(() => { sale.addTender({ method: 'external', captureMode: 'server', status: 'pending', amountMinor: 1000 }); });
      const reply = await act(() => action === 'collect' ? collectTerminalLeg(request) : settleTerminalLeg({ ...request, leg: result.current.order.payments[0] }));
      expect(reply).toMatchObject({ outcome: recorded && amountMinor === 1000 ? outcome : 'unrecorded', failureReason });
      const leg = result.current.order.payments[0];
      if (recorded) expect(leg).not.toHaveProperty('providerTaken');
      else expect(leg).toMatchObject({ status: 'pending', providerTaken: true });
      if (recorded && amountMinor !== 1000) expect(leg.partial?.chargedMinor).toBe(amountMinor);
    }
  });

  it.each([true, false])('F1: a partial capture without providerRefs, recorded: %s', async recorded => {
    const { result } = liveSale(), sale = { ...result.current };
    act(() => { sale.addTender({ method: 'external', captureMode: 'server', status: 'pending', amountMinor: 1000 }); });
    if (!recorded) sale.markPartialTender = () => false;
    const settle = async () => ({ outcome: 'captured', amountMinor: 600, receipt: {}, transport: 'bluetooth' } as CollectResult);
    const driver = { ...stub(settle), settle };
    const reply = await act(() => settleTerminalLeg({ ...input, driver, method: serverMethod, sale, leg: result.current.order.payments[0] }));
    expect(reply).toMatchObject({ outcome: 'unrecorded', failureReason: recorded ? 'under_charge' : 'partial_unrecorded' });
    const leg = result.current.order.payments[0];
    if (recorded) {
      expect(leg.partial).toMatchObject({ status: 'captured', chargedMinor: 600 });
      expect(leg.providerTaken).toBeUndefined();
    } else expect(leg.providerTaken).toBe(true);
  });

  it.each(['setTenderStatus', 'markPartialTender', 'setTenderIntent'] as const)('F2: %s throws after money was taken', async write => {
    for (const action of ['collect', 'settle']) {
      const { result } = liveSale(), sale = { ...result.current };
      sale[write] = () => { throw new Error('write failed'); };
      const settle = async () => ({ ...withIntent, amountMinor: write === 'markPartialTender' ? 600 : 1000 });
      const request = { ...input, driver: { ...stub(settle), settle }, method: serverMethod, sale };
      if (action === 'settle') act(() => { sale.addTender({ method: 'external', captureMode: 'server', status: 'pending', amountMinor: 1000 }); });
      const reply = await act(() => action === 'collect' ? collectTerminalLeg(request) : settleTerminalLeg({ ...request, leg: result.current.order.payments[0] }));
      expect(reply).toMatchObject({ outcome: action === 'settle' ? 'held' : write === 'setTenderIntent' ? 'failed' : 'unrecorded', failureReason: 'write failed' });
      expect(result.current.order.payments[0]).toMatchObject({ status: 'pending', providerTaken: true });
    }
  });

  it.each(['declined', 'cancelled', 'error'] as const)('T10: %s never marks the server leg', async outcome => {
    const { result, start } = liveSale();
    const collection = start(stub(async () => {
      if (outcome === 'error') throw new Error('offline');
      return { ...authorized, outcome };
    }), serverMethod);
    await act(async () => { await collection; });
    expect(result.current.order.payments[0]).not.toHaveProperty('providerTaken');
    expect(result.current.order.payments[0].status).toBe(outcome === 'cancelled' ? 'voided' : 'failed');
  });

  it.each(['device', 'server'])('T14 T5: %s only asks for a server mark and a throw cannot change the result', async mode => {
    const sale = { ...fakeSale(), noteTenderTaken: vi.fn(() => { throw new Error('write'); }) };
    sale.setTenderStatus.mockReturnValue(false);
    const request = { ...input, method: mode === 'server' ? serverMethod : method, sale };
    expect(await collectTerminalLeg({ ...request, driver: stub(async () => authorized) })).toMatchObject({ outcome: 'unrecorded', failureReason: null });
    expect(await collectTerminalLeg({ ...request, driver: stub(async () => { throw { code: 'payment_state_unknown', providerTaken: true }; }) }))
      .toMatchObject({ outcome: 'held', failureReason: 'payment_state_unknown' });
    expect(sale.noteTenderTaken.mock.calls).toEqual(mode === 'server' ? [['leg-1'], ['leg-1']] : []);
  });

  it.each([['R12', serverMethod], ['R13', method]] as const)('%s: forwards intents during server collect only', async (_label, descriptor) => {
    const sale = { ...fakeSale(), setTenderIntent: vi.fn() };
    const driver = stub(async ({ onIntent }) => {
      onIntent?.('pi_9');
      if (descriptor === serverMethod) expect(sale.setTenderIntent.mock.calls).toEqual([['leg-1', 'pi_9']]);
      else expect(onIntent).toBeUndefined();
      return { ...authorized, outcome: 'captured' };
    });
    expect((await collectTerminalLeg({ ...input, method: descriptor, sale, driver })).outcome).toBe('captured');
  });

  it('R14: the pending sale leg holds the intent while the status read is in flight', async () => {
    const sale = liveSale();
    let started!: () => void;
    let finish!: (answer: ServerTerminalAnswer) => void;
    const polling = new Promise<void>(resolve => { started = resolve; });
    const pending = { ok: true, paymentIntentId: 'pi_1', state: 'pending' } as const;
    const client = { collect: async () => pending, cancel: vi.fn(), status: () => new Promise<ServerTerminalAnswer>(resolve => { finish = resolve; started(); }) };
    const driver = createServerTerminalDriver({ provider: 'simulated', client, pollMs: 0 });
    await driver.connect!({ id: 'reader', label: 'Reader', transport: 'bluetooth' }, null);
    const collecting = sale.start(driver, serverMethod);
    await act(async () => { await polling; });
    expect(sale.result.current.order.payments).toMatchObject([{ status: 'pending', captureMode: 'server', paymentIntentId: 'pi_1' }]);
    await act(async () => {
      finish({ ...pending, state: 'authorized' });
      expect((await collecting).outcome).toBe('captured');
    });
  });

  it('N5: authorizes the server leg without recording a NUL intent', async () => {
    const sale = liveSale();
    const collection = sale.start(stub(async () => ({ ...authorized, providerRefs: { paymentIntentId: 'pi_\u00001' } })), serverMethod);
    await act(async () => { await collection; });
    const leg = sale.result.current.order.payments[0];
    expect(leg).toMatchObject({ status: 'authorized', captureMode: 'server' });
    expect(leg).not.toHaveProperty('paymentIntentId');
  });

  it('N6: holds an unknown server leg pending without recording a NUL intent', async () => {
    const sale = liveSale();
    const collection = sale.start(stub(vi.fn().mockRejectedValue(new PaymentStateUnknownError('pi_\u00001'))), serverMethod);
    await act(async () => { expect((await collection).outcome).toBe('held'); });
    const leg = sale.result.current.order.payments[0];
    expect(leg.status).toBe('pending');
    expect(leg).not.toHaveProperty('paymentIntentId');
  });

  it('SA1: the server leg keeps the UUIDv7 sent to the reader and the returned intent', async () => {
    const sale = liveSale();
    const collect = vi.fn<PaymentDriver['collect']>().mockResolvedValue(withIntent);
    const collection = sale.start(stub(collect), serverMethod);
    await act(async () => { await collection; });
    const leg = sale.result.current.order.payments[0];
    expect(leg.id).toMatch(uuid);
    expect(leg).toMatchObject({ id: collect.mock.calls[0][0].legId, status: 'authorized', captureMode: 'server', paymentIntentId: 'pi_1' });
  });

  it('SA2: a device leg has one UUIDv7 id too and does not keep the intent', async () => {
    const sale = liveSale();
    const collect = vi.fn<PaymentDriver['collect']>().mockResolvedValue(withIntent);
    const collection = sale.start(stub(collect), method);
    await act(async () => { await collection; });
    const leg = sale.result.current.order.payments[0];
    expect(leg).toMatchObject({ id: collect.mock.calls[0][0].legId, status: 'authorized', captureMode: 'device' });
    expect(leg.id).toMatch(uuid);
    expect(leg.paymentIntentId).toBeUndefined();
  });

  it('SA3: records the intent before moving the leg to authorized', async () => {
    const sale = { ...fakeSale(), setTenderIntent: vi.fn().mockReturnValue(true) };
    await collectTerminalLeg({ ...input, method: serverMethod, sale, driver: stub(async () => withIntent) });
    expect(sale.setTenderIntent).toHaveBeenCalledTimes(1);
    expect(sale.setTenderIntent).toHaveBeenCalledWith('leg-1', 'pi_1');
    expect(sale.setTenderIntent.mock.invocationCallOrder[0]).toBeLessThan(sale.setTenderStatus.mock.invocationCallOrder[0]);
  });

  it.each([
    ['SA3: a non-string intent', { ...authorized, providerRefs: { paymentIntentId: 7 } }],
    ['SA3b: a decline carrying an intent', { ...withIntent, outcome: 'declined' }],
  ] as const)('%s does not set the intent', async (_label, result) => {
    const sale = { ...fakeSale(), setTenderIntent: vi.fn().mockReturnValue(true) };
    await collectTerminalLeg({ ...input, method: serverMethod, sale, driver: stub(async () => result) });
    expect(sale.setTenderIntent).not.toHaveBeenCalled();
  });

  it('SA4: a partial authorization keeps the intent on the pending leg', async () => {
    const sale = liveSale();
    const collection = sale.start(stub(async () => ({ ...withIntent, amountMinor: 600 })), serverMethod);
    await act(async () => { await collection; });
    expect(sale.result.current.order.payments[0]).toMatchObject({
      status: 'pending', partial: { status: 'authorized', chargedMinor: 600 }, paymentIntentId: 'pi_1',
    });
  });
});

it('HL9: a device rejection fails the leg unless the payment state is unknown', async () => {
  const sale = fakeSale();
  const failed = await collectTerminalLeg({ ...input, sale, driver: stub(vi.fn().mockRejectedValue(new Error('reader lost'))) });
  expect(failed).toMatchObject({ outcome: 'failed', failureReason: 'reader lost' });
  expect(sale.setTenderStatus).toHaveBeenCalledWith('leg-1', 'failed');

  const heldSale = { ...fakeSale(), setTenderIntent: vi.fn() };
  const held = await collectTerminalLeg({ ...input, sale: heldSale, driver: stub(vi.fn().mockRejectedValue(new PaymentStateUnknownError('pi_x'))) });
  expect(held).toMatchObject({ outcome: 'held', failureReason: 'payment_state_unknown' });
  expect(heldSale.setTenderIntent).not.toHaveBeenCalled();
  expect(heldSale.setTenderStatus).not.toHaveBeenCalled();
});

it.each(['server', 'device'] as const)('HL11: a code-only unknown holds a %s leg', async mode => {
  const sale = { ...fakeSale(), setTenderIntent: vi.fn(), barTenderCapture: vi.fn() };
  const driver = stub(vi.fn().mockRejectedValue({ code: 'payment_state_unknown', paymentIntentId: 'pi_9', captureBarred: true }));
  const held = await collectTerminalLeg({ ...input, method: { ...method, capture: { ...method.capture, mode } }, sale, driver });
  expect(held).toMatchObject({ outcome: 'held', failureReason: 'payment_state_unknown' });
  expect(sale.setTenderIntent.mock.calls).toEqual(mode === 'server' ? [['leg-1', 'pi_9']] : []);
  expect(sale.barTenderCapture.mock.calls).toEqual(mode === 'server' ? [['leg-1']] : []);
  expect(sale.setTenderStatus).not.toHaveBeenCalled();
});

describe('collectTerminalLeg units (#1702)', () => {
  it('K1 records the pick on the pending leg', async () => {
    const sale = fakeSale();
    await collectTerminalLeg({ ...input, sale, driver: stub(async () => authorized), units: { 'line-1': 1 } });
    expect(sale.addTender.mock.calls[0]).toStrictEqual([{ method: 'external', methodId: 'terminal', captureMode: 'device', amountMinor: 1000, status: 'pending', units: { 'line-1': 1 } }]);
  });

  it('K1b omits units for an empty pick', async () => {
    const sale = fakeSale();
    await collectTerminalLeg({ ...input, sale, driver: stub(async () => authorized), units: {} });
    expect(Object.keys(sale.addTender.mock.calls[0][0])).not.toContain('units');
  });

  it.each([['K2', 'captured'], ['K3', 'authorized']] as const)('%s: a %s leg holds its units', async (_row, outcome) => {
    const sale = liveSale(2);
    const id = sale.result.current.order.lineItems[0].id;
    const units = { [id]: 1 };
    const collection = sale.start(stub(async () => ({ ...authorized, outcome })), method, 1000, units);
    await act(async () => { expect((await collection).outcome).toBe(outcome); });
    const { payments } = sale.result.current.order;
    expect(payments[0]).toMatchObject({ status: outcome, amountMinor: 1000, units });
    expect(heldUnitsByLine(payments)).toEqual(units);
    act(() => {
      expect(sale.result.current.addTender({ method: 'cash', amountMinor: 1000, units: { [id]: 2 } })).toBeNull();
      expect(sale.result.current.addTender({ method: 'cash', amountMinor: 1000, units })).toBeTypeOf('string');
    });
  });

  it.each([['K4', 'declined', 'failed'], ['K5', 'cancelled', 'voided']] as const)('%s: a %s leg frees its units', async (_row, outcome, status) => {
    const sale = liveSale(2);
    const id = sale.result.current.order.lineItems[0].id;
    const collection = sale.start(stub(async () => ({ ...authorized, outcome, amountMinor: 0 })), method, 1000, { [id]: 1 });
    await act(async () => { expect((await collection).outcome).toBe(status); });
    const { payments } = sale.result.current.order;
    expect(payments[0]).toMatchObject({ status, units: { [id]: 1 } });
    expect(heldUnitsByLine(payments)).toEqual({});
    act(() => { expect(sale.result.current.addTender({ method: 'cash', amountMinor: 2000, units: { [id]: 2 } })).toBeTypeOf('string'); });
  });

  it.each([['K6', 'refunded', 'failed'], ['K6b', 'void', 'voided']] as const)('%s: an under-charge holds its units until %s', async (_row, action, status) => {
    const sale = liveSale(2);
    const id = sale.result.current.order.lineItems[0].id;
    const units = { [id]: 1 };
    const driver: PaymentDriver = { ...stub(async () => ({ ...authorized, outcome: 'captured', amountMinor: 900 })), void: async () => ({ ok: true }) };
    const collection = sale.start(driver, method, 1000, units);
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'under_charge' }); });
    const { payments } = sale.result.current.order;
    expect(payments[0]).toMatchObject({ status: 'pending', partial: { chargedMinor: 900 }, units });
    expect(heldUnitsByLine(payments)).toEqual(units);
    const legId = payments[0].id;
    await act(async () => {
      expect(sale.result.current.addTender({ method: 'cash', amountMinor: 1000, units: { [id]: 2 } })).toBeNull();
      const resolution = await sale.result.current.resolvePartialLeg(action === 'void' ? { action, legId, driver } : { action, legId });
      expect(resolution.outcome).toBe(action === 'void' ? 'voided' : 'refunded');
    });
    expect(sale.result.current.order.payments[0].status).toBe(status);
    expect(heldUnitsByLine(sale.result.current.order.payments)).toEqual({});
  });

  it('K7 the till refuses to void a captured reader leg, and its units stay held (#1727)', async () => {
    const sale = liveSale(2);
    const id = sale.result.current.order.lineItems[0].id;
    const units = { [id]: 1 };
    const collection = sale.start(stub(async () => ({ ...authorized, outcome: 'captured' })), method, 1000, units);
    await act(async () => { expect((await collection).outcome).toBe('captured'); });
    const { payments } = sale.result.current.order;
    expect(heldUnitsByLine(payments)).toEqual(units);
    act(() => { expect(sale.result.current.voidTender(payments[0].id)).toBe(false); });
    expect(sale.result.current.order.payments[0].status).toBe('captured');
    expect(heldUnitsByLine(sale.result.current.order.payments)).toEqual(units);
  });

  it('K8 refuses an excessive pick without asking the reader', async () => {
    const sale = liveSale(2);
    const id = sale.result.current.order.lineItems[0].id;
    const collect = vi.fn(async () => authorized);
    const collection = sale.start(stub(collect), method, 1000, { [id]: 3 });
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'refused', legId: null }); });
    expect(collect).not.toHaveBeenCalled();
    expect(sale.result.current.order.payments).toEqual([]);
  });
});

describe('collectTerminalLeg', () => {
  it('records the pending leg before collecting and forwards the leg id and handoff', async () => {
    const order: string[] = [];
    const sale = fakeSale();
    sale.addTender.mockImplementation(() => { order.push('addTender'); return 'id-from-sale'; });
    const collect = vi.fn(async () => { order.push('collect'); return authorized; });
    const handoff = { intent: 'test-intent' };
    const result = await collectTerminalLeg({ ...input, sale, driver: stub(collect), handoff });
    expect(order).toEqual(['addTender', 'collect']);
    expect(sale.addTender).toHaveBeenCalledWith({ method: 'external', methodId: method.id, amountMinor: 1000, status: 'pending', captureMode: 'device' });
    expect(collect).toHaveBeenCalledWith({ ...input, legId: 'id-from-sale', handoff, tipEligibleMinor: null });
    expect(result).toEqual({ legId: 'id-from-sale', amountMinor: 1000, outcome: 'authorized', collect: authorized, failureReason: null, chargedMinor: null });
  });

  it('asks the reader for the sale total when the requested amount exceeds it', async () => {
    const sale = liveSale();
    const collect = vi.fn<PaymentDriver['collect']>(async ({ amountMinor }) => ({ ...authorized, outcome: 'captured', amountMinor }));
    const collection = sale.start(stub(collect), method, 1500);
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'captured', amountMinor: 1000, chargedMinor: null }); });
    expect(collect).toHaveBeenCalledWith(expect.objectContaining({ amountMinor: 1000 }));
    sale.expectLeg('captured', 1000, 0);
  });

  it('collects only the amount not already in motion', async () => {
    const sale = liveSale();
    act(() => { sale.result.current.addTender({ method: 'external', methodId: method.id, amountMinor: 600, status: 'pending' }); });
    const collect = vi.fn<PaymentDriver['collect']>(async ({ amountMinor }) => ({ ...authorized, outcome: 'captured', amountMinor }));
    const collection = sale.start(stub(collect), method, 1000);
    await act(async () => { expect((await collection).amountMinor).toBe(400); });
    expect(collect).toHaveBeenCalledWith(expect.objectContaining({ amountMinor: 400 }));
    expect(sale.result.current.order.payments).toMatchObject([{ amountMinor: 600, status: 'pending' }, { amountMinor: 400, status: 'captured' }]);
  });

  it('compares the reader amount with the recorded leg amount', async () => {
    const sale = fakeSale();
    sale.tenderAmount.mockReturnValue(800);
    const collect = vi.fn<PaymentDriver['collect']>().mockResolvedValue({ ...authorized, outcome: 'captured', amountMinor: 800 });
    const result = await collectTerminalLeg({ ...input, sale, driver: stub(collect) });
    expect(collect).toHaveBeenCalledWith(expect.objectContaining({ amountMinor: 800 }));
    expect(result).toMatchObject({ amountMinor: 800, chargedMinor: null, outcome: 'captured' });
  });

  it('refuses collection when the returned leg has no recorded amount', async () => {
    const sale = fakeSale();
    sale.tenderAmount.mockReturnValue(null);
    const collect = vi.fn<PaymentDriver['collect']>();
    const result = await collectTerminalLeg({ ...input, sale, driver: stub(collect) });
    expect(result).toMatchObject({ legId: 'leg-1', amountMinor: null, outcome: 'refused' });
    expect(collect).not.toHaveBeenCalled();
    expect(sale.setTenderStatus).not.toHaveBeenCalled();
  });

  it('fails the leg when the driver resolves without a result', async () => {
    const sale = fakeSale();
    const driver = stub(async () => undefined as unknown as CollectResult);
    const result = await collectTerminalLeg({ ...input, sale, driver });
    expect(result).toMatchObject({ outcome: 'failed', failureReason: 'invalid collect result', collect: null });
    expect(sale.setTenderStatus).toHaveBeenCalledWith('leg-1', 'failed');
  });

  it.each([['authorized', 'unrecorded'], ['declined', 'failed']] as const)('reports %s as %s when the status write throws', async (outcome, expected) => {
    const sale = fakeSale();
    sale.setTenderStatus.mockImplementation(() => { throw new Error('gone'); });
    const driver = stub(async () => ({ ...authorized, outcome }));
    const result = await collectTerminalLeg({ ...input, sale, driver });
    expect(result).toMatchObject({ outcome: expected, failureReason: 'gone' });
  });

  it.each(['sim-approve', 'sim-tip'] as const)('holds the leg until %s captures the requested amount', async reader => {
    const sale = liveSale();
    const { driver, timers } = await connectedDriver(reader);
    const collection = sale.start(driver);
    sale.expectLeg('pending', 0, 1000);
    await act(async () => {
      timers.advance(SIMULATED_TIMING.decisionMs);
      expect(await collection).toMatchObject({ outcome: 'captured', chargedMinor: null, collect: { amountMinor: 1000 } });
    });
    sale.expectLeg('captured', 1000, 0);
  });

  it('leaves an authorized leg in motion, not paid', async () => {
    const sale = liveSale();
    const collection = sale.start(stub(async () => authorized));
    await act(async () => { expect((await collection).outcome).toBe('authorized'); });
    sale.expectLeg('authorized', 0, 1000);
  });

  it.each([
    ['sim-decline', 'failed', 'card_declined', SIMULATED_TIMING.decisionMs],
    ['sim-timeout', 'voided', 'timed_out', SIMULATED_TIMING.readWindowMs],
  ] as const)('applies %s and reports its reason', async (reader, outcome, failureReason, delay) => {
    const { driver, timers } = await connectedDriver(reader);
    const sale = liveSale();
    const collection = sale.start(driver);
    await act(async () => {
      timers.advance(delay);
      expect(await collection).toMatchObject({ outcome, failureReason });
    });
    sale.expectLeg(outcome, 0, 0);
  });

  it('fails a timed-out leg without attempting an unsupported void', async () => {
    const sale = fakeSale();
    const { driver, timers } = await connectedDriver('sim-timeout');
    const collection = collectTerminalLeg({ ...input, method: noVoid, sale, driver });
    timers.advance(SIMULATED_TIMING.readWindowMs);
    expect(await collection).toMatchObject({ outcome: 'failed', failureReason: 'timed_out' });
    expect(sale.voidTender).not.toHaveBeenCalled();
    expect(sale.setTenderStatus).toHaveBeenCalledWith('leg-1', 'failed');
  });

  it.each([
    { action: 'cancel', label: 'voidable', descriptor: method, outcome: 'voided' },
    { action: 'disconnect', label: 'voidable', descriptor: method, outcome: 'voided' },
    { action: 'disconnect', label: 'no void', descriptor: noVoid, outcome: 'failed' },
  ] as const)('$action mid-collect ($label) leaves the leg $outcome', async ({ action, descriptor, outcome }) => {
    const { driver } = await connectedDriver('sim-approve');
    const sale = liveSale();
    const collection = sale.start(driver, descriptor);
    await act(async () => {
      await driver[action]!();
      expect(await collection).toMatchObject({ outcome, failureReason: null });
    });
    sale.expectLeg(outcome, 0, 0);
  });

  it.each([new Error('Reader is in use'), 'Reader is in use'])('fails a rejected collect without throwing', async reason => {
    const sale = liveSale();
    const collection = sale.start(stub(async () => { throw reason; }));
    await act(async () => {
      expect(await collection).toMatchObject({ outcome: 'failed', failureReason: 'Reader is in use', collect: null, chargedMinor: null });
    });
    sale.expectLeg('failed', 0, 0);
  });

  it('never asks the driver when the sale refuses the leg', async () => {
    const sale = fakeSale();
    sale.addTender.mockReturnValue(null);
    const collect = vi.fn<PaymentDriver['collect']>();
    expect(await collectTerminalLeg({ ...input, sale, driver: stub(collect) })).toEqual({
      outcome: 'refused', legId: null, amountMinor: null, failureReason: null, collect: null, chargedMinor: null,
    });
    expect(collect).not.toHaveBeenCalled();
  });

  it('applies capture to the live sale after a rerender', async () => {
    const sale = liveSale();
    const { driver, timers } = await connectedDriver('sim-approve');
    const collection = sale.start(driver);
    sale.rerender();
    await act(async () => { timers.advance(SIMULATED_TIMING.decisionMs); await collection; });
    sale.expectLeg('captured', 1000, 0);
  });

  it('refuses another collection when the whole balance is in motion', async () => {
    const sale = liveSale();
    const { driver, timers } = await connectedDriver('sim-approve');
    const first = sale.start(driver);
    const collect = vi.fn<PaymentDriver['collect']>();
    expect(await sale.start(stub(collect))).toMatchObject({ outcome: 'refused', legId: null });
    expect(collect).not.toHaveBeenCalled();
    sale.expectLeg('pending', 0, 1000);
    await act(async () => { timers.advance(SIMULATED_TIMING.decisionMs); await first; });
  });

  it('leaves only the balance outside the pending leg available for cash', async () => {
    const sale = liveSale();
    const { driver, timers } = await connectedDriver('sim-approve');
    const collection = sale.start(driver, method, 600);
    act(() => { sale.result.current.addTender({ method: 'cash', amountMinor: 1000 }); });
    const { payments } = sale.result.current.order;
    expect(payments).toMatchObject([{ method: 'external', amountMinor: 600, status: 'pending' }, { method: 'cash', amountMinor: 400 }]);
    expect(capturedMinor(payments)).toBe(400);
    expect(inMotionMinor(payments)).toBe(600);
    await act(async () => { timers.advance(SIMULATED_TIMING.decisionMs); await collection; });
  });

  it.each([
    { id: 'a8', outcome: 'captured' }, { id: 'a9', outcome: 'authorized' },
  ] as const)('($id) keeps a $outcome under-charge pending and unpaid', async ({ outcome }) => {
    const sale = liveSale();
    const providerRefs = { reference: 'reader-9', transaction: 123 };
    const due = sale.result.current.order.balanceDueMinor;
    const collection = sale.start(stub(async () => ({ ...authorized, outcome, amountMinor: 900, providerRefs })));
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'under_charge', chargedMinor: 900 }); });
    sale.expectLeg('pending', 0, 1000);
    expect(sale.result.current.order.payments[0].partial).toEqual({ chargedMinor: 900, status: outcome, providerRefs, reference: 'reader-9' });
    expect(sale.result.current.order.balanceDueMinor).toBe(due);
    await act(async () => { await sale.result.current.complete(); });
    expect(sale.result.current.error).toBe(PAYMENT_IN_MOTION);
  });

  it.each([900, 1100])('(a10) refuses a second external leg on a split sale but accepts cash after reader amount %i', async amountMinor => {
    const sale = liveSale();
    act(() => { sale.result.current.add(shirt, traits); });
    expect(sale.result.current.order.totalMinor).toBe(2000);
    const collect = vi.fn(async (): Promise<CollectResult> => ({ ...authorized, outcome: 'captured', amountMinor }));
    const driver = stub(collect);
    const first = sale.start(driver);
    await act(async () => { expect((await first).outcome).toBe('unrecorded'); });
    const second = sale.start(driver);
    await act(async () => { expect((await second).outcome).toBe('refused'); });
    expect(sale.result.current.error).toBe(PARTIAL_UNRESOLVED);
    expect(sale.result.current.error).not.toContain('part of');
    expect(collect).toHaveBeenCalledTimes(1);
    act(() => { expect(sale.result.current.addTender({ method: 'cash', amountMinor: 1000 })).toEqual(expect.any(String)); });
  });

  it.each([900, 1100])('(a11) refuses capture, removal and void of an unresolved partial after reader amount %i', async amountMinor => {
    const sale = liveSale();
    const collection = sale.start(stub(async () => ({ ...authorized, outcome: 'captured', amountMinor })));
    await act(async () => { await collection; });
    const { id } = sale.result.current.order.payments[0];
    act(() => { expect(sale.result.current.setTenderStatus(id, 'captured')).toBe(false); });
    act(() => { sale.result.current.removeTender(id); });
    expect(sale.result.current.voidRefusal(id)).toBe('partial_unresolved');
    act(() => { expect(sale.result.current.voidTender(id)).toBe(false); });
    sale.expectLeg('pending', 0, 1000);
    expect(sale.result.current.order.payments[0]).toMatchObject({ id, partial: { status: 'captured', chargedMinor: amountMinor } });
  });

  it('(a14) treats a zero capture as an under-charge', async () => {
    const sale = liveSale();
    const collection = sale.start(stub(async () => ({ ...authorized, outcome: 'captured', amountMinor: 0 })));
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'under_charge', chargedMinor: 0 }); });
    sale.expectLeg('pending', 0, 1000);
    expect(sale.result.current.order.payments[0].partial).toMatchObject({ status: 'captured', chargedMinor: 0 });
  });

  it.each([899.5, -5, 1100.5])('(a15) keeps the leg pending without a partial for invalid reader amount %s', async amountMinor => {
    const sale = liveSale();
    const collection = sale.start(stub(async () => ({ ...authorized, outcome: 'captured', amountMinor })));
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'invalid_amount', chargedMinor: null }); });
    sale.expectLeg('pending', 0, 1000);
    expect(sale.result.current.order.payments[0].partial).toBeUndefined();
  });

  it('(a16) reports a partial refused after the pending leg was voided', async () => {
    const sale = liveSale();
    const collection = sale.start(stub(async ({ legId }) => {
      expect(sale.result.current.voidTender(legId)).toBe(true);
      return { ...authorized, outcome: 'captured', amountMinor: 400 };
    }));
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'partial_unrecorded', chargedMinor: 400 }); });
    sale.expectLeg('voided', 0, 0);
    expect(sale.result.current.order.payments[0].partial).toBeUndefined();
  });

  it('(a20) reports an over-charge partial refused after the pending leg was voided', async () => {
    const sale = liveSale();
    const collection = sale.start(stub(async ({ legId }) => {
      expect(sale.result.current.voidTender(legId)).toBe(true);
      return { ...authorized, outcome: 'captured', amountMinor: 1100 };
    }));
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'partial_unrecorded', chargedMinor: 1100 }); });
    sale.expectLeg('voided', 0, 0);
    expect(sale.result.current.order.payments[0].partial).toBeUndefined();
  });

  it("(a21) compares a capped leg's over-charge against the recorded leg, not the request", async () => {
    const sale = liveSale();
    const collection = sale.start(stub(async () => ({ ...authorized, outcome: 'captured', amountMinor: 1500 })), method, 1500);
    await act(async () => {
      expect(await collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'over_charge', amountMinor: 1000, chargedMinor: 1500 });
    });
    sale.expectLeg('pending', 0, 1000);
    expect(sale.result.current.order.payments[0].partial).toMatchObject({ chargedMinor: 1500 });
  });

  it.each([
    { id: 'a17', outcome: 'captured' }, { id: 'a18', outcome: 'authorized' },
  ] as const)('($id) keeps a $outcome over-charge pending with the partial', async ({ outcome }) => {
    const sale = liveSale();
    const providerRefs = { reference: 'reader-9', transaction: 123 };
    const collection = sale.start(stub(async () => ({ ...authorized, outcome, amountMinor: 1100, providerRefs })));
    await act(async () => { expect(await collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'over_charge', chargedMinor: 1100 }); });
    sale.expectLeg('pending', 0, 1000);
    expect(sale.result.current.order.payments[0].amountMinor).toBe(1000);
    expect(sale.result.current.order.payments[0].partial).toEqual({ chargedMinor: 1100, status: outcome, providerRefs, reference: 'reader-9' });
  });

  it('(a19) refuses completion and leaves the balance due unchanged after an over-charge', async () => {
    const sale = liveSale();
    const due = sale.result.current.order.balanceDueMinor;
    const collection = sale.start(stub(async () => ({ ...authorized, outcome: 'captured', amountMinor: 1100 })));
    await act(async () => { await collection; });
    expect(sale.result.current.order.balanceDueMinor).toBe(due);
    await act(async () => { await sale.result.current.complete(); });
    expect(sale.result.current.error).toBe(PAYMENT_IN_MOTION);
  });

  it('fails a cancellation if the method can void but the sale refuses the void', async () => {
    const sale = fakeSale();
    sale.voidTender.mockReturnValue(false);
    const { driver, timers } = await connectedDriver('sim-timeout');
    const collection = collectTerminalLeg({ ...input, sale, driver });
    timers.advance(SIMULATED_TIMING.readWindowMs);
    expect((await collection).outcome).toBe('failed');
    expect(sale.voidTender).toHaveBeenCalledWith('leg-1');
    expect(sale.setTenderStatus).toHaveBeenCalledWith('leg-1', 'failed');
  });

  it('sends null handoff and tip eligibility by default', async () => {
    const collect = vi.fn(async () => authorized);
    await collectTerminalLeg({ ...input, sale: fakeSale(), driver: stub(collect) });
    expect(collect).toHaveBeenCalledWith({ ...input, legId: 'leg-1', handoff: null, tipEligibleMinor: null });
  });

  it.each(['captured', 'authorized'] as const)('reports an unrecorded %s payment when the sale refuses the status', async outcome => {
    const sale = fakeSale();
    sale.setTenderStatus.mockReturnValue(false);
    const driver = stub(async () => ({ ...authorized, outcome, amountMinor: 1000 }));
    const result = await collectTerminalLeg({ ...input, sale, driver });
    expect(result).toMatchObject({ outcome: 'unrecorded', collect: { outcome }, chargedMinor: null });
    expect(sale.setTenderStatus).toHaveBeenCalledTimes(1);
  });

  it('retains the capture and reports the error when the sale throws recording it', async () => {
    const sale = fakeSale();
    sale.setTenderStatus.mockImplementation(() => { throw new Error('gone'); });
    const driver = stub(async () => ({ ...authorized, outcome: 'captured' }));
    const result = await collectTerminalLeg({ ...input, sale, driver });
    expect(result).toMatchObject({ outcome: 'unrecorded', failureReason: 'gone', collect: { outcome: 'captured' } });
  });

  it('reports a decline as failed when the sale refuses the status', async () => {
    const sale = fakeSale();
    sale.setTenderStatus.mockReturnValue(false);
    const driver = stub(async () => ({ ...authorized, outcome: 'declined' }));
    expect((await collectTerminalLeg({ ...input, sale, driver })).outcome).toBe('failed');
  });

  it.each(['addTender', 'voidTender', 'setTenderStatus'] as const)('stops after %s throws', async call => {
    const sale = fakeSale();
    sale[call].mockImplementation(() => { throw new Error('sale error'); });
    const collect = vi.fn(async (): Promise<CollectResult> => ({ ...authorized, outcome: call === 'voidTender' ? 'cancelled' : 'captured' }));
    const result = await collectTerminalLeg({ ...input, sale, driver: stub(collect) });
    expect(result).toMatchObject({ outcome: call === 'setTenderStatus' ? 'unrecorded' : 'failed', failureReason: 'sale error', legId: call === 'addTender' ? null : 'leg-1' });
    expect(collect).toHaveBeenCalledTimes(call === 'addTender' ? 0 : 1);
    expect(sale.addTender).toHaveBeenCalledTimes(1);
    expect(sale.voidTender).toHaveBeenCalledTimes(call === 'voidTender' ? 1 : 0);
    expect(sale.setTenderStatus).toHaveBeenCalledTimes(call === 'setTenderStatus' ? 1 : 0);
  });
});
