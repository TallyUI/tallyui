import { paymentMethodOf, type ServerTerminalAnswer, type ServerTerminalClient } from '@tallyui/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectTerminalLeg } from './collect-terminal-leg';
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

describe('createServerTerminalDriver', () => {
  const client = {
    collect: vi.fn<ServerTerminalClient['collect']>(),
    status: vi.fn<ServerTerminalClient['status']>(),
    cancel: vi.fn<ServerTerminalClient['cancel']>(),
  };
  let driver: ReturnType<typeof createServerTerminalDriver>;
  beforeEach(async () => {
    vi.resetAllMocks();
    driver = createServerTerminalDriver({ provider, client, pollMs: 0 });
    await driver.connect!(reader, null);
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

  it('gives up after the retries and cancels the known hold', async () => {
    client.collect.mockResolvedValue(busy);
    client.cancel.mockRejectedValueOnce(new Error('offline'));
    client.status.mockResolvedValueOnce({ ...pending, state: 'cancelled' });
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: 'reader_busy' });
    expect(client.collect).toHaveBeenCalledTimes(3);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.collect).toHaveBeenNthCalledWith(3, withIntent);
    expect(client.status).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('retries a thrown call, then rejects', async () => {
    const error = new Error('lost connection');
    client.collect.mockResolvedValueOnce(busy).mockResolvedValueOnce(pending);
    client.status.mockRejectedValueOnce(error).mockRejectedValueOnce(error).mockRejectedValueOnce(error).mockResolvedValueOnce({ ...pending, state: 'cancelled' });
    await expect(driver.collect(input)).rejects.toBe(error);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.status).toHaveBeenCalledTimes(4);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
    expect(client.status).toHaveBeenNthCalledWith(3, ref);
    expect(client.status).toHaveBeenNthCalledWith(4, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('a dead leg cannot be collected again: unknown_payment', async () => {
    client.collect.mockResolvedValueOnce(busy).mockResolvedValueOnce({ ok: false, code: 'unknown_payment' });
    expect(await driver.collect(input)).toEqual({ ...base, providerRefs: {}, outcome: 'declined', failureReason: 'unknown_payment' });
    await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.collect).toHaveBeenCalledTimes(2);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('a dead leg cannot be collected again: client_payment_id_reused cancels the hold before declining', async () => {
    client.collect.mockResolvedValueOnce(authorized).mockResolvedValueOnce({ ok: false, code: 'client_payment_id_reused', paymentIntentId: 'pi_old' });
    let finishCancel!: (answer: ServerTerminalAnswer) => void;
    client.cancel.mockImplementationOnce(() => new Promise(resolve => { finishCancel = resolve; }));
    expect(await driver.collect(input)).toEqual(captured);
    const collecting = driver.collect(input);
    await Promise.resolve();
    expect(client.cancel).toHaveBeenNthCalledWith(1, { ...ref, paymentIntentId: 'pi_old' });
    await expect(driver.collect(input)).rejects.toThrow('Reader is in use');
    finishCancel({ ...authorized, paymentIntentId: 'pi_old' });
    expect(await collecting).toEqual({ ...base, providerRefs: { paymentIntentId: 'pi_old' }, outcome: 'declined', failureReason: 'client_payment_id_reused' });
    await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.collect).toHaveBeenCalledTimes(2);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).toHaveBeenCalledTimes(1);
  });

  it('payment_recorded and already_captured never cancel', async () => {
    for (const [index, code] of ['payment_recorded', 'already_captured'].entries()) {
      client.collect.mockResolvedValueOnce({ ok: false, code, paymentIntentId: 'pi_1' });
      expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: code });
      expect(client.collect).toHaveBeenNthCalledWith(index + 1, index === 0 ? request : withIntent);
    }
    expect(client.cancel).not.toHaveBeenCalled();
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

  it('an unrecognized server state is not a capture', async () => {
    client.collect.mockResolvedValueOnce({ ...pending, state: 'captured' } as unknown as ServerTerminalAnswer);
    client.cancel.mockResolvedValueOnce({ ...pending, state: 'cancelled' });
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: 'invalid_answer' });
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('an unknown state cancels the known hold', async () => {
    client.collect.mockResolvedValueOnce({ ...pending, state: 'captured' } as unknown as ServerTerminalAnswer);
    client.cancel.mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('a cashier cancel without a settled answer leaves the server\'s status to decide', async () => {
    client.collect.mockResolvedValueOnce(pending).mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce({ ...pending, state: 'cancelled' }).mockResolvedValueOnce(authorized);
    client.cancel.mockResolvedValue({ ok: false, code: 'stripe_uncertain', retryable: true, paymentIntentId: 'pi_1' });
    const first = driver.collect(input);
    await driver.cancel!();
    await driver.cancel!();
    expect(await first).toEqual({ ...base, outcome: 'cancelled', failureReason: null });
    const second = driver.collect(input);
    await driver.disconnect!();
    expect(await second).toEqual(captured);
    expect(driver.status$.get()).toEqual({ connection: 'disconnected', reader: null });
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.cancel).toHaveBeenCalledTimes(2);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenNthCalledWith(2, ref);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
  });

  it('stops polling at maxPolls and cancels', async () => {
    driver = createServerTerminalDriver({ provider, client, pollMs: 0, maxPolls: 1 });
    await driver.connect!(reader, null);
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce({ ...pending, state: 'cancelled' });
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'cancelled', failureReason: 'timed_out' });
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('a poll-limit cancel that answers authorized resolves captured', async () => {
    driver = createServerTerminalDriver({ provider, client, pollMs: 0, maxPolls: 1 });
    await driver.connect!(reader, null);
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it.each(['refusal', 'throw'])('an exhausted retry whose cancel answers authorized resolves captured: %s', async (failure) => {
    client.collect.mockResolvedValueOnce(pending);
    if (failure === 'throw') client.status.mockRejectedValue(new Error('offline'));
    else client.status.mockResolvedValue(busy);
    client.cancel.mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(3);
    for (const call of [1, 2, 3]) expect(client.status).toHaveBeenNthCalledWith(call, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it.each([
    { title: 'a cashier cancel the server confirms wins over a stale authorized', cancel: { ...pending, state: 'cancelled', failureReason: 'by_cashier' }, status: authorized, expected: { ...base, outcome: 'cancelled', failureReason: 'by_cashier' } },
    { title: 'a cashier cancel answered authorized resolves captured', cancel: authorized, status: { ...pending, state: 'declined' }, expected: captured },
  ] as const)('$title', async ({ cancel, status, expected }) => {
    client.collect.mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce(cancel);
    client.status.mockImplementationOnce(async () => {
      await driver.cancel!();
      await expect(driver.collect(input)).rejects.toThrow('Reader is in use');
      return status;
    });
    expect(await driver.collect(input)).toEqual(expected);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it.each(['cancelled', 'authorized'] as const)('a non-retryable refusal cancels the known hold: %s', async (state) => {
    client.collect.mockResolvedValueOnce({ ok: false, code: 'stripe_refused', paymentIntentId: 'pi_1' });
    client.cancel.mockResolvedValueOnce({ ...pending, state });
    expect(await driver.collect(input)).toEqual(state === 'authorized' ? captured : { ...base, outcome: 'declined', failureReason: 'stripe_refused' });
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('a cashier cancel answered authorized does not capture a reused leg', async () => {
    const oldRef = { ...ref, paymentIntentId: 'pi_old' };
    client.collect.mockResolvedValueOnce({ ok: false, code: 'client_payment_id_reused', paymentIntentId: 'pi_old' });
    client.cancel.mockResolvedValue({ ...authorized, paymentIntentId: 'pi_old' });
    const collecting = driver.collect(input);
    await driver.cancel!();
    expect(await collecting).toEqual({ ...base, providerRefs: { paymentIntentId: 'pi_old' }, outcome: 'declined', failureReason: 'client_payment_id_reused' });
    await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).toHaveBeenCalledTimes(2);
    expect(client.cancel).toHaveBeenNthCalledWith(1, oldRef);
    expect(client.cancel).toHaveBeenNthCalledWith(2, oldRef);
  });

  it.each(['refusal', 'throw'])('a cashier cancel stops the retries: %s', async (failure) => {
    const error = new Error('offline');
    client.collect.mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValue(busy);
    client.status.mockImplementationOnce(async () => {
      await driver.cancel!();
      if (failure === 'throw') throw error;
      return busy;
    }).mockResolvedValueOnce({ ...pending, state: 'cancelled' });
    if (failure === 'throw') await expect(driver.collect(input)).rejects.toBe(error);
    else expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: 'reader_busy' });
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(2);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
    expect(client.cancel).toHaveBeenCalledTimes(2);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenNthCalledWith(2, ref);
  });

  it.each([
    ...['throw', 'refusal', 'poll limit'].map(path => ({ title: 'a give-up after a cashier cancel answered authorized resolves captured', path, cancel: authorized })),
    ...['throw', 'refusal', 'poll limit'].map(path => ({ title: 'a give-up after a confirmed cashier cancel sends no second cancel', path, cancel: { ...pending, state: 'cancelled' } as const })),
  ])('$title: $path', async ({ path, cancel }) => {
    driver = createServerTerminalDriver({ provider, client, pollMs: 0, retries: 0, maxPolls: 1 });
    await driver.connect!(reader, null);
    const error = new Error('offline');
    client.collect.mockResolvedValueOnce(pending);
    client.cancel.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(cancel), 0)));
    client.status.mockImplementationOnce(async () => {
      void driver.cancel!();
      if (path === 'throw') throw error;
      return path === 'refusal' ? busy : pending;
    });
    const collecting = driver.collect(input);
    if (cancel.state === 'authorized') expect(await collecting).toEqual(captured);
    else if (path === 'throw') await expect(collecting).rejects.toBe(error);
    else if (path === 'refusal') expect(await collecting).toEqual({ ...base, outcome: 'declined', failureReason: 'reader_busy' });
    else expect(await collecting).toEqual({ ...base, outcome: 'cancelled', failureReason: 'timed_out' });
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('a cashier cancel before the intent is known still retries the collect to learn it', async () => {
    client.collect.mockImplementationOnce(async () => {
      await driver.cancel!();
      throw new Error('offline');
    }).mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce({ ...pending, state: 'cancelled' });
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'cancelled', failureReason: null });
    expect(client.collect).toHaveBeenCalledTimes(2);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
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

  it('a cashier cancel during a retry wait stops the retries', async () => {
    const timers = { setTimeout: (resolve: () => void) => driver.cancel!().then(resolve), clearTimeout: vi.fn() };
    driver = createServerTerminalDriver({ provider, client, timers });
    await driver.connect!(reader, null);
    client.collect.mockResolvedValueOnce(busy);
    client.cancel.mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it.each([
    ...['throw', 'refusal', 'non-retryable', 'poll limit', 'unknown state'].flatMap(path =>
      (['authorized', 'cancelled', 'pending', 'throws'] as const).map(check => ({ path, check }))),
    { path: 'poll limit', check: 'declined' as const },
  ])('a give-up whose cancel does not settle checks the status once: $path $check', async ({ path, check }) => {
    driver = createServerTerminalDriver({ provider, client, pollMs: 0, retries: 0, maxPolls: 1 });
    await driver.connect!(reader, null);
    const error = new Error('lost connection');
    client.collect.mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce(busy);
    if (path === 'throw') client.status.mockRejectedValueOnce(error);
    else if (path === 'refusal') client.status.mockResolvedValueOnce(busy);
    else if (path === 'non-retryable') client.status.mockResolvedValueOnce({ ...busy, code: 'stripe_refused', retryable: false });
    else if (path === 'poll limit') client.status.mockResolvedValueOnce(pending);
    else client.status.mockResolvedValueOnce({ ...pending, state: 'captured' } as unknown as ServerTerminalAnswer);
    if (check === 'throws') client.status.mockRejectedValueOnce(new Error('status unavailable'));
    else client.status.mockResolvedValueOnce({ ...pending, state: check });

    const collecting = driver.collect(input);
    if (check === 'authorized') expect(await collecting).toEqual(captured);
    else if (path === 'throw') await expect(collecting).rejects.toBe(error);
    else if (check === 'pending' || check === 'throws') await expect(collecting).rejects.toThrow(/^payment_state_unknown$/);
    else if (path === 'poll limit') expect(await collecting).toEqual({ ...base, outcome: 'cancelled', failureReason: 'timed_out' });
    else expect(await collecting).toEqual({ ...base, outcome: 'declined', failureReason: path === 'refusal' ? 'reader_busy' : path === 'non-retryable' ? 'stripe_refused' : 'invalid_answer' });
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(2);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('a give-up cancel still pending is not a capture', async () => {
    driver = createServerTerminalDriver({ provider, client, pollMs: 0, retries: 0 });
    await driver.connect!(reader, null);
    const error = new Error('lost connection');
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockRejectedValueOnce(error).mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce(pending);
    await expect(driver.collect(input)).rejects.toBe(error);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(2);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('a cashier cancel that lands during the give-up cancel is read', async () => {
    client.collect.mockResolvedValueOnce({ ...busy, code: 'stripe_refused', retryable: false });
    client.cancel.mockImplementationOnce(async () => {
      await driver.cancel!();
      return busy;
    }).mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).toHaveBeenCalledTimes(2);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenNthCalledWith(2, ref);
  });

  it.each([
    { code: 'payment_cancelled', expected: { ...base, outcome: 'cancelled', failureReason: 'payment_cancelled' } },
    { code: 'unknown_payment', expected: { ...base, providerRefs: {}, outcome: 'declined', failureReason: 'unknown_payment' } },
    { code: 'reader_busy', expected: captured },
  ])('an authorized re-check that answers a dead-leg refusal is not a capture: $code', async ({ code, expected }) => {
    client.collect.mockResolvedValueOnce(authorized);
    client.cancel.mockResolvedValueOnce(busy);
    client.status.mockResolvedValueOnce({ ok: false, code });
    const collecting = driver.collect(input);
    await driver.cancel!();
    expect(await collecting).toEqual(expected);
    if (code !== 'reader_busy') await expect(driver.collect(input)).rejects.toThrow(deadLegError);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('a reused leg declines even after a confirmed cashier cancel', async () => {
    client.collect.mockResolvedValueOnce({ ...busy, code: 'client_payment_id_reused', retryable: false });
    client.cancel.mockResolvedValueOnce({ ...pending, state: 'cancelled' }).mockResolvedValueOnce(authorized);
    const collecting = driver.collect(input);
    await driver.cancel!();
    expect(await collecting).toEqual({ ...base, outcome: 'declined', failureReason: 'client_payment_id_reused' });
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).toHaveBeenCalledTimes(2);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenNthCalledWith(2, ref);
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

  it('void reports a missing intent, unexpected state, refusal or throw', async () => {
    expect(await driver.void!({ ...voidInput, providerRefs: {} })).toEqual({ ok: false, reason: 'no_payment_intent' });
    expect(client.cancel).not.toHaveBeenCalled();
    client.cancel.mockResolvedValueOnce(authorized).mockResolvedValueOnce({ ok: false, code: 'already_captured' }).mockRejectedValueOnce(new Error('offline'));
    for (const [index, reason] of ['authorized', 'already_captured', 'offline'].entries()) {
      expect(await driver.void!(voidInput)).toEqual({ ok: false, reason });
      expect(client.cancel).toHaveBeenNthCalledWith(index + 1, ref);
    }
  });

  it('declares server only', () => {
    const registry = createPaymentDriverRegistry();
    registry.register(driver);
    expect(driver.captureModes).toEqual(['server']);
    expect(driverForMethod(registry, method)).toBe(driver);
    expect(driverForMethod(registry, { ...method, capture: { ...method.capture, mode: 'device' } })).toBeUndefined();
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
