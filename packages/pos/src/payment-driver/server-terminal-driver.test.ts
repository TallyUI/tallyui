import { paymentMethodOf, type ServerTerminalAnswer, type ServerTerminalClient } from '@tallyui/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectTerminalLeg, settleTerminalLeg } from './collect-terminal-leg';
import { createOrderBuilder } from '../order/order-builder';
import { PAYMENT_STATE_UNKNOWN, PaymentStateUnknownError } from './payment-state-unknown';
import { createPaymentDriverRegistry, driverForMethod } from './registry';
import { createServerTerminalDriver } from './server-terminal-driver';
import type { CollectInput } from './types';

const provider = 'stripe_terminal';
const reader = { id: 'tmr_1', label: 'Front', transport: 'network' } as const;
const method = { ...paymentMethodOf('external'), capture: { mode: 'server', provider, hardware: null } };
const input: CollectInput = { legId: 'leg-1', amountMinor: 1250, currency: 'AUD', transport: 'network', method, handoff: null, tipEligibleMinor: null };
const request = { clientPaymentId: 'leg-1', amountMinor: 1250, currency: 'AUD', readerId: 'tmr_1' };
const ref = { clientPaymentId: 'leg-1', paymentIntentId: 'pi_1' };
const withIntent = { ...request, ...ref };
const pending = { ok: true, paymentIntentId: 'pi_1', state: 'pending' } as const;
const authorized = { ...pending, state: 'authorized' } as const;
const busy = { ok: false, code: 'reader_busy', retryable: true, paymentIntentId: 'pi_1' } as const;
const base = { providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, amountMinor: null, transport: 'network' };
const captured = { ...base, outcome: 'captured', amountMinor: 1250, failureReason: null };
const voidInput = { ...input, providerRefs: base.providerRefs };
const deadLegError = 'Payment leg cannot be collected again; start a new leg';
const cancelled = { ...pending, state: 'cancelled' } as const;
const declined = { ...pending, state: 'declined' } as const;
const paymentCancelled = { ok: false, code: 'payment_cancelled', paymentIntentId: 'pi_1' } as const;
const unknownPayment = { ...paymentCancelled, code: 'unknown_payment' } as const;
const invalidPayload = { ok: false, code: 'invalid_payload' } as const;
const cancelledResult = { ...base, outcome: 'cancelled', failureReason: null };
const declinedResult = { ...base, outcome: 'declined', failureReason: 'declined' };
const offline = new Error('offline');
const collectCall = ['collect', request] as const;
const statusCall = ['status', ref] as const;
const cancelCall = ['cancel', ref] as const;

async function expectUnknown(collecting: Promise<unknown>, paymentIntentId?: string, captureBarred?: boolean) {
  await expect(collecting).rejects.toBeInstanceOf(PaymentStateUnknownError);
  await expect(collecting).rejects.toMatchObject({ code: PAYMENT_STATE_UNKNOWN, paymentIntentId, ...(captureBarred !== undefined ? { captureBarred } : {}) });
}

describe('createServerTerminalDriver', () => {
  const client = {
    collect: vi.fn<ServerTerminalClient['collect']>(),
    status: vi.fn<ServerTerminalClient['status']>(),
    cancel: vi.fn<ServerTerminalClient['cancel']>(),
  };
  let driver: ReturnType<typeof createServerTerminalDriver>;
  function expectCalls(...expected: (readonly [keyof ServerTerminalClient, object])[]) {
    const calls = Object.entries(client).flatMap(([name, { mock }]) => mock.calls.map((args, index) => ({
      order: mock.invocationCallOrder[index], call: [name, ...args],
    })));
    expect(calls.sort((first, second) => first.order - second.order).map(({ call }) => call)).toStrictEqual(expected);
  }

  function reply(method: 'cancel' | 'status', answer: ServerTerminalAnswer | 'throws') {
    if (answer === 'throws') client[method].mockRejectedValueOnce(offline);
    else client[method].mockResolvedValueOnce(answer);
  }

  beforeEach(async () => {
    vi.resetAllMocks();
    driver = createServerTerminalDriver({ provider, client, pollMs: 0 });
    await driver.connect!(reader, null);
  });

  it('R1: reports a pending intent before polling and not again on authorization', async () => {
    const onIntent = vi.fn();
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(authorized);
    expect(await driver.collect({ ...input, onIntent })).toEqual(captured);
    expect(onIntent.mock.calls).toEqual([['pi_1']]);
    expect(onIntent.mock.invocationCallOrder[0]).toBeLessThan(client.status.mock.invocationCallOrder[0]);
  });

  it('R2: reports the intent learned after a thrown collect is retried', async () => {
    const onIntent = vi.fn();
    client.collect.mockRejectedValueOnce(offline).mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(authorized);
    expect(await driver.collect({ ...input, onIntent })).toEqual(captured);
    expect(onIntent.mock.calls).toEqual([['pi_1']]);
    expect(onIntent.mock.invocationCallOrder[0]).toBeGreaterThan(client.collect.mock.invocationCallOrder[1]);
    expect(onIntent.mock.invocationCallOrder[0]).toBeLessThan(client.status.mock.invocationCallOrder[0]);
  });

  it('R3: no intent is reported for refusals without one', async () => {
    const onIntent = vi.fn();
    client.collect.mockResolvedValueOnce({ ok: false, code: 'reader_busy', retryable: true }).mockResolvedValueOnce({ ok: false, code: 'stripe_refused' });
    expect(await driver.collect({ ...input, onIntent })).toEqual({ ...declinedResult, providerRefs: {}, failureReason: 'stripe_refused' });
    expectCalls(collectCall, collectCall);
    expect(onIntent).not.toHaveBeenCalled();
  });

  it.each([false, true])('R4: identical calls and result with a throwing callback or none (hook: %s)', async withHook => {
    const onIntent = vi.fn(() => { throw offline; });
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(authorized);
    expect(await driver.collect(withHook ? { ...input, onIntent } : input)).toEqual(captured);
    expectCalls(collectCall, statusCall);
    expect(onIntent).toHaveBeenCalledTimes(withHook ? 1 : 0);
  });

  it.each([false, true])('R4c: preserves the declined post-cancel status when reporting a new intent (throws: %s)', async throwsOnNewIntent => {
    const onIntent = vi.fn((paymentIntentId: string) => {
      if (throwsOnNewIntent && paymentIntentId === 'pi_2') throw offline;
    });
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(invalidPayload).mockResolvedValueOnce({ ...declined, paymentIntentId: 'pi_2' });
    client.cancel.mockResolvedValueOnce(pending);
    await expect(driver.collect({ ...input, onIntent })).resolves.toStrictEqual({ ...declinedResult, providerRefs: { paymentIntentId: 'pi_2' } });
    expectCalls(collectCall, statusCall, cancelCall, statusCall);
    expect(onIntent.mock.calls).toEqual([['pi_1'], ['pi_2']]);
  });

  it('R5: settle and void do not reuse the collect callback', async () => {
    const onIntent = vi.fn();
    client.collect.mockResolvedValueOnce(authorized);
    expect(await driver.collect({ ...input, onIntent })).toEqual(captured);
    client.status.mockResolvedValueOnce({ ...authorized, paymentIntentId: 'pi_2' });
    client.cancel.mockResolvedValueOnce({ ...cancelled, paymentIntentId: 'pi_3' });
    expect((await driver.settle!(voidInput)).outcome).toBe('captured');
    expect(await driver.void!(voidInput)).toEqual({ ok: true });
    expectCalls(collectCall, statusCall, cancelCall);
    expect(onIntent.mock.calls).toEqual([['pi_1']]);
  });

  it('R6: reports each distinct intent once even if the first one returns', async () => {
    const onIntent = vi.fn();
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce({ ...pending, paymentIntentId: 'pi_2' }).mockResolvedValueOnce(authorized);
    expect(await driver.collect({ ...input, onIntent })).toEqual(captured);
    expect(onIntent.mock.calls).toEqual([['pi_1'], ['pi_2']]);
  });

  it('authorized answer resolves captured with the payment intent', async () => {
    client.collect.mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('polls status while pending', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(pending).mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
  });

  it('a declined status resolves declined', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce({ ...pending, state: 'declined', failureReason: 'card_declined' });
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: 'card_declined' });
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
  });

  it('retries a retryable refusal with the known payment intent', async () => {
    client.collect.mockResolvedValueOnce(busy).mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
  });

  it('C2 #1944: a dead leg cannot be collected again: unknown_payment after busy is unknown with the recorded intent', async () => {
    client.collect.mockResolvedValueOnce(busy).mockResolvedValueOnce({ ok: false, code: 'unknown_payment' });
    reply('cancel', unknownPayment);
    reply('status', unknownPayment);
    await expectUnknown(driver.collect(input), 'pi_1', false);
    await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expectCalls(collectCall, ['collect', withIntent], cancelCall, statusCall);
  });

  it('a dead leg cannot be collected again: payment_cancelled resolves cancelled', async () => {
    client.collect.mockResolvedValueOnce({ ok: false, code: 'payment_cancelled', paymentIntentId: 'pi_1' });
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'cancelled', failureReason: 'payment_cancelled' });
    await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('a non-retryable refusal is not retried', async () => {
    client.collect.mockResolvedValueOnce({ ok: false, code: 'store_configuration', message: 'Not configured' });
    expect(await driver.collect(input)).toEqual({ ...base, providerRefs: {}, outcome: 'declined', failureReason: 'store_configuration' });
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it.each([
    { cancelThrows: false, checked: { ...pending, state: 'cancelled', failureReason: 'by_cashier' }, expected: { ...base, outcome: 'cancelled', failureReason: 'by_cashier' } },
    { cancelThrows: false, checked: authorized, expected: captured },
    { cancelThrows: true, checked: { ...pending, state: 'cancelled' }, expected: { ...base, outcome: 'cancelled', failureReason: null } },
    { cancelThrows: false, checked: { ...pending, state: 'declined' }, expected: { ...base, outcome: 'declined', failureReason: 'declined' } },
  ] as const)('an authorized answer after an unsettled cashier cancel is checked once more: $cancelThrows/$checked.state', async ({ cancelThrows, checked, expected }) => {
    client.collect.mockResolvedValueOnce(pending);
    if (cancelThrows) client.cancel.mockRejectedValueOnce(new Error('offline'));
    else client.cancel.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(busy), 0)));
    client.status.mockImplementationOnce(async () => {
      void driver.cancel!();
      return authorized;
    }).mockResolvedValueOnce(checked);
    expect(await driver.collect(input)).toEqual(expected);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(2);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it.each([
    ['ok cancelled with reason', { ...cancelled, failureReason: 'by_cashier' }, { ...cancelledResult, failureReason: 'by_cashier' }],
    ['ok cancelled without reason', cancelled, cancelledResult],
    ['ok declined', declined, declinedResult],
    ['payment_cancelled', paymentCancelled, { ...cancelledResult, failureReason: 'payment_cancelled' }],
  ] as const)('C1: %s on the first collect', async (_title, answer, expected) => {
    client.collect.mockResolvedValueOnce(answer);
    expect(await driver.collect(input)).toEqual(expected);
    if (!answer.ok) await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expectCalls(collectCall);
  });

  it('C1 #1944: unknown_payment on the first collect is unknown, keeps pi_1 and kills the leg', async () => {
    client.collect.mockResolvedValueOnce(unknownPayment);
    reply('cancel', unknownPayment);
    reply('status', unknownPayment);
    await expectUnknown(driver.collect(input), 'pi_1', false);
    await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expectCalls(collectCall, cancelCall, statusCall);
  });

  it.each([
    ['status throws', 'throws', null],
    ['status cancelled', cancelled, cancelledResult],
  ] as const)('R1 #1944: intent id still present after unknown_payment (%s)', async (_title, checked, expected) => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce({ ok: false, code: 'unknown_payment' });
    reply('cancel', { ok: false, code: 'unknown_payment' });
    reply('status', checked);
    const collecting = driver.collect(input);
    if (expected) expect(await collecting).toEqual(expected);
    else await expectUnknown(collecting, 'pi_1', false);
    expectCalls(collectCall, statusCall, cancelCall, statusCall);
  });

  it.each([
    [cancelled, cancelledResult], [authorized, captured],
  ] as const)('C1/C5: Cancel races authorized, status $0.state decides', async (checked, expected) => {
    client.collect.mockResolvedValueOnce(authorized);
    client.cancel.mockResolvedValueOnce(authorized);
    client.status.mockResolvedValueOnce(checked);
    const collecting = driver.collect(input);
    await driver.cancel!();
    expect(await collecting).toEqual(expected);
    expectCalls(collectCall, cancelCall, statusCall);
  });

  it('C1/C5: a flagged decline needs no cancel', async () => {
    client.collect.mockResolvedValueOnce(declined);
    const collecting = driver.collect(input);
    await driver.cancel!();
    expect(await collecting).toEqual(declinedResult);
    expectCalls(collectCall);
  });

  it('C3: a thrown collect retries with the intent from an earlier pending answer', async () => {
    client.collect.mockResolvedValueOnce(pending).mockRejectedValueOnce(offline).mockResolvedValueOnce(authorized);
    client.status.mockResolvedValueOnce(cancelled);
    expect(await driver.collect(input)).toEqual(cancelledResult);
    expect(await driver.collect(input)).toEqual(captured);
    expectCalls(collectCall, statusCall, ['collect', withIntent], ['collect', withIntent]);
  });

  it.each(['client_payment_id_reused', 'payment_recorded', 'already_captured', 'reader_offline', 'stripe_refused'])(
    'C4: %s with an intent settles without retry', async code => {
      client.collect.mockResolvedValueOnce({ ok: false, code, retryable: false, paymentIntentId: 'pi_1' });
      client.cancel.mockResolvedValueOnce(cancelled);
      client.status.mockRejectedValueOnce(offline);
      expect(await driver.collect(input)).toEqual(cancelledResult);
      expectCalls(collectCall, cancelCall, statusCall);
    },
  );

  it('C4: exhausted throws after pending run S1 once', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockRejectedValueOnce(offline).mockRejectedValueOnce(offline).mockRejectedValueOnce(offline).mockResolvedValueOnce(authorized);
    client.cancel.mockResolvedValueOnce(cancelled);
    await expectUnknown(driver.collect(input), 'pi_1', true);
    expectCalls(collectCall, statusCall, statusCall, statusCall, cancelCall, statusCall);
  });

  it('C5: Cancel wakes a poll wait even when the timer never fires', async () => {
    let started!: () => void;
    const waiting = new Promise<void>(resolve => { started = resolve; });
    const timers = { setTimeout: () => { started(); return 1; }, clearTimeout: vi.fn() };
    driver = createServerTerminalDriver({ provider, client, pollMs: 0, timers });
    await driver.connect!(reader, null);
    client.collect.mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(cancelled);
    const collecting = driver.collect(input);
    await waiting;
    await driver.cancel!();
    expect(await collecting).toEqual(cancelledResult);
    expectCalls(collectCall, cancelCall, statusCall);
  });

  it('P3: two pending status answers time out a confirmed cancellation', async () => {
    driver = createServerTerminalDriver({ provider, client, pollMs: 0, maxPolls: 2 });
    await driver.connect!(reader, null);
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(pending).mockResolvedValueOnce(pending).mockResolvedValueOnce(cancelled);
    client.cancel.mockResolvedValueOnce(cancelled);
    expect(await driver.collect(input)).toEqual({ ...cancelledResult, failureReason: 'timed_out' });
    expectCalls(collectCall, statusCall, statusCall, cancelCall, statusCall);
  });

  it('P3: an unknown poll state settles without retry', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce({ ...pending, state: 'weird' } as unknown as ServerTerminalAnswer).mockResolvedValueOnce(declined);
    client.cancel.mockResolvedValueOnce(pending);
    expect(await driver.collect(input)).toEqual(declinedResult);
    expectCalls(collectCall, statusCall, cancelCall, statusCall);
  });

  it.each([
    ['ok cancelled / throws', cancelled, 'throws', cancelledResult],
    ['ok authorized / throws', authorized, 'throws', captured],
    ['reader_busy / ok pending', busy, pending, null, false],
    ['throws / throws', 'throws', 'throws', null, true],
    ['ok cancelled / ok authorized', cancelled, authorized, null, true],
    ['payment_cancelled / ok authorized', paymentCancelled, authorized, null, true],
    ['throws / ok cancelled', 'throws', cancelled, cancelledResult],
    ['throws / ok declined', 'throws', declined, declinedResult],
    ['ok cancelled / payment_cancelled', cancelled, paymentCancelled, { ...cancelledResult, failureReason: 'payment_cancelled' }],
    ['ok pending / unknown_payment (#1944 C3)', pending, unknownPayment, null, false],
    ['ok authorized / ok cancelled', authorized, cancelled, cancelledResult],
    ['ok declined / throws (#1944 S1 fix1)', declined, 'throws', null, false],
    ['ok declined / ok pending (#1944 S1 fix1)', declined, pending, null, false],
    ['ok authorized / ok pending (#1981 follow-up)', authorized, pending, captured],
  ] as const)('S1: %s', async (_title, cancel, checked, expected, captureBarred?: boolean) => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(invalidPayload);
    reply('cancel', cancel);
    reply('status', checked);
    const collecting = driver.collect(input);
    if (expected) expect(await collecting).toEqual(expected);
    else await expectUnknown(collecting, 'pi_1', captureBarred);
    expectCalls(collectCall, statusCall, cancelCall, statusCall);
  });

  it('S1b: a thrown cancel followed by authorized is unknown, not captured', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(invalidPayload).mockResolvedValueOnce(authorized);
    client.cancel.mockRejectedValueOnce(offline);
    await expectUnknown(driver.collect(input), 'pi_1', true);
    expectCalls(collectCall, statusCall, cancelCall, statusCall);
    reply('status', authorized);
    await expectUnknown(driver.settle!(voidInput), 'pi_1', true);
    expectCalls(collectCall, statusCall, cancelCall, statusCall, statusCall);
  });

  it('D1a: a throw then a reused id without an intent stays unknown', async () => {
    client.collect.mockRejectedValueOnce(offline).mockResolvedValueOnce({ ok: false, code: 'client_payment_id_reused' });
    await expectUnknown(driver.collect(input), undefined);
    expectCalls(collectCall, collectCall);
  });

  it('D1b: busy after a throw does not prove there was no hold', async () => {
    client.collect.mockRejectedValueOnce(offline).mockResolvedValue({ ok: false, code: 'reader_busy', retryable: true });
    await expectUnknown(driver.collect(input), undefined, false);
    expectCalls(collectCall, collectCall, collectCall);
  });

  it.each(['payment_recorded', 'already_captured', 'client_payment_id_reused', 'some_new_code'])('D1c: %s without an intent stays unknown', async code => {
    client.collect.mockResolvedValueOnce({ ok: false, code, retryable: false });
    await expectUnknown(driver.collect(input), undefined);
    expectCalls(collectCall);
  });

  it('D1d: stripe_refused after a throw does not prove there was no hold', async () => {
    client.collect.mockRejectedValueOnce(offline).mockResolvedValueOnce({ ok: false, code: 'stripe_refused', retryable: false });
    await expectUnknown(driver.collect(input), undefined);
    expectCalls(collectCall, collectCall);
  });

  describe('no-hold decline needs a leg that never threw (6.40.0 gate)', () => {
    const codes = ['reader_busy', 'reader_offline', 'unknown_reader', 'store_configuration', 'invalid_payload', 'stripe_refused'];

    it.each(codes)('G1: after a throw, %s without an intent stays unknown', async code => {
      client.collect.mockRejectedValueOnce(offline).mockResolvedValueOnce({ ok: false, code, retryable: false });
      await expectUnknown(driver.collect(input), undefined);
      expectCalls(collectCall, collectCall);
    });

    it.each(codes)('G2: a leg whose collect threw and went unknown is never collected again (%s)', async code => {
      client.collect.mockRejectedValue(offline);
      await expectUnknown(driver.collect(input), undefined);
      expectCalls(collectCall, collectCall, collectCall);
      client.collect.mockResolvedValue({ ok: false, code, retryable: false });
      await expect(driver.collect(input)).rejects.toThrow(deadLegError);
      expectCalls(collectCall, collectCall, collectCall);
    });

    it.each(codes)('G3: a leg whose collect threw keeps its intent, so a later %s cannot decline as no hold', async code => {
      const paymentIntentId = 'pi_g3';
      client.collect.mockRejectedValueOnce(offline).mockResolvedValueOnce({ ...declined, paymentIntentId, failureReason: 'card_declined' });
      expect(await driver.collect(input)).toMatchObject({ outcome: 'declined', failureReason: 'card_declined' });

      client.collect.mockResolvedValue({ ok: false, code, retryable: false });
      client.cancel.mockResolvedValue({ ...cancelled, paymentIntentId });
      client.status.mockResolvedValue({ ...cancelled, paymentIntentId });
      const result = await driver.collect(input);
      expectCalls(collectCall, collectCall, ['collect', { ...request, paymentIntentId }], ['cancel', { ...ref, paymentIntentId }], ['status', { ...ref, paymentIntentId }]);
      expect(result).not.toMatchObject({ outcome: 'declined', failureReason: code });
      expect(result.outcome).toBe('cancelled');
    });
  });

  it.each([['reader_offline', false], ['unknown_reader', false], ['store_configuration', false], ['invalid_payload', false], ['reader_busy', true], ['stripe_refused', false], ['stripe_refused', true]] as const)('S2: %s without an intent declines', async (code, retryable) => {
    client.collect.mockResolvedValue({ ok: false, code, retryable });
    expect(await driver.collect(input)).toEqual({ ...declinedResult, providerRefs: {}, failureReason: code });
    expectCalls(...(retryable ? [collectCall, collectCall, collectCall] : [collectCall]));
  });

  it('S3: exhausted throws without an intent leave the leg unknown', async () => {
    client.collect.mockRejectedValue(offline);
    await expectUnknown(driver.collect(input));
    expectCalls(collectCall, collectCall, collectCall);
  });

  it('S3 #1944: unknown_payment without an intent leaves the leg unknown', async () => {
    client.collect.mockResolvedValueOnce({ ok: false, code: 'unknown_payment', retryable: false });
    await expectUnknown(driver.collect(input));
    expectCalls(collectCall);
  });

  it('U: an unknown leg cannot collect again', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(invalidPayload).mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce(busy);
    await expectUnknown(driver.collect(input), 'pi_1');
    await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expectCalls(collectCall, statusCall, cancelCall, statusCall);
  });

  it('One writer: a second Cancel waits for S1 without sending another cancel', async () => {
    client.collect.mockResolvedValueOnce(authorized);
    let started!: () => void;
    const cancelling = new Promise<void>(resolve => { started = resolve; });
    let finish!: (answer: ServerTerminalAnswer) => void;
    client.cancel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; started(); }));
    client.status.mockResolvedValueOnce(cancelled);
    const collecting = driver.collect(input);
    const first = driver.cancel!();
    await cancelling;
    const second = driver.cancel!();
    expectCalls(collectCall, cancelCall);
    finish(authorized);
    await Promise.all([first, second]);
    expect(await collecting).toEqual(cancelledResult);
    expectCalls(collectCall, cancelCall, statusCall);
  });

  it('One writer: Cancel sends nothing when a leg with a known intent answers declined', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockImplementationOnce(async () => { void driver.cancel!(); return declined; });
    expect(await driver.collect(input)).toEqual(declinedResult);
    expectCalls(collectCall, statusCall);
  });

  it('A1/case 3: a cancelled answer bars capture when S1 reads authorized', async () => {
    client.collect.mockResolvedValueOnce({ ...invalidPayload, paymentIntentId: 'pi_1' });
    client.cancel.mockResolvedValueOnce(cancelled);
    let cashierCancel!: Promise<void>;
    client.status.mockImplementationOnce(async () => { cashierCancel = driver.cancel!(); return authorized; });
    await expectUnknown(driver.collect(input), 'pi_1', true);
    await cashierCancel;
    expectCalls(collectCall, cancelCall, statusCall);
  });

  it('A2: flagged authorization and two throws never resolves captured', async () => {
    client.collect.mockResolvedValueOnce(authorized);
    client.cancel.mockRejectedValueOnce(offline);
    client.status.mockRejectedValueOnce(offline);
    const collecting = driver.collect(input);
    await Promise.all([expectUnknown(collecting, 'pi_1'), driver.cancel!()]);
    expectCalls(collectCall, cancelCall, statusCall);
  });

  it.each([['authorized', authorized], ['throws', 'throws']] as const)('B: reused leg with cancel %s and status throwing', async (_title, cancel) => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce({ ok: false, code: 'client_payment_id_reused' }).mockRejectedValueOnce(offline);
    reply('cancel', cancel);
    const collecting = driver.collect(input);
    if (cancel === 'throws') await expectUnknown(collecting, 'pi_1');
    else expect(await collecting).toEqual(captured);
    await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expectCalls(collectCall, statusCall, cancelCall, statusCall);
  });

  it.each([['cancelled', cancelled], ['throws', 'throws']] as const)('void memo: S1 cancel %s', async (_title, cancel) => {
    client.collect.mockResolvedValueOnce({ ...invalidPayload, paymentIntentId: 'pi_1' });
    reply('cancel', cancel);
    client.status.mockResolvedValueOnce(cancelled);
    expect(await driver.collect(input)).toEqual(cancelledResult);
    client.cancel.mockResolvedValueOnce(cancelled);
    expect(await driver.void!(voidInput)).toEqual({ ok: true });
    expectCalls(collectCall, cancelCall, statusCall, ...(cancel === 'throws' ? [cancelCall] : []));
  });

  it.each([
    ['authorized', authorized, captured], ['cancelled', cancelled, cancelledResult], ['declined', declined, declinedResult],
    ['payment_cancelled', { ok: false, code: 'payment_cancelled' }, { ...cancelledResult, failureReason: 'payment_cancelled' }],
    ['unknown_payment (#1944 S1)', unknownPayment, null], ['pending', pending, null], ['throws', 'throws', null],
  ] as const)('settle: %s reads status once without a cancel', async (_title, answer, expected) => {
    reply('status', answer);
    const settling = driver.settle!(voidInput);
    if (expected) expect(await settling).toEqual(expected);
    else await expectUnknown(settling, 'pi_1');
    expectCalls(statusCall);
  });

  it('settle: no intent makes no call', async () => {
    await expectUnknown(driver.settle!({ ...voidInput, providerRefs: {} }));
    expectCalls();
  });

  it.each([[authorized, null], [cancelled, cancelledResult], [declined, declinedResult]] as const)('D5: a fresh driver honours the leg bar on %j', async (answer, expected) => {
    reply('status', answer);
    const settling = driver.settle!({ ...voidInput, captureBarred: true });
    if (expected) expect(await settling).toEqual(expected);
    else await expectUnknown(settling, 'pi_1', true);
    expectCalls(statusCall);
  });

  it.each([busy, authorized])('D6: void resends after S1 cancel answered %j', async answer => {
    client.collect.mockResolvedValueOnce({ ...invalidPayload, paymentIntentId: 'pi_1' });
    reply('cancel', answer);
    reply('status', cancelled);
    expect(await driver.collect(input)).toEqual(cancelledResult);
    reply('cancel', cancelled);
    expect(await driver.void!(voidInput)).toEqual({ ok: true });
    expectCalls(collectCall, cancelCall, statusCall, cancelCall);
  });

  it('D6: each void after a busy cancel sends just one new cancel', async () => {
    client.collect.mockResolvedValueOnce({ ...invalidPayload, paymentIntentId: 'pi_1' });
    client.cancel.mockResolvedValue(busy);
    reply('status', 'throws');
    await expectUnknown(driver.collect(input), 'pi_1', false);
    expect(await driver.void!(voidInput)).toEqual({ ok: false, reason: 'reader_busy' });
    expectCalls(collectCall, cancelCall, statusCall, cancelCall);
    expect(await driver.void!(voidInput)).toEqual({ ok: false, reason: 'reader_busy' });
    expectCalls(collectCall, cancelCall, statusCall, cancelCall, cancelCall);
  });

  it('D7: void and settle refuse while the same leg is polling', async () => {
    client.collect.mockResolvedValueOnce(pending);
    let started!: () => void;
    const polling = new Promise<void>(resolve => { started = resolve; });
    let finish!: (answer: ServerTerminalAnswer) => void;
    client.status.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; started(); }));
    const collecting = driver.collect(input);
    await polling;
    expect(await driver.void!(voidInput)).toEqual({ ok: false, reason: 'collect_in_progress' });
    await expect(driver.settle!(voidInput)).rejects.toThrow('collect_in_progress');
    expectCalls(collectCall, statusCall);
    finish(authorized);
    expect(await collecting).toEqual(captured);
  });

  it.each([['D8a', cancelled], ['D8b', 'throws'], ['D8c', busy]] as const)('%s: settle waits for the held Void cancel (%j)', async (_title, answer) => {
    let finish!: (answer: ServerTerminalAnswer) => void;
    let fail!: (error: Error) => void;
    client.cancel.mockImplementationOnce(() => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
    reply('status', authorized);
    const voiding = driver.void!(voidInput);
    const settling = driver.settle!(voidInput);
    await new Promise(resolve => setTimeout(resolve, 0));
    expectCalls(cancelCall);
    if (answer === 'throws') fail(offline);
    else finish(answer);
    if (answer === busy) expect(await settling).toEqual(captured);
    else await expectUnknown(settling, 'pi_1', true);
    await voiding;
    expectCalls(cancelCall, statusCall);
  });

  it('D8d: a Void cancel sent during the status read makes authorization unknown', async () => {
    let started!: () => void;
    const reading = new Promise<void>(resolve => { started = resolve; });
    let finish!: (answer: ServerTerminalAnswer) => void;
    client.status.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; started(); }));
    reply('cancel', busy);
    const settling = driver.settle!(voidInput);
    await reading;
    expect(await driver.void!(voidInput)).toEqual({ ok: false, reason: 'reader_busy' });
    finish(authorized);
    await expectUnknown(settling, 'pi_1');
    expectCalls(statusCall, cancelCall);
  });

  it('D8e: settle waits for both concurrent Void cancels after a busy answer', async () => {
    reply('cancel', busy);
    expect(await driver.void!(voidInput)).toEqual({ ok: false, reason: 'reader_busy' });
    let finish!: (answer: ServerTerminalAnswer) => void;
    client.cancel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    reply('cancel', busy);
    reply('status', authorized);
    const first = driver.void!(voidInput);
    const second = driver.void!(voidInput);
    expect(await second).toEqual({ ok: false, reason: 'reader_busy' });
    const settling = driver.settle!(voidInput);
    await new Promise(resolve => setTimeout(resolve, 0));
    expectCalls(cancelCall, cancelCall, cancelCall);
    finish(cancelled);
    await expectUnknown(settling, 'pi_1', true);
    expect(await first).toEqual({ ok: true });
    expectCalls(cancelCall, cancelCall, cancelCall, statusCall);
  });

  it('legs are independent: an unknown first leg does not prevent a second capture', async () => {
    client.collect.mockResolvedValueOnce({ ...invalidPayload, paymentIntentId: 'pi_1' }).mockResolvedValueOnce({ ...authorized, paymentIntentId: 'pi_2' });
    client.cancel.mockRejectedValueOnce(offline);
    client.status.mockRejectedValueOnce(offline);
    await expectUnknown(driver.collect(input), 'pi_1');
    expect(await driver.collect({ ...input, legId: 'leg-2' })).toEqual({ ...captured, providerRefs: { paymentIntentId: 'pi_2' } });
    expectCalls(collectCall, cancelCall, statusCall, ['collect', { ...request, clientPaymentId: 'leg-2' }]);
  });

  it('refuses without a reader or while collecting', async () => {
    await driver.disconnect!();
    await expect(driver.collect(input)).rejects.toThrow('No reader connected');
    await driver.connect!(reader, null);
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(authorized);
    const collecting = driver.collect(input);
    await expect(driver.collect(input)).rejects.toThrow('Reader is in use');
    expect(await collecting).toEqual(captured);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
  });

  it('void cancels the payment intent', async () => {
    client.collect.mockResolvedValueOnce(authorized);
    const collected = await driver.collect(input);
    expect(collected).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    client.cancel.mockResolvedValueOnce({ ...pending, state: 'cancelled' });
    expect(await driver.void!({ ...voidInput, providerRefs: collected.providerRefs })).toEqual({ ok: true });
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it.each([
    [cancelled, { ok: true }],
    [paymentCancelled, { ok: true }],
    [declined, { ok: false, reason: 'declined' }],
    [unknownPayment, { ok: false, reason: 'unknown_payment' }],
    [pending, { ok: false, reason: 'pending' }],
  ] as const)('V1 #1944: void succeeds only on an explicit cancel: %j', async (answer, expected) => {
    reply('cancel', answer);
    expect(await driver.void!(voidInput)).toEqual(expected);
    expectCalls(cancelCall);
  });

  it('V6 #1944: a second void after a declined cancel sends a new cancel, and its answer decides', async () => {
    client.cancel.mockResolvedValueOnce(declined).mockResolvedValueOnce(cancelled);
    expect(await driver.void!(voidInput)).toEqual({ ok: false, reason: 'declined' });
    expect(await driver.void!(voidInput)).toEqual({ ok: true });
    expectCalls(cancelCall, cancelCall);
  });

  it('V7 #1944: a second void reuses a cancelled answer without sending another cancel', async () => {
    client.cancel.mockResolvedValueOnce(cancelled);
    expect(await driver.void!(voidInput)).toEqual({ ok: true });
    expect(await driver.void!(voidInput)).toEqual({ ok: true });
    expectCalls(cancelCall);
  });

  it('void reports a missing intent, unexpected state, refusal or throw', async () => {
    expect(await driver.void!({ ...voidInput, legId: 'leg-a', providerRefs: {} })).toEqual({ ok: false, reason: 'no_payment_intent' });
    expect(client.cancel).not.toHaveBeenCalled();
    client.cancel.mockResolvedValueOnce(authorized).mockResolvedValueOnce({ ok: false, code: 'already_captured' }).mockRejectedValueOnce(new Error('offline'));
    for (const [index, reason] of ['authorized', 'already_captured', 'offline'].entries()) {
      const legId = ['leg-b', 'leg-c', 'leg-d'][index];
      expect(await driver.void!({ ...voidInput, legId })).toEqual({ ok: false, reason });
      expect(client.cancel).toHaveBeenNthCalledWith(index + 1, { ...ref, clientPaymentId: legId });
    }
  });

  it('declares server only', () => {
    const registry = createPaymentDriverRegistry();
    registry.register(driver);
    expect(driver.captureModes).toEqual(['server']);
    expect(driverForMethod(registry, method)).toBe(driver);
    expect(driverForMethod(registry, { ...method, capture: { ...method.capture, mode: 'device' } })).toBeUndefined();
  });

  it.each(['barred settle', 'barred collect', 'after cancel', 'pending', 'cancel during decline'] as const)(
    'T7 T8 T9: %s reports provider money only for a captured mapping', async scenario => {
      const builder = createOrderBuilder({ currency: 'AUD', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
      const leg = { id: input.legId, method: 'external', captureMode: 'server', status: 'pending', amountMinor: 1250,
        paymentIntentId: 'pi_1', captureBarred: true } as const;
      const sale = { addTender: () => builder.addPayment(leg), tenderAmount: () => 1250, setTenderStatus: vi.fn(), voidTender: vi.fn(),
        markPartialTender: vi.fn(), noteTenderTaken: builder.noteProviderTaken };
      const collect = scenario === 'barred collect' || scenario === 'after cancel';
      const taken = collect || scenario === 'barred settle';
      const spy = vi.spyOn(driver, collect ? 'collect' : 'settle');
      if (collect) {
        reply('cancel', cancelled);
        if (scenario === 'barred collect') {
          expect(await driver.void!(voidInput)).toEqual({ ok: true });
          client.collect.mockResolvedValueOnce(authorized);
        } else {
          client.collect.mockResolvedValueOnce({ ...invalidPayload, paymentIntentId: 'pi_1' });
          reply('status', authorized);
        }
      } else {
        sale.addTender();
        if (scenario === 'cancel during decline') {
          reply('cancel', busy);
          client.status.mockImplementationOnce(async () => { await driver.void!(voidInput); return declined; });
        } else reply('status', taken ? authorized : pending);
      }
      const result = await (collect ? collectTerminalLeg({ ...input, driver, sale }) : settleTerminalLeg({ ...input, leg, driver, sale }));
      expect(result).toMatchObject({ outcome: 'held', failureReason: PAYMENT_STATE_UNKNOWN });
      await expect(spy.mock.results[0].value).rejects.toMatchObject({ code: PAYMENT_STATE_UNKNOWN, providerTaken: taken });
      expect(builder.getSnapshot().payments[0].providerTaken).toBe(taken ? true : undefined);
    });

  it('collectTerminalLeg records a server leg as captured', async () => {
    const sale = {
      addTender: vi.fn(() => 'leg-1'), tenderAmount: () => 1250, setTenderStatus: vi.fn(() => true),
      markPartialTender: vi.fn(), voidTender: vi.fn(),
    };
    client.collect.mockResolvedValueOnce(authorized);
    const result = await collectTerminalLeg({ ...input, sale, driver });
    expect(result.outcome).toBe('captured');
    expect(result.collect).toEqual(captured);
    expect(sale.addTender).toHaveBeenNthCalledWith(1, { method: 'external', methodId: method.id, amountMinor: 1250, status: 'pending', captureMode: 'server' });
    expect(sale.setTenderStatus).toHaveBeenNthCalledWith(1, 'leg-1', 'captured');
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
  });
});
